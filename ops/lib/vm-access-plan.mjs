// Pure core of the VMs' SSH access to the host (spec docs/specs/VM-project-vm.md, VM-R4, VM-R6):
// - the gate's commands in factory's git-shell-commands (VM-Q7), installed by install-host;
// - the host's SSH server, on libvirt's bridge only, for factory only (VM-R6, VM-Q2), installed by install-host;
// - one VM's push key in factory's authorized_keys, restricted to the gate (VM-R4, HOST-D6), by authorize-vm.
import { hookFileContent } from "../hooks/hook-file.mjs";
import { FACTORY, FACTORY_HOME, NODE_BIN } from "./layout.mjs";
import { combinePlans, emptyPlan, planPath } from "./plan.mjs";

export const AUTHORIZED_KEYS = `${FACTORY_HOME}/.ssh/authorized_keys`;

/**
 * VM-Q7: the only commands git-shell may run for factory. Root-owned, so factory can't add one; git-shell
 * runs `no-interactive-login` for a login without a command, and `git-gate` for the forced command of every key.
 */
export const GIT_SHELL_COMMANDS_DIR = `${FACTORY_HOME}/git-shell-commands`;
const GATE_NAME = "git-gate";
const NO_LOGIN_NAME = "no-interactive-login";
const GATE_DIR_DESIRED = { path: GIT_SHELL_COMMANDS_DIR, kind: "dir", owner: "root", group: "root", mode: 0o755 };

const NO_LOGIN_SCRIPT = `#!/bin/sh
# Nobody & Sons (VM-Q7): run by git-shell when someone logs in as ${FACTORY} without a command.
printf '%s\\n' '${FACTORY}: interactive login is not allowed; this account only takes git push and fetch from the VMs' >&2
exit 128
`;

/**
 * The files of git-shell-commands, in creation order.
 * @param {string} gateSource content of ops/gate/git-gate.mjs
 */
export const gateCommandFiles = (gateSource) => {
  const file = (name, content) => ({ name, path: `${GIT_SHELL_COMMANDS_DIR}/${name}`, kind: "file", owner: "root", group: "root", mode: 0o755, content });
  return [file(GATE_NAME, hookFileContent(gateSource, NODE_BIN)), file(NO_LOGIN_NAME, NO_LOGIN_SCRIPT)];
};

const sameOwnerMode = (desired, observed) => observed.owner === desired.owner && observed.group === desired.group && observed.mode === desired.mode;

// Managed code, like the pre-receive hook (HOST-R6, R9): a changed file is replaced by the current version.
const planCommandFile = (desired, observed = { exists: false }) => {
  const { name: _name, ...action } = desired;
  if (!observed.exists) return { ...emptyPlan(), actions: [{ type: "createFile", ...action }] };
  if (observed.content !== desired.content) return { ...emptyPlan(), actions: [{ type: "replaceFile", ...action }] };
  if (sameOwnerMode(desired, observed)) return emptyPlan();
  const { content: _content, ...rest } = action;
  return { ...emptyPlan(), actions: [{ type: "fixOwnerMode", ...rest, from: `${observed.owner}:${observed.group} ${observed.mode?.toString(8)}` }] };
};

/**
 * Plans factory's git-shell-commands: exactly the gate and no-interactive-login (VM-Q7).
 * @param {{gateSource: string, gateCommands: {dir: object, names: string[], files: object}}} facts the folder as
 *   observed (planPath's shape), the names it holds, and each file's {exists, content, owner, group, mode}
 */
export const planGateCommands = ({ gateSource, gateCommands }) => {
  const dir = planPath(GATE_DIR_DESIRED, gateCommands.dir);
  if (gateCommands.dir.unreadable || dir.stops.length) return dir;
  const files = gateCommandFiles(gateSource);
  const extra = gateCommands.names.filter((name) => !files.some((file) => file.name === name));
  if (extra.length) return { ...emptyPlan(), stops: [`${GIT_SHELL_COMMANDS_DIR} holds other files (${extra.join(", ")}): each would be a command for ${FACTORY}; remove them by hand`] };
  return combinePlans(dir, ...files.map((file) => planCommandFile(file, gateCommands.files[file.name])));
};

export const SSHD_CONFIG_PATH = "/etc/ssh/sshd_config.d/10-nbs.conf";
export const SSH_SOCKET_DROPIN_PATH = "/etc/systemd/system/ssh.socket.d/10-nbs.conf";
const SSH_UNIT = "ssh.socket";

/**
 * VM-R6, VM-Q2: the host's sshd exists for the VMs only. On Ubuntu, ssh.socket listens in sshd's place and
 * systemd's generator turns ListenAddress into the socket's address. The file is named 10- so it is read
 * before the distribution's (sshd keeps the first value it reads).
 * @param {string} hostAddress the host's address on libvirt's bridge
 */
export const sshdConfig = (hostAddress) =>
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

/** The bridge appears when libvirt starts its network, after ssh.socket at boot: FreeBind lets the socket bind anyway. */
export const SSH_SOCKET_DROPIN = `# Nobody & Sons (VM-R6): listen on libvirt's bridge address before the bridge exists.
[Socket]
FreeBind=yes
`;

const ROOT_DIR = (path) => ({ path, kind: "dir", owner: "root", group: "root", mode: 0o755 });
const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));

const planConfigFile = (path, content, observedText) => {
  const desired = { path, kind: "file", owner: "root", group: "root", mode: 0o644, content };
  if (observedText === null || observedText === undefined) return { ...emptyPlan(), actions: [{ type: "createFile", ...desired }] };
  return observedText === content ? emptyPlan() : { ...emptyPlan(), actions: [{ type: "replaceFile", ...desired }] };
};

