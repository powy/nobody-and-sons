// Pure core of ops/provision-vm.mjs (VM-R7, VM-R9): from the config and the observed host and VM, the plan
// that checks out the project in its VM, installs its runtimes, brings the agent kit and the director's files, and
// proves Claude works. The project kit is never copied into the checkout (VM-R19).
// The shell reads the VM's state with one read-only SSH call (probeScript), then runs each action over SSH.
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { APT_OPTIONS, VM_LAYER } from "./base-image-content.mjs";
import { DIRECTOR_FILES_STAMP, HASH_VALUE, directorFilesHashCommand } from "./director-files.mjs";
import { USER_BUS, directorRunning, directorSession, directorUnit } from "./nbs-vm-plan.mjs";
import { AGENT, NODE_BIN, TEST_HOST_MARKER, projectPaths, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { HOST_ALIAS, vmName, vmSshOptions } from "./vm-content.mjs";
import { LOG_SERVE_CONFIG_PATH, LOG_SERVE_PATH, logKeyAuthorizedLines, logServeConfig, logServeScript } from "./log-serve.mjs";
import { MANAGED_SETTINGS } from "./base-image-content.mjs";
import { GUARD_CHECK_COMMAND, TRUST_ANSWERS, trustCheckCommand, trustFoldersCommand } from "./vm-claude-settings.mjs";
import { directorFolder, goalsPath, initDirectorRepoScript, writeDefaultGoalsScript } from "./director-goals.mjs";
import { keyComment, logKeyPaths } from "./vm-log-key-plan.mjs";

export const REQUIRED_TOOLS = ["virsh", "ssh", "ssh-keygen", "ssh-add", "rsync"];

/** The host's SSH server key, pinned in the VM before its first clone (VM-D12: never trusted on first use). */
export const HOST_KEY_FILE = "/etc/ssh/ssh_host_ed25519_key.pub";

/** How long the read-only probe may take. */
export const PROBE_TIMEOUT_MS = 60 * 1000;

const AGENT_HOME = `/home/${AGENT}`;

/** Files that make mise install runtimes for a project. */
const MISE_FILES = ["mise.toml", ".mise.toml", ".tool-versions", "mise/config.toml", ".mise/config.toml", ".config/mise.toml", ".config/mise/config.toml"];

/** Time limit of each step: the VM is untrusted, a stuck command must not block the run forever. */
const TIMEOUT_MINUTES = {
  trustHost: 1,
  setOrigin: 1,
  cloneRepo: 15,
  installRuntimes: 30,
  copyAgentKit: 5,
  bringAgentKit: 5,
  copyDirectorFiles: 5,
  installDirectorFiles: 2,
  checkClaude: 3,
  testHostPackages: 30,
  testHostGroup: 1,
  testHostManager: 5,
  testHostNetwork: 2,
  testHostSshd: 2,
  testHostMarker: 1,
  installLogServe: 1,
  authorizeLogKeys: 1,
  writeManagedSettings: 1,
  writeDefaultGoals: 1,
  initDirectorRepo: 1,
  trustFolders: 1,
};

/** DEV-R4: what a test-host VM needs to run the factory's scripts (x86 hosts: qemu-system-x86). */
export const TEST_HOST_PACKAGES = ["libvirt-daemon-system", "qemu-system-x86", "qemu-utils", "virtinst", "xorriso", "nftables", "openssh-server"];

/** DEV-R4, DEV-D2: libvirt's `default` network inside a test-host VM, off the host's 192.168.122.0/24. */
export const INNER_NETWORK = { subnet: "192.168.123.0/24", address: "192.168.123.1" };

/** DEV-R4: keeps agent's SSH when the host copy restricts sshd (VM-D17 writes 10-nbs.conf). */
export const SSH_DROPIN_FILE = "/etc/ssh/sshd_config.d/05-nbs-dev.conf";

/**
 * DEV-R4: lets ssh.socket hold both the drop-in's 0.0.0.0:22 and the copy's bridge address on port 22 (VM-D17):
 * without SO_REUSEPORT the second bind fails, the whole socket unit fails, and nothing listens any more.
 */
export const SSH_SOCKET_DROPIN_FILE = "/etc/systemd/system/ssh.socket.d/05-nbs-dev.conf";
const SSH_SOCKET_DROPIN_DIR = "/etc/systemd/system/ssh.socket.d";

export { TEST_HOST_MARKER };
const TEST_HOST_MARKER_DIR = dirname(TEST_HOST_MARKER);

/** The libvirt XML of the inner network (DEV-R4): NAT and DHCP, like the network libvirt ships, on INNER_NETWORK. */
export const innerNetworkXml = () => {
  const prefix = INNER_NETWORK.address.replace(/\.\d+$/, "");
  return [
    "<network>",
    "  <name>default</name>",
    "  <forward mode='nat'/>",
    "  <bridge name='virbr0' stp='on' delay='0'/>",
    `  <ip address='${INNER_NETWORK.address}' netmask='255.255.255.0'>`,
    "    <dhcp>",
    `      <range start='${prefix}.2' end='${prefix}.254'/>`,
    "    </dhcp>",
    "  </ip>",
    "</network>",
    "",
  ].join("\n");
};

/**
 * The SSH drop-in's content (DEV-R4). Both keywords add up across sshd's files (VM-D17): sshd still listens on every
 * IPv4 address of the VM, whatever DHCP gives it, and agent stays allowed next to the copy's `factory`.
 */
export const sshDropinContent = () =>
  [
    "# Written by nobody-and-sons ops/provision-vm.mjs (DEV-R4): keeps agent's SSH in this test-host VM",
    "# when the host copy's install-host restricts sshd (10-nbs.conf). Change the script, not this file.",
    "ListenAddress 0.0.0.0",
    "AllowUsers agent",
    "",
  ].join("\n");

/** The ssh.socket drop-in's content (DEV-R4, SSH_SOCKET_DROPIN_FILE). */
export const sshSocketDropinContent = () =>
  [
    "# Written by nobody-and-sons ops/provision-vm.mjs (DEV-R4): 0.0.0.0:22 and the host copy's bridge address",
    "# on port 22 can only be bound together with SO_REUSEPORT. Change the script, not this file.",
    "[Socket]",
    "ReusePort=yes",
    "",
  ].join("\n");

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** An IPv4 address as a number, or null. */
const ipv4Number = (text) => {
  const parts = text.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return null;
  return parts.reduce((total, part) => total * 256 + Number(part), 0);
};

/** An IPv4 network "a.b.c.d/n" as {base, size}, or null. */
const ipv4Network = (cidr) => {
  const match = cidr.match(/^([\d.]+)\/(\d{1,2})$/);
  const address = match ? ipv4Number(match[1]) : null;
  if (address === null || Number(match[2]) > 32) return null;
  const size = 2 ** (32 - Number(match[2]));
  return { base: address - (address % size), size };
};

const networksOverlap = (left, right) => left.base < right.base + right.size && right.base < left.base + left.size;

/** The project's checkout in its VM: where nbs-director looks for it (`$HOME/<project>`). */
export const vmRepoDir = (project) => `${AGENT_HOME}/${project}`;

/** The project's bare repo on the host, through the SSH alias create-vm writes in the VM (HOST_ALIAS, push key, factory). */
export const cloneUrl = (root, project) => `${HOST_ALIAS}:${projectPaths(root, project).bareRepo}`;

/** WS-R7: the VM's origin: its mailbox with the split layout, today's bare repo otherwise. */
export const originUrl = (config, project) => (usesWorkspaces(config) ? `${HOST_ALIAS}:${workspacePaths(config, project).mailbox}` : cloneUrl(config.root, project));

/** A string as one word for a POSIX shell. */
export const shellQuote = (text) => `'${text.replace(/'/g, `'\\''`)}'`;

/** VM-R7: commands run in an interactive login shell: the dotfiles put claude, mise and node on the PATH only there. */
export const loginShell = (script) => `bash -lic ${shellQuote(script)}`;

/** The host's key as recorded in known_hosts ("ssh-ed25519 <base64>"), or null when the file isn't an ed25519 key. */
const hostKeyOf = (keyFileText) => keyFileText.trim().match(/^(ssh-ed25519 [A-Za-z0-9+/=]+)(\s|$)/)?.[1] ?? null;

/**
 * The read-only script that reports the VM's state, one `key=value` line each (parseProbe).
 * `host=` is the key the VM holds for the host's address (empty when none), so the plan can compare it (VM-D12).
 * With `testHost`, `th-` lines report the test-host state (DEV-R4), read as root with `sudo -n` (passwordless in the
 * base image, IMG-Q4): it never waits for a password.
 * @param {{project: string, hostAddress: string, testHost?: boolean}} inputs
 */
export const probeScript = ({ project, hostAddress, testHost = false }) =>
  [
    `r=${shellQuote(vmRepoDir(project))}`,
    `yn() { if "$@" >/dev/null 2>&1; then echo yes; else echo no; fi; }`,
    `echo "repo=$(yn test -d "$r/.git")"`,
    `echo "origin=$(cd "$r" 2>/dev/null && git remote get-url origin 2>/dev/null)"`,
    `echo "host=$(ssh-keygen -F ${shellQuote(hostAddress)} -f "$HOME/.ssh/known_hosts" 2>/dev/null | awk '!/^#/ { print $2 " " $3; exit }')"`,
    `c=no; for f in ${MISE_FILES.join(" ")}; do [ -f "$r/$f" ] && c=yes; done; echo "mise-config=$c"`,
    `echo "mise-missing=$( (cd "$r" 2>/dev/null && out=$(mise ls --missing 2>/dev/null) && [ -z "$out" ]) && echo no || echo yes)"`,
    ...logCopyProbeLines(project),
    ...claudeSettingsProbeLines(project),
    // VM-R12: the director's goals.md, a link counted as there (never written through).
    `echo "director-goals=$(yn sh -c '[ -e "$HOME/director/${project}/goals.md" ] || [ -L "$HOME/director/${project}/goals.md" ]')"`,
    // VM-R14: the director's folder is a git repo (made whole or not at all: a .git there is a complete one).
    `echo "director-repo=$(yn sh -c '[ -e "$HOME/director/${project}/.git" ] || [ -L "$HOME/director/${project}/.git" ]')"`,
    ...agentKitProbeLines(project),
    // VM-R18: the director's files as installed (a hash of their content: a hand change counts too).
    `echo "director-files=$(${directorFilesHashCommand()})"`,
    ...(testHost ? testHostProbeLines() : []),
  ].join("\n");

/** AGC-R8: where provision-vm stages the factory's agent kit in a VM (the agent's own copy of kit/agent-setup). */
export const VM_AGENT_KIT_DIR = `${AGENT_HOME}/.local/share/nbs/agent-kit`;
/** VM-R18: where provision-vm stages the director's files in a VM, laid out as in the repo, before installing them. */
export const VM_DIRECTOR_FILES_DIR = `${AGENT_HOME}/.local/share/nbs/director-files`;
/** AGC-D11: the factory's Node in a VM (the kit's FACTORY_NODE), never the PATH's: mise's shims come first there. */
const VM_NODE = NODE_BIN;
const KIT_TOOLS = "for t in claude codex";
const kitDryRun = `${VM_NODE} "$k/install.mjs" --tool "$t" --vm --dry-run`;

/**
 * AGC-R8: the staged kit's tree hash (sha256sum of each file, as ./path, sorted in C order, then hashed: agentKitHash
 * on the host), whether both tools' --vm dry runs plan nothing (missing: no staged kit), and the director's session.
 */
const agentKitProbeLines = (project) => [
  `k=${shellQuote(VM_AGENT_KIT_DIR)}`,
  `echo "agent-kit=$( (cd "$k" 2>/dev/null && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum) | sha256sum | cut -d ' ' -f 1)"`,
  `if [ ! -d "$k" ]; then p=missing; else p=nothing; ${KIT_TOOLS}; do ${kitDryRun} 2>/dev/null | grep -x 'Nothing to do.' >/dev/null || p=changes; done; fi; echo "agent-kit-plan=$p"`,
  `echo "director-session=$(if ${directorRunning(project)}; then echo yes; else echo no; fi)"`,
];

/**
 * AGC-R8: the hash the probe reports for a kit tree: each regular file's sha256sum line (`<hash>  ./<path>`), sorted by
 * path in byte order (LC_ALL=C), then hashed; no file is the hash of nothing.
 * @param {Array<{path: string, content: Buffer}>} files paths relative to the kit, with /
 */
export const agentKitHash = (files) => {
  // sha256sum escapes a name holding \ or a newline: such a name would never hash the same on both sides.
  const odd = files.find((file) => /[\\\n]/.test(file.path));
  if (odd) throw new Error(`a file name sha256sum would escape (\\ or a newline): "${odd.path.replaceAll("\n", "\\n")}"`);
  const lines = files
    .map((file) => ({ key: Buffer.from(`./${file.path}`), line: `${createHash("sha256").update(file.content).digest("hex")}  ./${file.path}\n` }))
    .sort((left, right) => Buffer.compare(left.key, right.key))
    .map((entry) => entry.line);
  return sha256(lines.join(""));
};

// HRLY-R9: the hash of the wrapper followed by its settings (each missing one counts as empty) and the hash of the
// key's marked authorized_keys lines, sorted. Both lines are always there: sha256sum of nothing is a hash too.
const logCopyProbeLines = (project) => [
  `echo "log-serve=$(cat ${LOG_SERVE_PATH} ${LOG_SERVE_CONFIG_PATH} 2>/dev/null | sha256sum | cut -d ' ' -f 1)"`,
  `echo "log-keys=$(grep -E ${shellQuote(markedLinePattern(project))} "$HOME/.ssh/authorized_keys" 2>/dev/null | LC_ALL=C sort | sha256sum | cut -d ' ' -f 1)"`,
];

// VM-R11: the managed settings' hash (of nothing when missing); the agent's own settings are the kit step's (AGC-R8).
// VM-R15: whether the project's folders are trusted (TRUST_ANSWERS; it only reads).
const claudeSettingsProbeLines = (project) => [
  `echo "claude-managed=$(cat ${MANAGED_SETTINGS_PATH} 2>/dev/null | sha256sum | cut -d ' ' -f 1)"`,
  `echo "claude-trust=$(${trustCheckCommand(CLAUDE_STATE_PATH, trustedFolders(project))})"`,
];

/** VM-R15: Claude Code's per-user state, where folders are trusted. */
const CLAUDE_STATE_PATH = `${AGENT_HOME}/.claude.json`;

/** VM-R15: the folders Claude starts in, trusted in advance: the checkout and the director's folder. */
const trustedFolders = (project) => [vmRepoDir(project), directorFolder(project)];

/** IMG-R12, VM-R11: Claude Code's managed settings, root's, above the user's. */
const MANAGED_SETTINGS_PATH = "/etc/claude-code/managed-settings.json";

/** HRLY-R9: the authorized_keys lines provision-vm manages end with the key's comment (keyComment). */
const markedLinePattern = (project) => ` ${keyComment(project)}$`;

/** HRLY-R9: the hash the probe reports for these authorized_keys lines (sha256sum of the sorted lines). */
export const authorizedLinesHash = (lines) => sha256(lines.length ? `${[...lines].sort().join("\n")}\n` : "");

/** The libvirt connection inside a test-host VM (the same URI as the host's scripts, ops/lib/libvirt.mjs). */
const INNER_VIRSH = "sudo -n virsh --connect qemu:///system";

// th-missing: dpkg's status ends in "ok installed" for an installed package, held or not.
// th-net: the inner network's address, only when it is active and starts at boot (otherwise the step runs again).
// th-own: the VM's own address and prefix, on the interface of its default route (empty without one).
// th-sshd: the SSH drop-in's hash, reported only when the ssh.socket drop-in is in place too (one step writes both)
// and ssh.socket hasn't failed (a failed socket wouldn't come back at the next boot: the step runs again).
const testHostProbeLines = () => [
  `m=; for p in ${TEST_HOST_PACKAGES.join(" ")}; do dpkg-query -W -f='\${Status}' "$p" 2>/dev/null | grep -q 'ok installed$' || m="$m $p"; done; echo "th-missing=\${m# }"`,
  `echo "th-group=$(yn sh -c 'id -nG ${AGENT} | tr " " "\\n" | grep -qx libvirt')"`,
  // The groups of agent's systemd user manager, read from a service it runs (not from this login, which has its own).
  `echo "th-manager=$(${managerSeesLibvirtCommand()})"`,
  `ni=$(${INNER_VIRSH} net-info default 2>/dev/null)`,
  `if printf '%s\\n' "$ni" | grep -q '^Active: *yes' && printf '%s\\n' "$ni" | grep -q '^Autostart: *yes'; then a=$(${INNER_VIRSH} net-dumpxml default 2>/dev/null | sed -n "s/.*<ip address='\\([0-9.]*\\)'.*/\\1/p" | head -n 1); else a=; fi; echo "th-net=$a"`,
  `d=$(ip -4 route show default 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit } }')`,
  `echo "th-own=$(ip -4 -o addr show dev "$d" scope global 2>/dev/null | awk '{ print $4; exit }')"`,
  `s=$(sha256sum ${SSH_SOCKET_DROPIN_FILE} 2>/dev/null | cut -d ' ' -f 1)`,
  `if [ -f ${SSH_DROPIN_FILE} ] && [ "$s" = ${sha256(sshSocketDropinContent())} ] && ! systemctl is-failed --quiet ssh.socket; then echo "th-sshd=$(sha256sum ${SSH_DROPIN_FILE} | cut -d ' ' -f 1)"; else echo "th-sshd=none"; fi`,
  `echo "th-marker=$(yn test -f ${TEST_HOST_MARKER})"`,
];

