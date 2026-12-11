// Pure core of the VMs' SSH access to the host (spec docs/specs/VM-project-vm.md, VM-R4, VM-R6):
// - the gate's commands in factory's git-shell-commands (VM-Q7), installed by install-host;
// - the host's SSH server, on libvirt's bridge only, for factory only (VM-R6, VM-Q2), installed by install-host;
// - one VM's push key in factory's authorized_keys, restricted to the gate (VM-R4, HOST-D6), by authorize-vm.
import { isPlainPath } from "../gate/git-gate.mjs";
import { hookFileContent } from "../hooks/hook-file.mjs";
import { AUTHORIZED_KEYS, FACTORY, FACTORY_HOME, NODE_BIN, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { combinePlans, emptyPlan, planPath, planRootTextFile } from "./plan.mjs";

type Action = Record<string, unknown>;
type Plan = { stops: string[]; actions: Action[]; notes: string[] };
/**
 * A path as observed (planPath's shape), with a file's content (null or undefined unread). An unreadable path comes as
 * {unreadable: true} without exists, which planPath reads first; exists stays required here as planPath's own type
 * (plan.mjs) says, until plan.mjs is converted.
 */
type Observed = { exists: boolean; unreadable?: boolean; kind?: string; owner?: string; group?: string; mode?: number; content?: string | null };
type Desired = { path: string; kind: "dir" | "file"; owner: string; group: string; mode: number; content?: string };
type Config = { root: string; layout?: string; libvirtPool?: string; projects: Array<{ name: string }> };
/**
 * The host's SSH facts. hostAddress is null until libvirt's network exists (hostAddressError: why it couldn't be
 * read); paths: each folder of the files, as observed; the texts: null when missing, undefined when unreadable.
 */
type SshFacts = {
  hostAddress: string | null;
  hostAddressError?: string | null;
  debianFamily?: boolean;
  packageManager?: string | null;
  sshdInstalled: boolean;
  socketEnabled?: boolean | null;
  sshService?: string;
  sshInUse?: boolean | "unknown";
  sshShared?: boolean;
  sshSharedOnAll?: boolean;
  vmSubnet?: string | null;
  serviceMasked?: boolean;
  serviceRunning?: boolean;
  sshdConfigText: string | null | undefined;
  socketDropInText?: string | null;
  serviceDropInText?: string | null;
  paths: Record<string, Observed | undefined>;
};
/** authorizedKeys is null when missing, undefined when it can't be read (without root). */
type AuthorizeFacts = {
  projectName: string;
  poolError: string | null;
  pushKeyText: string | null | undefined;
  pushKeyFile: string | null;
  authorizedKeys: string | null | undefined;
  gateInstalled: boolean;
  sshDir?: { exists?: boolean; kind?: string; unreadable?: boolean };
};

/**
 * VM-Q7: the only commands git-shell may run for factory. Root-owned, so factory can't add one; git-shell
 * runs `no-interactive-login` for a login without a command, and `git-gate` for the forced command of every key.
 */
export const GIT_SHELL_COMMANDS_DIR = `${FACTORY_HOME}/git-shell-commands`;
const GATE_NAME = "git-gate";
const NO_LOGIN_NAME = "no-interactive-login";
const GATE_DIR_DESIRED: Desired = { path: GIT_SHELL_COMMANDS_DIR, kind: "dir", owner: "root", group: "root", mode: 0o755 };

const NO_LOGIN_SCRIPT = `#!/bin/sh
# Nobody & Sons (VM-Q7): run by git-shell when someone logs in as ${FACTORY} without a command.
printf '%s\\n' '${FACTORY}: interactive login is not allowed; this account only takes git push and fetch from the VMs' >&2
exit 128
`;

/** The files of git-shell-commands, in creation order, from the content of ops/gate/git-gate.mjs. */
export const gateCommandFiles = (gateSource: string) => {
  const file = (name: string, content: string) => ({ name, path: `${GIT_SHELL_COMMANDS_DIR}/${name}`, kind: "file" as const, owner: "root", group: "root", mode: 0o755, content });
  return [file(GATE_NAME, hookFileContent(gateSource, NODE_BIN)), file(NO_LOGIN_NAME, NO_LOGIN_SCRIPT)];
};

// A managed file (HOST-R6): created when missing, put back to the current version when changed; a folder or
// link in its place stops the script (planPath).
const planManagedFile = (desired: Desired, observed: Observed = { exists: false }): Plan => {
  if (observed.exists && observed.kind === "file" && observed.content !== desired.content) return { ...emptyPlan(), actions: [{ type: "replaceFile", ...desired }] };
  return planPath(desired, observed);
};

/**
 * Plans factory's git-shell-commands: exactly the gate and no-interactive-login (VM-Q7). gateCommands: the folder as
 * observed (planPath's shape), the names it holds, and each file's {exists, content, owner, group, mode}.
 */
export const planGateCommands = ({ gateSource, gateCommands }: { gateSource: string; gateCommands: { dir: Observed; names: string[]; files: Record<string, Observed | undefined> } }): Plan => {
  const dir = planPath(GATE_DIR_DESIRED, gateCommands.dir);
  if (gateCommands.dir.unreadable || dir.stops.length) return dir;
  const files = gateCommandFiles(gateSource);
  const extra = gateCommands.names.filter((name) => !files.some((file) => file.name === name));
  if (extra.length) {
    const leftover = extra.some((name) => name.endsWith(".nbs-new")) ? " (a .nbs-new file is left by an interrupted run)" : "";
    return { ...emptyPlan(), stops: [`${GIT_SHELL_COMMANDS_DIR} holds other files (${extra.join(", ")}): each would be a command for ${FACTORY}; remove them by hand${leftover}`] };
  }
  return combinePlans(dir, ...files.map(({ name, ...desired }) => planManagedFile(desired, gateCommands.files[name])));
};

export const SSHD_CONFIG_PATH = "/etc/ssh/sshd_config.d/10-nbs.conf";
export const SSH_SOCKET_DROPIN_PATH = "/etc/systemd/system/ssh.socket.d/10-nbs.conf";
/** The folders of the two files, for the shell to observe. */
export const SSH_SERVER_DIRS = ["/etc/ssh/sshd_config.d", "/etc/systemd/system/ssh.socket.d"];
/** LNX-R5: an sshd.service host (no socket): the service's drop-in and the folders it has. */
export const SSHD_SERVICE_DROPIN_PATH = "/etc/systemd/system/sshd.service.d/10-nbs.conf";
export const SSHD_SERVICE_DIRS = ["/etc/ssh/sshd_config.d", "/etc/systemd/system/sshd.service.d"];

/**
 * VM-R6, VM-Q2: the host's sshd exists for the VMs only. On Ubuntu, ssh.socket listens in sshd's place and
 * systemd's generator turns ListenAddress into the socket's address. The file is named 10- so it is read
 * before the distribution's (sshd keeps the first value it reads). hostAddress: the host's address on libvirt's bridge.
 */
export const sshdConfig = (hostAddress: string) =>
  [
    "# Nobody & Sons (docs/specs/VM-project-vm.md, VM-R6): the host's SSH server is only for the VMs' git push and fetch.",
    `ListenAddress ${hostAddress}`,
    `AllowUsers ${FACTORY}`,
    "AuthenticationMethods publickey",
    "PasswordAuthentication no",
    "KbdInteractiveAuthentication no",
    "PermitRootLogin no",
    "",
  ].join("\n");

/**
 * LNX-S5 review: sshd shared on purpose keeps its own login settings. sshd keeps the first value it reads of
 * AuthenticationMethods, PasswordAuthentication, KbdInteractiveAuthentication and PermitRootLogin, and 10- is read
 * before the distribution's: in VM-R6's file they would apply to every user. factory needs none of them (no password,
 * git-shell, keys restricted to the gate), so the shared file holds only what adds up across files.
 * LNX-D15: shared, sshd serves more than the bridge, so factory is allowed from the VMs' subnet only (subnet: the VMs'
 * subnet, e.g. 192.168.122.0/24).
 */
export const sharedSshdConfig = (hostAddress: string, { onAll = false, subnet }: { onAll?: boolean; subnet: string }) =>
  [
    "# Nobody & Sons (docs/specs/LNX-any-linux-host.md, LNX-R4): sshd is shared on purpose; the factory adds its address and user.",
    "# The login settings stay the host's own (factory has no password, logs in to git-shell, with keys restricted to the gate).",
    // LNX-S5 Fedora run: the host's 0.0.0.0 already reaches the bridge; the bridge's own address beside it is bound
    // first and makes 0.0.0.0 fail (address in use), locking the host's users out.
    ...(onAll ? ["# The host's ListenAddress 0.0.0.0 reaches libvirt's bridge: no address of the factory's beside it."] : [`ListenAddress ${hostAddress}`]),
    `AllowUsers ${sharedUser(subnet)}`,
    "",
  ].join("\n");

/** LNX-D15: the AllowUsers value of a shared sshd: factory from the VMs' subnet only (sshd -T prints it as written). */
const sharedUser = (subnet: string) => `${FACTORY}@${subnet}`;

/**
 * LNX-S5 review: what `sshd -T` must show before sshd.service is enabled (the factory's file is read). Keywords in any
 * case: older OpenSSH prints them lowercase, Fedora 45's as written (`ListenAddress`, `AllowUsers`). Values compare
 * exactly: sshd matches user names case-sensitively.
 */
export const sshdReadsFactory = (text: string, { listenAddress, user }: { listenAddress: string; user: string }) => {
  const settings = text.split("\n").map((line) => line.trim().split(/\s+/));
  const values = (keyword: string) => settings.filter(([name, value, ...rest]) => name?.toLowerCase() === keyword && value !== undefined && rest.length === 0).map(([, value]) => value);
  const listens = values("listenaddress");
  // LNX-S5 Fedora run: sshd binds an IPv4 address beside 0.0.0.0 on the same port first, and 0.0.0.0 then fails
  // (address in use): every user off that address is locked out. Refused wherever the two lines come from.
  const clashes = listens
    .filter((value) => /^0\.0\.0\.0:\d+$/.test(value))
    .flatMap((wildcard) => listens.filter((value) => value !== wildcard && /^\d+\.\d+\.\d+\.\d+:\d+$/.test(value) && value.split(":")[1] === wildcard.split(":")[1]))
    .map((value) => `ListenAddress ${value} beside 0.0.0.0 on the same port (sshd binds it first and loses 0.0.0.0, locking the host's users out)`);
  return [
    ...(listens.includes(`${listenAddress}:22`) ? [] : [`ListenAddress ${listenAddress} on port 22 (the VMs push there)`]),
    ...(values("allowusers").includes(user) ? [] : [`AllowUsers ${user}`]),
    ...clashes,
  ];
};

/** The bridge appears when libvirt starts its network, after ssh.socket at boot: FreeBind lets the socket bind anyway. */
export const SSH_SOCKET_DROPIN = `# Nobody & Sons (VM-R6): listen on libvirt's bridge address before the bridge exists.
[Socket]
FreeBind=yes
`;

/**
 * LNX-R5, LNX-D3: sshd.service can't bind the bridge address before libvirt's network exists, so it starts after the
 * network's daemon (either layout: ordering against a unit that isn't installed does nothing) and keeps retrying.
 */
export const SSHD_SERVICE_DROPIN = `# Nobody & Sons (LNX-R5): sshd listens on libvirt's bridge address, which appears with libvirt's network.
[Unit]
After=libvirtd.service virtnetworkd.service
StartLimitIntervalSec=0

[Service]
Restart=on-failure
RestartSec=5
# Slower and slower, up to every 5 minutes, while the bridge isn't there (systemd 254+; older ones ignore these).
RestartSteps=10
RestartMaxDelaySec=5min
`;

const ROOT_DIR = (path: string): Desired => ({ path, kind: "dir", owner: "root", group: "root", mode: 0o755 });


const planSshPackage = (facts: SshFacts): Plan => {
  if (facts.sshdInstalled && facts.socketEnabled === false) return { ...emptyPlan(), stops: ["ssh.socket is disabled (sshd runs as ssh.service alone): the factory expects Ubuntu's socket activation (VM-D17); set the VMs' SSH server up by hand"] };
  if (facts.sshdInstalled) return emptyPlan();
  if (facts.debianFamily === false) return { ...emptyPlan(), stops: ["sshd is missing: install openssh-server and run again (VM-R6)"] };
  return { ...emptyPlan(), actions: [{ type: "installPackages", packages: ["openssh-server"] }] };
};

// VM-D17: checked before anything restarts; a running ssh.service keeps the settings it started with, so it
// stops before the socket restarts, and the next connection starts sshd with the new ones.
const APPLY_SSH = [{ type: "checkSshdConfig" }, { type: "daemonReload" }, { type: "restartSocket", unit: "ssh.socket", service: "ssh.service" }];

// LNX-R4, LNX-D4: an SSH server in use (not the factory's, not shared on purpose) is never taken over.
const inUseStops = (facts: SshFacts): string[] => {
  const change = `the factory would write ${SSHD_CONFIG_PATH} (ListenAddress on libvirt's bridge, AllowUsers ${FACTORY}, or ${FACTORY}@<the VMs' subnet> when shared) and restart sshd`;
  if (facts.sshInUse === true && facts.sshService === "sshd.service")
    return [
      `an SSH server is in use on this host (${facts.sshService}) and isn't the factory's: install-host won't take it over (LNX-R4); ${change}. To share it on purpose, add a drop-in in /etc/ssh/sshd_config.d numbered below 10 that sets your own AllowUsers and ListenAddress: AllowUsers listing every account that logs in today, ListenAddress 0.0.0.0 (it reaches libvirt's bridge too, also at boot before the bridge exists; specific addresses would leave the bridge unbound until sshd restarts); your login settings stay yours. Or set the VMs' SSH server up by hand. Then run again`,
    ];
  if (facts.sshInUse === true)
    return [
      `an SSH server is in use on this host (${facts.sshService}) and isn't the factory's: install-host won't take it over (LNX-R4); ${change}. Sharing ${facts.sshService} with the factory (a drop-in with its own AllowUsers and ListenAddress) isn't set up by install-host: set the VMs' SSH server up by hand, then run again`,
    ];
  if (facts.sshInUse === "unknown") return ["can't tell whether the SSH server is in use (an sshd drop-in can't be read): run install-host as root (LNX-R4)"];
  return [];
};

// LNX-R5: an sshd.service host. Its config and drop-in written (openssh-server installed after them, with dnf), checked,
// then sshd.service enabled and restarted; also when it is stopped or disabled.
// The check first makes missing host keys (a Fedora sshd never started has none) and reads sshd -T: the factory's file
// must be read (an sshd_config without Include of sshd_config.d would start sshd with the distribution's defaults).
const applySshdService = (listenAddress: string, user: string = FACTORY) => [
  { type: "checkSshdConfig", makeHostKeys: true, expect: { listenAddress, user } },
  { type: "daemonReload" },
  { type: "restartService", unit: "sshd.service" },
];
// LNX-S5 Fedora run: a folder the distribution keeps stricter (Fedora's sshd_config.d is 700) is never loosened:
// root's, and writable by nobody else, it is kept as it is.
// An existing folder is observed with its mode.
const keptRootDir = (observed: Observed) => observed.exists && observed.kind === "dir" && observed.owner === "root" && ((observed.mode as number) & 0o022) === 0;
const planKeptRootDir = (path: string, observed: Observed): Plan => (keptRootDir(observed) ? emptyPlan() : planPath(ROOT_DIR(path), observed));

const planSshdService = (facts: SshFacts): Plan => {
  // Called by planSshServer once the host's address is known; shared, the subnet is checked below first (LNX-D15).
  const hostAddress = facts.hostAddress as string;
  const subnet = facts.vmSubnet as string;
  if (facts.sshService === "sshd.socket") return { ...emptyPlan(), stops: ["sshd runs by sshd.socket here: the factory sets up sshd.service only (LNX-R5); set the VMs' SSH server up by hand"] };
  if (facts.serviceMasked) return { ...emptyPlan(), stops: ["sshd.service is masked: unmask it (sudo systemctl unmask sshd.service) or set the VMs' SSH server up by hand, then run again"] };
  const shared = facts.sshShared === true;
  // LNX-D15: shared, factory is allowed from the VMs' subnet only; without it nothing is written.
  if (shared && !facts.vmSubnet)
    return { ...emptyPlan(), stops: ["sshd is shared on purpose here, and the VMs' subnet can't be read from libvirt's network default (virsh net-dumpxml default: an IPv4 address with a prefix or netmask): factory would be allowed from every address sshd serves (LNX-D15); fix the network, then run again"] };
  const sshdPackage = facts.sshdInstalled
    ? emptyPlan()
    : facts.packageManager === "dnf"
      ? { ...emptyPlan(), actions: [{ type: "installPackages", manager: "dnf", packages: ["openssh-server"] }] }
      : { ...emptyPlan(), stops: ["sshd is missing: install openssh-server and run again (VM-R6)"] };
  const changes = combinePlans(
    ...SSHD_SERVICE_DIRS.map((path) => planKeptRootDir(path, facts.paths[path] ?? { exists: false })),
    planRootTextFile(SSHD_CONFIG_PATH, shared ? sharedSshdConfig(hostAddress, { onAll: facts.sshSharedOnAll === true, subnet }) : sshdConfig(hostAddress), facts.sshdConfigText),
    planRootTextFile(SSHD_SERVICE_DROPIN_PATH, SSHD_SERVICE_DROPIN, facts.serviceDropInText),
    sshdPackage,
  );
  if (changes.stops.length) return { ...emptyPlan(), stops: changes.stops };
  if (!changes.actions.length && facts.serviceRunning !== false) return changes;
  return combinePlans(changes, { ...emptyPlan(), actions: applySshdService(shared && facts.sshSharedOnAll === true ? "0.0.0.0" : hostAddress, shared ? sharedUser(subnet) : FACTORY) });
};

/**
 * Plans the host's SSH server for the VMs (VM-R6). Its config is written before openssh-server is installed,
 * so sshd never starts open to the network.
 */
export const planSshServer = (facts: SshFacts): Plan => {
  const stops = inUseStops(facts);
  if (stops.length) return { ...emptyPlan(), stops };
  if (!facts.hostAddress) {
    const reason = facts.hostAddressError ? ` (${facts.hostAddressError})` : "";
    return { ...emptyPlan(), notes: [`libvirt's network default has no address yet${reason}: the VMs' SSH server is set up when you run install-host again (VM-R6)`] };
  }
  // Observed outside the Debian family (sshService read): sshd.service. Unobserved facts keep the VM-R6 path.
  if (facts.debianFamily === false && facts.sshService !== undefined) return planSshdService(facts);
  // LNX-S5 review: ssh.socket shared on purpose, before the factory's file exists: a wildcard ListenAddress beside the
  // bridge's makes the socket fail (DEV-F5), and VM-R6's login settings would apply to every user. Hosts already set
  // up (the factory's file there) keep VM-R6's path.
  if (facts.sshShared === true && facts.sshdConfigText === null)
    return { ...emptyPlan(), stops: ["sshd is shared on purpose here (a drop-in sets its own AllowUsers and ListenAddress) and started by ssh.socket: install-host doesn't add the factory beside it (a wildcard ListenAddress next to the bridge's makes the socket fail, and the factory's login settings would apply to every user); set the VMs' SSH server up by hand (LNX-R4)"] };
  const changes = combinePlans(
    ...SSH_SERVER_DIRS.map((path) => planPath(ROOT_DIR(path), facts.paths[path] ?? { exists: false })),
    planRootTextFile(SSHD_CONFIG_PATH, sshdConfig(facts.hostAddress), facts.sshdConfigText),
    planRootTextFile(SSH_SOCKET_DROPIN_PATH, SSH_SOCKET_DROPIN, facts.socketDropInText),
    planSshPackage(facts),
  );
  if (changes.stops.length) return { ...emptyPlan(), stops: changes.stops };
  if (!changes.actions.length) return changes;
  return combinePlans(changes, { ...emptyPlan(), actions: APPLY_SSH });
};

// An OpenSSH ed25519 public key, as create-vm saved it: it goes into authorized_keys after the forced command.
const ED25519_KEY = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}( [A-Za-z0-9@._:-]+)?$/;
// The root folder is written into the forced command: no quote, no space.
const SAFE_ROOT = /^\/[A-Za-z0-9/._-]+$/;