/**
 * Plans the host's SSH server for the VMs (VM-R6). Its config is written before openssh-server is installed,
 * so sshd never starts open to the network.
 * @param {{hostAddress: string|null, sshdInstalled: boolean, sshdConfigText: string|null,
 *   socketDropInText: string|null, paths: object}} facts hostAddress is null until libvirt's network exists
 */
export const planSshServer = (facts) => {
  if (!facts.hostAddress) return { ...emptyPlan(), notes: ["libvirt's network default has no address yet: the VMs' SSH server is set up when you run install-host again (VM-R6)"] };
  const changes = combinePlans(
    ...[parentOf(SSHD_CONFIG_PATH), parentOf(SSH_SOCKET_DROPIN_PATH)].map((path) => planPath(ROOT_DIR(path), facts.paths[path] ?? { exists: false })),
    planConfigFile(SSHD_CONFIG_PATH, sshdConfig(facts.hostAddress), facts.sshdConfigText),
    planConfigFile(SSH_SOCKET_DROPIN_PATH, SSH_SOCKET_DROPIN, facts.socketDropInText),
    facts.sshdInstalled ? emptyPlan() : { ...emptyPlan(), actions: [{ type: "installPackages", packages: ["openssh-server"] }] },
  );
  if (changes.stops.length || !changes.actions.length) return changes;
  return combinePlans(changes, { ...emptyPlan(), actions: [{ type: "daemonReload" }, { type: "restartService", unit: SSH_UNIT }] });
};

// An OpenSSH ed25519 public key, as create-vm saved it: it goes into authorized_keys after the forced command.
const ED25519_KEY = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}( [A-Za-z0-9@._:-]+)?$/;
// The root folder is written into the forced command: no quote, no space.
const SAFE_ROOT = /^\/[A-Za-z0-9/._-]+$/;

/** HOST-D6, VM-R4: a VM's key line, restricted to the gate for its project. */
export const authorizedKeyLine = (project, root, publicKey) => `restrict,command="${GATE_NAME} ${project} ${root}" ${publicKey}`;

const keyBody = (line) => line.match(/(ssh-[a-z0-9-]+ [A-Za-z0-9+/]+={0,2})/)?.[1] ?? null;

const parsePushKey = (text) => {
  const lines = (text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.length === 1 && ED25519_KEY.test(lines[0]) ? lines[0] : null;
};

const authorizeChecks = (config, project, facts, pushKey) => [
  ...(project ? [] : [`unknown project ${facts.projectName}: declare it in the host file (projects.<name>.github)`]),
  ...(SAFE_ROOT.test(config.root) ? [] : [`paths.root ${config.root} can't be written in a forced command (letters, digits, / . _ - only)`]),
  ...(facts.poolError ? [`libvirt pool ${config.libvirtPool}: ${facts.poolError} (is your user in group libvirt?)`] : []),
  ...(project && !facts.poolError && facts.pushKeyText === null ? [`no push key at ${facts.pushKeyFile}: it is saved by create-vm`] : []),
  ...(project && facts.pushKeyText !== null && facts.pushKeyText !== undefined && !pushKey ? [`${facts.pushKeyFile} is not one ed25519 public key: recreate it with create-vm`] : []),
  ...(facts.gateInstalled ? [] : [`the gate is not installed (${GIT_SHELL_COMMANDS_DIR}/${GATE_NAME}): run install-host first`]),
  ...(facts.authorizedKeys === null ? [`${AUTHORIZED_KEYS} is missing: run install-host first`] : []),
];

/**
 * The plan that lets one project's VM push to and fetch from its bare repo (VM-R4, pure).
 * @param {{root: string, libvirtPool: string, projects: object[]}} config parsed config (ops/lib/config.mjs)
 * @param {{projectName: string, poolError: string|null, pushKeyText: string|null, pushKeyFile: string,
 *   authorizedKeys: string|null|undefined, gateInstalled: boolean}} facts authorizedKeys is null when missing,
 *   undefined when it can't be read (without root)
 */
export const planAuthorizeVm = (config, facts) => {
  const project = config.projects.find((candidate) => candidate.name === facts.projectName);
  const pushKey = parsePushKey(facts.pushKeyText);
  const stops = authorizeChecks(config, project, facts, pushKey);
  if (stops.length) return { ...emptyPlan(), stops };
  const line = authorizedKeyLine(project.name, config.root, pushKey);
  const append = { type: "appendLine", path: AUTHORIZED_KEYS, line };
  if (facts.authorizedKeys === undefined) return { ...emptyPlan(), actions: [append], notes: [`${AUTHORIZED_KEYS} can't be read without root: run with sudo to see whether the key is already there`] };
  const lines = facts.authorizedKeys.split("\n").map((entry) => entry.trim()).filter((entry) => entry && !entry.startsWith("#"));
  if (lines.includes(line)) return emptyPlan();
  if (lines.some((entry) => keyBody(entry) === keyBody(pushKey))) return { ...emptyPlan(), stops: [`this key is already in ${AUTHORIZED_KEYS} with another restriction: fix that line by hand`] };
  const ownCommand = `command="${GATE_NAME} ${project.name} `;
  if (lines.some((entry) => entry.includes(ownCommand))) return { ...emptyPlan(), stops: [`${AUTHORIZED_KEYS} has another key for ${project.name} (an earlier VM?): remove its line by hand, then run again`] };
  return { ...emptyPlan(), actions: [append] };
};