const PROBE_BOOLEANS = { repo: "repo", "mise-config": "miseConfig", "mise-missing": "miseMissing", "director-goals": "directorGoals", "director-repo": "directorRepo", "director-session": "directorSession" };
/** HRLY-R9, VM-R11, AGC-R8, VM-R18: hashes from the probe. */
const PROBE_HASHES = { "log-serve": "logServe", "log-keys": "logKeys", "claude-managed": "claudeManaged", "agent-kit": "agentKit", "director-files": "directorFiles" };
/** AGC-R8: what the staged kit's dry runs say. */
const AGENT_KIT_PLANS = ["nothing", "changes", "missing"];
/** VM-D16: values read from the VM are printed later: printable ASCII only, and short. */
const PRINTABLE_VALUE = /^[\x20-\x7e]{0,500}$/;

/** DEV-R4: how each `th-` value must look; anything else is refused (VM-D16: the VM is untrusted). */
const TEST_HOST_VALUES = {
  "th-missing": (value) => value === "" || value.split(" ").every((name) => TEST_HOST_PACKAGES.includes(name)),
  "th-group": (value) => ["yes", "no"].includes(value),
  "th-manager": (value) => ["yes", "no"].includes(value),
  "th-net": (value) => value === "" || ipv4Number(value) !== null,
  "th-own": (value) => value === "" || ipv4Network(value) !== null,
  "th-sshd": (value) => value === "none" || /^[0-9a-f]{64}$/.test(value),
  "th-marker": (value) => ["yes", "no"].includes(value),
};