/** WS-R7: what the forced command names: the mailbox's exact path with the split layout, the factory's root otherwise. */
export const gateTarget = (config: Config, project: string): string => (usesWorkspaces(config) ? workspacePaths(config, project).mailbox : config.root);

/** HOST-D6, VM-R4: a VM's key line, restricted to the gate for its project (root: the mailbox's path, WS-R7). */
export const authorizedKeyLine = (project: string, root: string, publicKey: string) => `restrict,command="${GATE_NAME} ${project} ${root}" ${publicKey}`;

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

const keyBody = (line: string) => line.match(/(ssh-[a-z0-9-]+ [A-Za-z0-9+/]+={0,2})/)?.[1] ?? null;

const parsePushKey = (text: string | null | undefined) => {
  const lines = (text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.length === 1 && ED25519_KEY.test(lines[0]) ? lines[0] : null;
};

const authorizeChecks = (config: Config, project: { name: string } | undefined, facts: AuthorizeFacts, pushKey: string | null) => [
  ...(project ? [] : [`unknown project ${facts.projectName}: declare it in the host file (projects.<name>.github)`]),
  // WS-R7: a mailbox is checked with the gate's own rule, so authorize-vm never writes a line the gate refuses.
  ...((usesWorkspaces(config) ? isPlainPath : (path: string) => SAFE_ROOT.test(path))(gateTarget(config, project?.name ?? facts.projectName)) ? [] : [`${usesWorkspaces(config) ? "the mailbox" : "paths.root"} ${gateTarget(config, project?.name ?? facts.projectName)} can't be written in a forced command (letters, digits, / . _ - only${usesWorkspaces(config) ? "; no folder name starting with a dot" : ""})`]),
  ...(facts.poolError ? [`libvirt pool ${config.libvirtPool}: ${facts.poolError} (is your user in group libvirt?)`] : []),
  ...(project && !facts.poolError && facts.pushKeyText === null ? [`no push key at ${facts.pushKeyFile}: it is saved by create-vm`] : []),
  ...(project && facts.pushKeyText === undefined ? [`${facts.pushKeyFile} can't be read by you: run with sudo`] : []),
  ...(project && typeof facts.pushKeyText === "string" && !pushKey ? [`${facts.pushKeyFile} is not one ed25519 public key: recreate it with create-vm`] : []),
  // HOST-F4: factory owns its home; root must not append through a .ssh it replaced with a link.
  ...(facts.sshDir?.exists && facts.sshDir.kind !== "dir" ? [`${parentOf(AUTHORIZED_KEYS)} is not a folder (${facts.sshDir.kind}): check it by hand`] : []),
  ...(facts.gateInstalled ? [] : [`the gate is not installed (${GIT_SHELL_COMMANDS_DIR}/${GATE_NAME}): run install-host first`]),
  ...(facts.authorizedKeys === null ? [`${AUTHORIZED_KEYS} is missing: run install-host first`] : []),
];

/** The plan that lets one project's VM push to and fetch from its bare repo (VM-R4, pure); config: the parsed config. */
export const planAuthorizeVm = (config: Config, facts: AuthorizeFacts): Plan => {
  const project = config.projects.find((candidate) => candidate.name === facts.projectName);
  const pushKey = parsePushKey(facts.pushKeyText);
  const stops = authorizeChecks(config, project, facts, pushKey);
  if (stops.length) return { ...emptyPlan(), stops };
  // The checks above stop without the project, its key or authorized_keys (null).
  const projectName = project!.name;
  const key = pushKey!;
  const line = authorizedKeyLine(projectName, gateTarget(config, projectName), key);
  const append = { type: "appendLine", path: AUTHORIZED_KEYS, line };
  if (facts.authorizedKeys === undefined || facts.sshDir?.unreadable) {
    return { ...emptyPlan(), actions: [append], notes: [`${parentOf(AUTHORIZED_KEYS)} can't be checked without root: run with sudo to see whether the key is already there`] };
  }
  const lines = facts.authorizedKeys!.split("\n").map((entry) => entry.trim()).filter((entry) => entry && !entry.startsWith("#"));
  if (lines.includes(line)) return emptyPlan();
  if (lines.some((entry) => keyBody(entry) === keyBody(key))) return { ...emptyPlan(), stops: [`this key is already in ${AUTHORIZED_KEYS} with another restriction: fix that line by hand`] };
  const ownCommand = `command="${GATE_NAME} ${projectName} `;
  if (lines.some((entry) => entry.includes(ownCommand))) return { ...emptyPlan(), stops: [`${AUTHORIZED_KEYS} has another key for ${projectName} (an earlier VM?): remove its line by hand, then run again`] };
  return { ...emptyPlan(), actions: [append] };
};