/** One line of the probe's answer: one of its keys, then its value. */
const PROBE_LINE = new RegExp(`^(${["origin", "host", "claude-trust", "agent-kit-plan", ...Object.keys(PROBE_BOOLEANS), ...Object.keys(PROBE_HASHES), ...Object.keys(TEST_HOST_VALUES)].join("|")})=(.*)$`);

/** The test-host part of the probe's answer: null when it has no `th-` line (not a test host). */
const parseTestHost = (pairs) => {
  const keys = Object.keys(TEST_HOST_VALUES);
  if (!keys.some((key) => key in pairs)) return { ok: true, value: null };
  const missing = keys.filter((key) => !(key in pairs));
  if (missing.length) return { ok: false, error: `the VM's answer lacks ${missing.join(", ")}` };
  const invalid = keys.filter((key) => !TEST_HOST_VALUES[key](pairs[key]));
  if (invalid.length) return { ok: false, error: `the VM's answer has unexpected values for ${invalid.join(", ")}` };
  return {
    ok: true,
    value: {
      missingPackages: pairs["th-missing"] ? pairs["th-missing"].split(" ") : [],
      libvirtGroup: pairs["th-group"] === "yes",
      managerGroup: pairs["th-manager"] === "yes",
      innerNetwork: pairs["th-net"],
      ownAddress: pairs["th-own"],
      sshDropin: pairs["th-sshd"] === "none" ? "" : pairs["th-sshd"],
      marker: pairs["th-marker"] === "yes",
    },
  };
};

/**
 * The VM's state from the probe's output. Other lines (an interactive shell's warnings) are ignored.
 * `testHost` is the test-host state (DEV-R4), or null when the probe didn't ask for it.
 * @param {string} text
 * @returns {{ok: true, value: {repo: boolean, origin: string, hostKey: string, miseConfig: boolean, miseMissing: boolean, logServe: string, logKeys: string, directorFiles: string,
 *   testHost: {missingPackages: string[], libvirtGroup: boolean, managerGroup: boolean, innerNetwork: string, ownAddress: string, sshDropin: string, marker: boolean} | null}}
 *   | {ok: false, error: string}}
 */
export const parseProbe = (text) => {
  const pairs = Object.fromEntries(
    text
      .split("\n")
      .map((line) => line.match(PROBE_LINE))
      .filter(Boolean)
      .map((match) => [match[1], match[2].trim()]),
  );
  const missing = ["origin", "host", "claude-trust", "agent-kit-plan", ...Object.keys(PROBE_BOOLEANS), ...Object.keys(PROBE_HASHES)].filter((key) => !(key in pairs));
  if (missing.length) return { ok: false, error: `the VM's answer lacks ${missing.join(", ")}` };
  const invalid = [
    ...Object.keys(PROBE_BOOLEANS).filter((key) => !["yes", "no"].includes(pairs[key])),
    ...["origin", "host"].filter((key) => !PRINTABLE_VALUE.test(pairs[key])),
    ...Object.keys(PROBE_HASHES).filter((key) => !HASH_VALUE.test(pairs[key])),
    ...(AGENT_KIT_PLANS.includes(pairs["agent-kit-plan"]) ? [] : ["agent-kit-plan"]),
    ...(TRUST_ANSWERS.includes(pairs["claude-trust"]) ? [] : ["claude-trust"]),
  ];
  if (invalid.length) return { ok: false, error: `the VM's answer has unexpected values for ${invalid.join(", ")}` };
  const testHost = parseTestHost(pairs);
  if (!testHost.ok) return testHost;
  const booleans = Object.fromEntries(Object.entries(PROBE_BOOLEANS).map(([key, name]) => [name, pairs[key] === "yes"]));
  const hashes = Object.fromEntries(Object.entries(PROBE_HASHES).map(([key, name]) => [name, pairs[key]]));
  return { ok: true, value: { ...booleans, origin: pairs.origin, hostKey: pairs.host, testHost: testHost.value, ...hashes, claudeTrust: pairs["claude-trust"], agentKitPlan: pairs["agent-kit-plan"] } };
};

/** VM-R9: Claude answered the check: the last non-empty line is "OK" (a trailing period allowed). */
export const claudeAnswered = (stdout) => /^OK\.?$/.test(stdout.trim().split("\n").at(-1)?.trim() ?? "");

/** VM-R9: the check failed because Claude isn't logged in yet (then the login is the remaining manual step). */
export const claudeNeedsLogin = (output) => /\/login|not logged in|log ?in|API key|authenticat/i.test(output);

/** The host log file of one provision-vm run (VM-R7, VM-D15). */
export const provisionLogPath = (stateHome, project, stamp) => `${stateHome}/nbs/provision-vm/${project}-${stamp}.log`;

/**
 * What stops the script before it can read the VM: without these, the VM is not contacted.
 * @param {object} config parsed config
 * @param {object} facts see planProvisionVm
 */
export const reachChecks = (config, facts) => {
  const project = config.projects.find((candidate) => candidate.name === facts.projectName);
  const missingTools = REQUIRED_TOOLS.filter((tool) => !facts.commands[tool]);
  const name = vmName(facts.projectName);
  return [
    ...(project ? [] : [`unknown project ${facts.projectName}: declare it in the host file (projects.<name>.github)`]),
    ...(missingTools.length ? [`missing tools: ${missingTools.join(", ")} (Debian: rsync, openssh-client, libvirt-clients)`] : []),
    ...(project && !facts.domainRunning ? [`${name} is not running (virsh start ${name})`] : []),
    ...(project && facts.domainRunning && !facts.address ? [`${name} has no IPv4 address yet (virsh domifaddr ${name} --source lease)`] : []),
    ...(facts.poolError ? [`libvirt pool ${config.libvirtPool}: ${facts.poolError} (is your user in group libvirt?)`] : []),
    ...(project && !facts.poolError && /\s/.test(facts.knownHostsFile ?? "") ? [`${facts.knownHostsFile}: a path with spaces can't be passed to rsync's ssh`] : []),
    ...(project && !facts.poolError && !facts.knownHostsExists ? [`no recorded host key for ${name} at ${facts.knownHostsFile}: it is written by create-vm`] : []),
    ...(facts.userKeyUsable === false ? ["your SSH key can't be used without a terminal: load it with ssh-add (VM-D5)"] : []),
    ...(facts.hostAddress ? [] : ["libvirt network default has no IPv4 address (virsh net-dumpxml default)"]),
  ];
};

const vmAction = (type, facts, fields) => ({
  type,
  name: vmName(facts.projectName),
  address: facts.address,
  knownHostsFile: facts.knownHostsFile,
  timeoutMinutes: TIMEOUT_MINUTES[type],
  ...fields,
});

/**
 * The plan that provisions one project VM (pure). Each step already done is skipped (VM-R7), so a run resumes.
 * A testHost project gets the test-host steps first (DEV-R4); there, a checkout problem skips the checkout steps
 * with a note instead of stopping (DEV-D3).
 * @param {object} config parsed config (ops/lib/config.mjs)
 * @param {object} facts projectName, commands, domainRunning, address, knownHostsFile, knownHostsExists, poolError,
 *   userKeyUsable, hostAddress, hostKey (HOST_KEY_FILE's text, or null), probe (parseProbe's value, or null),
 *   probeError (why the VM's state couldn't be read, already printable, or null),
 *   publishedLogKeys (the texts of the log key's published halves, HRLY-D5: none, one, or two during a rotation),
 *   agentKitDir (the kit tree to copy: kit/agent-setup at HEAD, unpacked), agentKitHash (agentKitHash of it),
 *   agentKitDirty (the host's kit/agent-setup has uncommitted changes), agentKitError (why the tree couldn't be read, or null),
 *   directorFilesDir (the director's files at HEAD, staged as in the repo), directorFilesHash (directorFilesHash of them),
 *   directorFilesCommit (that HEAD), directorFilesDirty (local changes to them), directorFilesError (why they couldn't be
 *   read, or null)
 */
export const planProvisionVm = (config, facts) => {
  const checks = reachChecks(config, facts);
  if (checks.length) return { ...emptyPlan(), stops: checks };
  const project = config.projects.find((candidate) => candidate.name === facts.projectName);
  const name = vmName(project.name);
  // AGC-R8, VM-R18: the kit tree and the director's files must be read before anything changes in the VM.
  if (facts.agentKitError) return { ...emptyPlan(), stops: [facts.agentKitError] };
  if (facts.directorFilesError) return { ...emptyPlan(), stops: [facts.directorFilesError] };
  if (!facts.probe) return { ...emptyPlan(), stops: [`cannot read ${name}'s state over SSH: ${facts.probeError ?? "no answer"}`] };

  const testHost = project.testHost ? planTestHost(facts) : emptyPlan();
  if (testHost.stops.length) return { ...emptyPlan(), stops: testHost.stops };
  const logCopy = planLogCopy(facts);
  if (logCopy.stops.length) return { ...emptyPlan(), stops: logCopy.stops };
  const settings = planClaudeSettings(facts);
  const goals = planDefaultGoals(facts);
  const repo = planDirectorRepo(facts);
  const checkout = planCheckout(config, project, facts);
  const agentKit = planAgentKit(facts);
  const directorFiles = planDirectorFiles(facts);
  // On a test host, a checkout problem skips only the checkout steps (DEV-D3): the test-host steps don't depend on it,
  // and the checkout is left as it is, as VM-R7 requires. A plain VM stops, as before.
  const skipped = Boolean(checkout.problem) && project.testHost;
  if (checkout.problem && !skipped) return { ...emptyPlan(), stops: [checkout.problem] };
  return {
    ...emptyPlan(),
    actions: [
      ...testHost.actions,
      ...logCopy.actions,
      ...settings.actions,
      ...goals.actions,
      ...repo.actions,
      ...(skipped ? [] : checkout.actions),
      ...agentKit.actions,
      ...directorFiles.actions,
      vmAction("checkClaude", facts, { script: `claude -p 'Reply with the single word OK.'` }),
    ],
    notes: [...testHost.notes, ...logCopy.notes, ...settings.notes, ...goals.notes, ...repo.notes, ...(skipped ? [`checkout steps skipped: ${checkout.problem}`] : checkout.notes), ...agentKit.notes, ...directorFiles.notes],
  };
};

/**
 * VM-R11: the factory's Claude settings (IMG-R15) in an existing VM: the managed settings as the image writes them
 * (no final newline). The dotfiles' read restriction and env-guard are the kit step's now (AGC-R8: settings.json is the
 * kit's, AGC-R6). VM-R15: the checkout and the director's folder trusted in ~/.claude.json, as
 * agent; a file that can't be used is a note.
 */
const planClaudeSettings = (facts) => {
  const { probe } = facts;
  const managed = MANAGED_SETTINGS.trim();
  const folders = trustedFolders(facts.projectName);
  return {
    actions: [
      ...(probe.claudeManaged === sha256(managed) ? [] : [vmAction("writeManagedSettings", facts, { path: MANAGED_SETTINGS_PATH, script: writeManagedSettingsScript(managed) })]),
      ...(probe.claudeTrust === "no" ? [vmAction("trustFolders", facts, { path: CLAUDE_STATE_PATH, folders, script: trustFoldersCommand(CLAUDE_STATE_PATH, folders) })] : []),
    ],
    notes: [
      ...(TRUST_FIXES[probe.claudeTrust] ? [trustWarning(vmName(facts.projectName), folders, TRUST_FIXES[probe.claudeTrust])] : []),
    ],
  };
};

/**
 * VM-R15 (user, 2026-12-08): what is wrong with a ~/.claude.json provision-vm can't use, and how to fix it by hand.
 * The file is never rewritten: it may hold the login, and a rewrite of what can't be read would lose it.
 */
export const TRUST_FIXES = {
  "error-link": {
    problem: "is a link (or not a plain file)",
    fix: 'replace it with a plain file holding what it points to: cp --remove-destination "$(readlink -f ~/.claude.json)" ~/.claude.json && chmod 600 ~/.claude.json',
  },
  "error-read": { problem: "can't be read", fix: "check its owner and mode (agent, 600): sudo chown agent: ~/.claude.json && chmod 600 ~/.claude.json" },
  "error-json": {
    problem: "isn't a JSON object",
    fix: "repair it in an editor, or move it aside (mv ~/.claude.json ~/.claude.json.broken), then start claude once (it may ask you to log in again)",
  },
  "error-projects": { problem: 'has a "projects" key that isn\'t an object', fix: "make it {} in an editor (Claude rebuilds its entries)" },
  "error-entry": { problem: 'has an entry under "projects" that isn\'t an object for one of the folders below', fix: "make that entry {} in an editor" },
};

const trustWarning = (vm, folders, { problem, fix }) =>
  `Warning: ~/.claude.json in ${vm} ${problem}, so Claude may show its folder-trust prompt in ${folders.join(" and ")}, and an unattended director stalls there (VM-R15). To fix it by hand, in the VM as agent: ${fix}; then run provision-vm again.`;

/**
 * AGC-R8: the VM brought to the factory's agent kit: the host's kit copied when the staged one differs (or is missing),
 * then installed with --vm for Claude Code and Codex, unless both dry runs already plan nothing. The step itself
 * refuses while the director's session exists (checked when it runs, not only here): it lists what would change,
 * changes nothing, and exits 3.
 */
const planAgentKit = (facts) => {
  const { probe } = facts;
  const stale = probe.agentKit !== facts.agentKitHash || probe.agentKitPlan === "missing";
  const dirty = facts.agentKitDirty ? ["kit/agent-setup has uncommitted changes: VMs get its last commit only (AGC-R8)"] : [];
  if (!stale && probe.agentKitPlan === "nothing") return { actions: [], notes: dirty };
  const project = facts.projectName;
  const name = vmName(project);
  const session = directorSession(project);
  return {
    actions: [
      ...(stale ? [vmAction("copyAgentKit", facts, { from: facts.agentKitDir, to: VM_AGENT_KIT_DIR })] : []),
      vmAction("bringAgentKit", facts, { project, dir: VM_AGENT_KIT_DIR, session, script: bringAgentKitScript(project) }),
    ],
    notes: [
      ...dirty,
      ...(probe.directorSession
        ? [`the director runs (service nbs-director@${project} or tmux session ${session} in ${name}): the agent kit step will list what would change and change no agent file; stop it (nbs director stop ${project}), then run provision-vm again (AGC-R8)`]
        : []),
      `Codex in ${name} skips its hooks (the command guard, the session log) until they are trusted: once the kit step has run, start codex there and trust them (AGC-Q8: Codex isn't run unattended, except by the general review, read-only: CUT-D35)`,
    ],
  };
};

/** AGC-R8: the exit code of bringAgentKitScript when the director's session exists (nothing changed). */
export const DIRECTOR_RUNNING_EXIT = 3;

const bringAgentKitScript = (project) =>
  [
    `[ -x ${VM_NODE} ] || { echo "no factory Node at ${VM_NODE} (AGC-D11): re-create this VM from a current base image"; exit 1; }`,
    `k=${shellQuote(VM_AGENT_KIT_DIR)}`,
    `if ${directorRunning(project)}; then echo "the director runs in ${vmName(project)}: no agent file changed; it would change:"; ${KIT_TOOLS}; do ${kitDryRun}; done; exit ${DIRECTOR_RUNNING_EXIT}; fi`,
    `${KIT_TOOLS}; do ${VM_NODE} "$k/install.mjs" --tool "$t" --vm || exit 1; done`,
    `${KIT_TOOLS}; do ${kitDryRun} | grep -qx 'Nothing to do.' || { echo "the kit still plans changes for $t"; exit 1; }; done`,
    // AGC-D11: the guard the hooks run, by the factory's Node, denies unattended (a crash would let commands through).
    `[ "$(${GUARD_CHECK_COMMAND})" = deny ] || { echo "env-guard doesn't deny unattended in this VM"; exit 1; }`,
  ].join("\n");

/** AGC-R8: rsync arguments that stage the host's agent kit in the VM, its parent folder made first. */
// Never through a link: --delete would empty whatever it points to. --checksum: by content, as the probe's hash.
export const copyAgentKitArgs = (action) => [`--rsync-path=mkdir -p ${dirname(action.to)} && test ! -L ${dirname(action.to)} && test ! -L ${action.to} && rsync`, "--checksum", ...copyKitArgs(action)];

/** VM-R18: rsync arguments that stage the director's files in the VM: as the agent kit's (copyAgentKitArgs). */
export const copyDirectorFilesArgs = copyAgentKitArgs;

/**
 * VM-R18: the director's files brought to the factory's (IMG-R14 installs them only at the image's build): copied to a
 * staging folder, then installed at the image's paths, root-owned with the image's modes. Nothing while they are the
 * factory's already (a second run plans nothing). The install step refuses while the director runs.
 */
const planDirectorFiles = (facts) => {
  const { probe } = facts;
  const project = facts.projectName;
  const dirty = facts.directorFilesDirty ? ["skills/director has uncommitted changes (or git couldn't tell): VMs get its last commit only (VM-R18)"] : [];
  if (probe.directorFiles === facts.directorFilesHash) return { actions: [], notes: dirty };
  return {
    actions: [
      vmAction("copyDirectorFiles", facts, { from: facts.directorFilesDir, to: VM_DIRECTOR_FILES_DIR }),
      vmAction("installDirectorFiles", facts, { project, dir: VM_DIRECTOR_FILES_DIR, commit: facts.directorFilesCommit, script: installDirectorFilesScript(project, facts.directorFilesCommit, facts.directorFilesHash) }),
    ],
    notes: [
      ...dirty,
      ...(probe.directorSession
        ? [`the director runs in ${vmName(project)}: the director files step will list what would change and change no director file; stop it (nbs director stop ${project}), then run provision-vm again (VM-R18)`]
        : []),
    ],
  };
};

const stampContent = (commit) => `# Written by nobody-and-sons ops/provision-vm.mjs (VM-R18): the factory commit whose director files are installed here.\ncommit=${commit}\n`;

/** VM-R18: the temporary name each file is installed under before all are renamed into place. */
const NEW_SUFFIX = ".nbs-new";
/** VM-R18: the agent-owned folder above the director's root-owned skill folder (the image's: the agent adds its own skills). */
const AGENT_SKILLS_FOLDER = dirname(dirname(VM_LAYER.find((file) => file.source === "skills/director/SKILL.md").target));
/** VM-D26: the image's linger for agent (base-image-content.mjs), so its user units run with no login (DIR-D15). */
const LINGER_FILE = `/var/lib/systemd/linger/${AGENT}`;

// The script is one argument of ssh, refused from 128 KiB (E2BIG): these lists of files, and what a failed line does, are
// written once, as shell functions, never on each file's line, so the script grows in proportion to the number of files.
const installFunctions = (layer) => [
  `would_differ() { cmp -s "$d"/"$1" "$2" || echo "  $2"; }`,
  `would_change() { ${layer.map((file) => `would_differ ${file.source} ${file.target};`).join(" ")} }`,
  `remove_new() { sudo -n rm -f ${layer.map((file) => `${file.target}${NEW_SUFFIX}`).join(" ")}; }`,
  `give_up() { remove_new; exit 1; }`,
];
const runningRefusal = (project, what) =>
  `if ${directorRunning(project)}; then echo "the director runs in ${vmName(project)}: no director file changed; ${what}"; would_change; remove_new; exit ${DIRECTOR_RUNNING_EXIT}; fi`;

/**
 * VM-R18: the install, as agent with sudo -n:
 * - refused while the director runs (the files that would change listed, nothing changed, exit 3);
 * - VM-D26: the factory's Node required (the loop service's ExecStart), and agent made to linger as the image does,
 *   first, so an older VM moving from the tmux director to the loop service keeps it running after SSH closes;
 * - every file installed whole under a temporary name first, root-owned, then all renamed into place, so a failed
 *   install never leaves old and new files mixed; the director checked again just before the renames;
 * - the user manager told the unit template may have changed; the commit recorded; the files checked against the
 *   host's hash.
 * `layer`: the files, as VM_LAYER lists them (a test gives its own).
 */
export const installDirectorFilesScript = (project, commit, hash, layer = VM_LAYER) =>
  [
    `d=${shellQuote(VM_DIRECTOR_FILES_DIR)}`,
    ...installFunctions(layer),
    runningRefusal(project, "these would change:"),
    `[ -x ${VM_NODE} ] || { echo "no factory Node at ${VM_NODE} (AGC-D11): re-create this VM from a current base image"; exit 1; }`,
    // VM-D26: before any file, so a later failure never leaves the unit without linger (a rerun would see no change).
    `sudo -n install -d -m 755 ${dirname(LINGER_FILE)} && sudo -n touch ${LINGER_FILE} || exit 1`,
    `mkdir -p ${AGENT_SKILLS_FOLDER} || exit 1`,
    ...layer.map((file) => `sudo -n install -D -m ${file.mode} -o root -g root "$d"/${file.source} ${file.target}${NEW_SUFFIX} || give_up`),
    runningRefusal(project, "it started during the install; these would have changed:"),
    ...layer.map((file) => `sudo -n mv -f ${file.target}${NEW_SUFFIX} ${file.target} || give_up`),
    `${USER_BUS}; systemctl --user daemon-reload 2>/dev/null || echo "systemctl --user daemon-reload failed: the loop's unit is read again at the agent's next login"`,
    `sudo -n mkdir -p ${dirname(DIRECTOR_FILES_STAMP)} || exit 1`,
    writeRootFile(DIRECTOR_FILES_STAMP, stampContent(commit), "644"),
    `[ "$(${directorFilesHashCommand(layer)})" = ${hash} ] || { echo "the director's files in the VM are not the factory's after the install" >&2; exit 1; }`,
  ].join("\n");

/** VM-R14: the director's folder made a git repo when it has none, as agent; the director commits it from then on. */
const planDirectorRepo = (facts) => {
  if (facts.probe.directorRepo) return { actions: [], notes: [] };
  return { actions: [vmAction("initDirectorRepo", facts, { path: directorFolder(facts.projectName), script: initDirectorRepoScript(facts.projectName) })], notes: [] };
};

/** VM-R12: the director's default goals.md when there is none, written as agent; the user's is never touched. */
const planDefaultGoals = (facts) => {
  const project = facts.projectName;
  if (facts.probe.directorGoals) return { actions: [], notes: [] };
  return {
    actions: [vmAction("writeDefaultGoals", facts, { path: goalsPath(project), script: writeDefaultGoalsScript(project) })],
    notes: [`write the director's goals in ${vmName(project)}:~/director/${project}/goals.md (the default written here has none: the director has nothing to do until then)`],
  };
};

// VM-R11: base64 through the shell (no quoting), installed root 644 in one step.
const writeManagedSettingsScript = (content) =>
  `t=$(mktemp) && printf %s ${Buffer.from(content).toString("base64")} | base64 -d > "$t" && sudo -n install -d -m 755 /etc/claude-code && sudo -n install -m 644 -o root -g root "$t" ${MANAGED_SETTINGS_PATH}; s=$?; rm -f "$t"; [ "$s" -eq 0 ] || exit 1`;

/**
 * VM-R7: the steps that clone the project and install its runtimes, or the problem that prevents them. VM-R19: the
 * project kit is never copied into the checkout.
 * @returns {{problem: string|null, actions: object[], notes: string[]}}
 */
const planCheckout = (config, project, facts) => {
  const { probe } = facts;
  const name = vmName(project.name);
  const dir = vmRepoDir(project.name);
  const url = originUrl(config, project.name);
  const problem = (text) => ({ problem: text, actions: [], notes: [] });
  // WS-R10, WS-D5: the one origin changed: exactly this project's old-layout URL, once the host has moved; LAY-R8: the
  // old root is the move's record's (facts.movedFrom), or paths.root's for a host moved under one root.
  // Review of LAY-S5a (m3): facts.movedFrom is "unreadable" when the record can't be read: named in the stop.
  const recordedRoot = facts.movedFrom && facts.movedFrom !== "unreadable" ? facts.movedFrom : null;
  const oldRoots = [config.root, ...(recordedRoot ? [recordedRoot] : [])];
  const movedOrigin = usesWorkspaces(config) && probe.repo && oldRoots.some((root) => probe.origin === cloneUrl(root, project.name));
  if (probe.repo && probe.origin !== url && !movedOrigin) {
    const unreadable = facts.movedFrom === "unreadable" ? "; the move's record moved-from.json can't be read (it names the old root whose origin is set to the mailbox): fix it, then run again" : "";
    return problem(`${dir} already exists in ${name} with origin ${probe.origin || "(none)"}, not ${url}: move it away by hand (it may hold work)${unreadable}`);
  }
  const needClone = !probe.repo;
  const hostKey = facts.hostKey ? hostKeyOf(facts.hostKey) : null;
  if (needClone && !hostKey) {
    return problem(`no usable SSH key of the host at ${HOST_KEY_FILE}: the host's SSH server for the VMs comes with VM-S3b; the VM can't clone before it`);
  }
  if (needClone && probe.hostKey && probe.hostKey !== hostKey) {
    return problem(`${name} holds another key for the host ${facts.hostAddress} (${probe.hostKey}), not ${hostKey} from ${HOST_KEY_FILE}: remove its line from ~/.ssh/known_hosts in the VM by hand, then run again (VM-D12)`);
  }
  const hostLine = needClone ? `${facts.hostAddress} ${hostKey}` : null;
  const quotedDir = shellQuote(dir);

  const actions = [
    ...(movedOrigin ? [vmAction("setOrigin", facts, { dir, url, from: probe.origin, script: `cd ${quotedDir} && git remote set-url origin ${shellQuote(url)}` })] : []),
    ...(needClone && !probe.hostKey
      ? [vmAction("trustHost", facts, { line: hostLine, script: `mkdir -p ${AGENT_HOME}/.ssh && printf '%s\\n' ${shellQuote(hostLine)} >> ${AGENT_HOME}/.ssh/known_hosts` })]
      : []),
    ...(needClone ? [vmAction("cloneRepo", facts, { url, dir, script: `git clone ${shellQuote(url)} ${quotedDir}` })] : []),
    ...(probe.repo && probe.miseConfig && probe.miseMissing ? [vmAction("installRuntimes", facts, { dir, script: `cd ${quotedDir} && mise trust && mise install` })] : []),
  ];
  return {
    problem: null,
    actions,
    notes: [
      ...(needClone
        ? [
            `the clone goes through the git gate: ${name}'s push key must be authorized on the host first (authorize-vm, VM-R4)`,
            "mise: the project's runtimes can only be seen once it is cloned: run again after this run to install them (VM-D14)",
          ]
        : []),
    ],
  };
};

// HRLY-R9: the marked lines are replaced whole, in a copy of the file renamed over it: the user's own key and every
// other line stay as they are, and an interrupted run never leaves half a file (the user's access depends on it).
const authorizeLogKeysScript = (project, lines) =>
  [
    'f="$HOME/.ssh/authorized_keys"',
    // A link (a dotfile manager's) would be replaced by a plain file: the user decides, not this script.
    '[ -L "$f" ] && { echo "$f is a link: authorize the log key by hand, or make it a plain file" >&2; exit 1; }',
    '[ -f "$f" ] || { echo "no $f" >&2; exit 1; }',
    't=$(mktemp "$HOME/.ssh/.authorized_keys.XXXXXX") || exit 1',
    `grep -v -E ${shellQuote(markedLinePattern(project))} "$f" > "$t"; s=$?`,
    'if [ "$s" -gt 1 ]; then rm -f "$t"; exit 1; fi',
    ...(lines.length ? [`printf '%s\\n' ${lines.map(shellQuote).join(" ")} >> "$t" || { rm -f "$t"; exit 1; }`] : []),
    'chmod 600 "$t" && mv -f "$t" "$f" || { rm -f "$t"; exit 1; }',
  ].join("\n");

const installLogServeScript = (project) =>
  [`sudo -n mkdir -p ${dirname(LOG_SERVE_PATH)} || exit 1`, writeRootFile(LOG_SERVE_CONFIG_PATH, logServeConfig(project), "644"), writeRootFile(LOG_SERVE_PATH, logServeScript(project), "755")].join("\n");

/**
 * HRLY-R9: the wrapper and the published key(s) in the VM, each step skipped when the probe shows it done. With no
 * published key yet, only marked lines left from a removed key are taken out. A published key that can't be read
 * stops: taking it as absent would revoke a working key (HRLY-D6).
 */
const planLogCopy = (facts) => {
  const project = facts.projectName;
  if (facts.publishedLogKeys.error) return { ...emptyPlan(), stops: [`a published log key of ${project} can't be read: ${facts.publishedLogKeys.error}`] };
  const lines = logKeyAuthorizedLines(facts.publishedLogKeys, project, facts.hostAddress);
  if (!lines) return { ...emptyPlan(), stops: [`a published log key of ${project} (${logKeyPaths(project).published}, or its .next) is not one ed25519 key: run sudo node ops/vm-log-key.mjs ${project}`] };
  const { probe } = facts;
  const authorize = probe.logKeys === authorizedLinesHash(lines) ? [] : [vmAction("authorizeLogKeys", facts, { lines, comment: keyComment(project), script: authorizeLogKeysScript(project, lines) })];
  // Nothing published: only marked lines left from a removed key are taken out; the wrapper waits for a key.
  if (!lines.length) return { ...emptyPlan(), actions: authorize, notes: [`no log key published for ${project} yet (HRLY-R8): run sudo node ops/vm-log-key.mjs ${project}, then provision-vm again`] };
  return {
    ...emptyPlan(),
    actions: [
      ...(probe.logServe === sha256(logServeScript(project) + logServeConfig(project)) ? [] : [vmAction("installLogServe", facts, { path: LOG_SERVE_PATH, configPath: LOG_SERVE_CONFIG_PATH, script: installLogServeScript(project) })]),
      ...authorize,
    ],
  };
};

/**
 * DEV-R4: a shell command that prints yes when agent's systemd user manager, as its services see it, has group libvirt
 * (or when no manager runs: nothing stale; a failed one counts as no, so the step runs and reports it). The probe starts a short transient service. A transient service runs `id -nG`: a login's groups are its own, and an
 * agent that lingers keeps the manager, and so every service, on the groups it started with.
 */
const managerSeesLibvirtCommand = () =>
  `{ ${USER_BUS}; if systemctl is-failed --quiet user@$(id -u).service 2>/dev/null; then echo no; elif ! systemctl --user is-active --quiet default.target 2>/dev/null; then echo yes; else ${serviceSeesLibvirt(PROBE_SERVICE_SECONDS)}; fi; }`;
/** The transient service's own groups, asked of the manager (an `if` body that prints yes or no). */
const PROBE_SERVICE_SECONDS = 10;
const serviceSeesLibvirt = (seconds = 30) =>
  `if timeout ${seconds} systemd-run --user --pipe --wait --quiet id -nG 2>/dev/null | tr " " "\\n" | grep -qx libvirt; then echo yes; else echo no; fi`;

/**
 * DEV-R4: agent's systemd user manager restarted, so its services have the groups agent has now. Refused (exit
 * DIRECTOR_RUNNING_EXIT, nothing changed) while the director runs: the restart would end its loop. The result is
 * read from a service again, not from the login.
 */
const restartManagerScript = (project) =>
  [
    `if ${directorRunning(project)}; then echo "the director runs in ${vmName(project)}: ${AGENT}'s user manager not restarted"; exit ${DIRECTOR_RUNNING_EXIT}; fi`,
    // A restart starts every enabled user unit again (default.target): a director stopped by hand or failed but still enabled would start.
    `${USER_BUS}; if [ "$(systemctl --user is-enabled ${directorUnit(project)} 2>/dev/null)" = enabled ]; then echo "the director's unit is enabled in ${vmName(project)}: the restart would start it; ${AGENT}'s user manager not restarted (nbs director stop ${project} disables it)"; exit ${DIRECTOR_RUNNING_EXIT}; fi`,
    `${USER_BUS}`,
    `sudo -n systemctl restart user@$(id -u ${AGENT}).service || exit 1`,
    `for i in $(seq 20); do systemctl --user is-active --quiet default.target 2>/dev/null && break; sleep 1; done`,
    // Strict: a manager that didn't come back is a failure here, never "nothing stale".
    `systemctl --user is-active --quiet default.target || { echo "${AGENT}'s user manager didn't come back after the restart"; exit 1; }`,
    `[ "$({ ${serviceSeesLibvirt()}; })" = yes ] || { echo "${AGENT}'s services still lack group libvirt after the restart"; exit 1; }`,
  ].join("\n");

/** A script line that writes `content` to a root-owned file through a temporary file (nothing on the command line but its name). */
const writeRootFile = (path, content, mode) =>
  `t=$(mktemp) && printf '%s' ${shellQuote(content)} > "$t" && sudo -n install -m ${mode} -o root -g root "$t" ${path}; s=$?; rm -f "$t"; [ "$s" -eq 0 ] || exit 1`;

// libvirt's packages define a stock `default` network on 192.168.122.0/24, the VM's own subnet, started at boot.
// Until the network step replaces it, it must not start at boot: before DHCP, it would take the host's address
// in the VM and cut its route to the host, so SSH (DEV-F3). Running, libvirt already refuses it (route collision).
const testHostPackagesScript = (packages) =>
  [
    `sudo -n env DEBIAN_FRONTEND=noninteractive apt-get update ${APT_OPTIONS} || exit 1`,
    `sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y ${APT_OPTIONS} ${packages.map(shellQuote).join(" ")} || exit 1`,
    `if ! ${INNER_VIRSH} net-dumpxml default 2>/dev/null | grep -q "address='${INNER_NETWORK.address}'"; then ${INNER_VIRSH} net-autostart --disable default >/dev/null 2>&1; fi`,
  ].join("\n");

// Redefining the network stops it first: a nested VM on it loses its network until it is restarted. The old
// definition is removed: libvirt refuses to define a name it already holds under another UUID (DEV-F1).
const testHostNetworkScript = () =>
  [
    "x=$(mktemp) || exit 1",
    `printf '%s' ${shellQuote(innerNetworkXml())} > "$x" || exit 1`,
    `${INNER_VIRSH} net-destroy default >/dev/null 2>&1`,
    `${INNER_VIRSH} net-undefine default >/dev/null 2>&1`,
    `${INNER_VIRSH} net-define "$x" && ${INNER_VIRSH} net-autostart default && ${INNER_VIRSH} net-start default; s=$?`,
    `rm -f "$x"`,
    `exit "$s"`,
  ].join("\n");

// VM-D17's order: the whole config is checked by sshd -t before anything restarts; a refused file is taken back,
// so a mistake never locks agent out. Ubuntu 24.04 starts sshd from ssh.socket: daemon-reload makes the socket
// follow ListenAddress (and ReusePort), and a running ssh.service keeps its old settings until stopped (open sessions
// stay). If the socket can't restart, sshd is started on its own again so something listens (DEV-F4): ssh.service
// requires ssh.socket, so only ignoring that dependency lets it start and bind its addresses itself.
const testHostSshdScript = () => {
  const file = SSH_DROPIN_FILE;
  return [
    `sudo -n rm -f ${file}.old`,
    writeRootFile(`${file}.new`, sshDropinContent(), "644"),
    `if [ -f ${file} ]; then sudo -n cp -p ${file} ${file}.old || exit 1; fi`,
    `sudo -n mv ${file}.new ${file} || exit 1`,
    "sudo -n mkdir -p /run/sshd",
    `if ! sudo -n sshd -t; then if [ -f ${file}.old ]; then sudo -n mv ${file}.old ${file}; else sudo -n rm -f ${file}; fi; echo "sshd refused the new settings: put back as they were" >&2; exit 1; fi`,
    `sudo -n rm -f ${file}.old`,
    `sudo -n mkdir -p ${SSH_SOCKET_DROPIN_DIR} || exit 1`,
    writeRootFile(SSH_SOCKET_DROPIN_FILE, sshSocketDropinContent(), "644"),
    "sudo -n systemctl daemon-reload || exit 1",
    // Enabled, not active: a socket left failed by an earlier run still takes this branch.
    "if systemctl is-enabled --quiet ssh.socket; then",
    "  sudo -n systemctl stop ssh.service",
    `  if ! sudo -n systemctl restart ssh.socket; then sudo -n systemctl start --job-mode=ignore-dependencies ssh.service; echo "ssh.socket didn't restart: sshd was started on its own instead. Don't reboot this VM before this step passes: at boot, nothing would listen for SSH" >&2; exit 1; fi`,
    "else",
    "  sudo -n systemctl restart ssh.service",
    "fi",
  ].join("\n");
};

const MARKER_CONTENT = "This VM is a test host of nobody-and-sons (DEV-R6): the *.testhost.mjs tests may change its system.\nWritten by ops/provision-vm.mjs.\n";

const testHostMarkerScript = () => [`sudo -n mkdir -p ${TEST_HOST_MARKER_DIR} || exit 1`, writeRootFile(TEST_HOST_MARKER, MARKER_CONTENT, "644")].join("\n");

/**
 * DEV-R4: the steps that make a testHost VM a test host, each skipped when already done (VM-R7).
 * Stops when the VM's own network overlaps the inner one: libvirt couldn't start it, and the VM would lose its route.
 */
const planTestHost = (facts) => {
  const name = vmName(facts.projectName);
  const state = facts.probe.testHost;
  if (!state) return { ...emptyPlan(), stops: [`${name}'s answer lacks its test-host state (DEV-R4)`] };
  if (!state.ownAddress) return { ...emptyPlan(), stops: [`${name} has no IPv4 default route, so its own subnet is unknown: the inner network can't be checked against it (DEV-R4)`] };
  const inner = ipv4Network(INNER_NETWORK.subnet);
  const own = ipv4Network(state.ownAddress);
  if (networksOverlap(inner, own)) {
    return { ...emptyPlan(), stops: [`${name}'s own address ${state.ownAddress} overlaps the inner network ${INNER_NETWORK.subnet}: change the host's libvirt network, or INNER_NETWORK (DEV-R4)`] };
  }
  const missing = TEST_HOST_PACKAGES.filter((pkg) => state.missingPackages.includes(pkg));
  const managerStale = !(state.libvirtGroup && state.managerGroup);
  return {
    ...emptyPlan(),
    actions: [
      ...(missing.length ? [vmAction("testHostPackages", facts, { packages: missing, script: testHostPackagesScript(missing) })] : []),
      ...(state.libvirtGroup ? [] : [vmAction("testHostGroup", facts, { user: AGENT, group: "libvirt", script: `sudo -n usermod -aG libvirt ${AGENT}` })]),
      ...(!managerStale ? [] : [vmAction("testHostManager", facts, { user: AGENT, group: "libvirt", project: facts.projectName, script: restartManagerScript(facts.projectName) })]),
      ...(state.innerNetwork === INNER_NETWORK.address ? [] : [vmAction("testHostNetwork", facts, { subnet: INNER_NETWORK.subnet, script: testHostNetworkScript() })]),
      ...(state.sshDropin === sha256(sshDropinContent()) ? [] : [vmAction("testHostSshd", facts, { path: SSH_DROPIN_FILE, socketPath: SSH_SOCKET_DROPIN_FILE, script: testHostSshdScript() })]),
      ...(state.marker ? [] : [vmAction("testHostMarker", facts, { path: TEST_HOST_MARKER, script: testHostMarkerScript() })]),
    ],
    notes: [
      ...(state.libvirtGroup ? [] : [`${AGENT} is in group libvirt from its next login: SSH sessions opened before keep their old groups`]),
      ...(managerStale && facts.probe.directorSession ? [`the director runs in ${name}: ${AGENT}'s systemd user manager can't be restarted to give it group libvirt; stop it (nbs director stop ${facts.projectName}), then run provision-vm again (DEV-R4)`] : []),
    ],
  };
};

/** rsync arguments that copy a folder of the host into the VM (the VM's copy is replaced, nothing on the host changes). */
export const copyKitArgs = ({ from, to, address, knownHostsFile }) => [
  "--recursive",
  "--times",
  "--delete",
  "--timeout=120",
  "--rsh",
  ["ssh", ...vmSshOptions(knownHostsFile)].join(" "),
  `${from}/`,
  `${AGENT}@${address}:${to}/`,
];
