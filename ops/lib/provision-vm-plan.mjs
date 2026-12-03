// Pure core of ops/provision-vm.mjs (VM-R7, VM-R9): from the config and the observed host and VM, the plan
// that checks out the project in its VM, installs its runtimes and the project kit, and proves Claude works.
// The shell reads the VM's state with one read-only SSH call (probeScript), then runs each action over SSH.
import { AGENT } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { HOST_ALIAS, vmName, vmSshOptions } from "./vm-content.mjs";

export const REQUIRED_TOOLS = ["virsh", "ssh", "ssh-keygen", "ssh-add", "rsync"];

/** The host's SSH server key, pinned in the VM before its first clone (VM-D12: never trusted on first use). */
export const HOST_KEY_FILE = "/etc/ssh/ssh_host_ed25519_key.pub";

/** How long the read-only probe may take. */
export const PROBE_TIMEOUT_MS = 60 * 1000;

const AGENT_HOME = `/home/${AGENT}`;

/** Where the project kit is copied in the VM before its installer runs (the base image creates ~/.local/share/nbs). */
const VM_KIT_DIR = `${AGENT_HOME}/.local/share/nbs/project-kit`;

/** Files that make mise install runtimes for a project. */
const MISE_FILES = ["mise.toml", ".mise.toml", ".tool-versions", "mise/config.toml", ".mise/config.toml", ".config/mise.toml", ".config/mise/config.toml"];

/** Time limit of each step: the VM is untrusted, a stuck command must not block the run forever. */
const TIMEOUT_MINUTES = { trustHost: 1, cloneRepo: 15, installRuntimes: 30, copyKit: 5, installKit: 5, checkClaude: 3 };

/** DEV-R4: what a test-host VM needs to run the factory's scripts (x86 hosts: qemu-system-x86). */
export const TEST_HOST_PACKAGES = ["libvirt-daemon-system", "qemu-system-x86", "qemu-utils", "virtinst", "xorriso", "nftables", "openssh-server"];

/** DEV-R4, DEV-D2: libvirt's `default` network inside a test-host VM, off the host's 192.168.122.0/24. */
export const INNER_NETWORK = { subnet: "192.168.123.0/24", address: "192.168.123.1" };

/** DEV-R4: keeps agent's SSH when the host copy restricts sshd (VM-D17 writes 10-nbs.conf). */
export const SSH_DROPIN_FILE = "/etc/ssh/sshd_config.d/05-nbs-dev.conf";

/** DEV-R4, DEV-R6: only a test-host VM has it; destructive tests refuse to run without it. */
export const TEST_HOST_MARKER = "/etc/nbs/test-host";

/** The libvirt XML of the inner network (DEV-R4). */
export const innerNetworkXml = () => "";

/** The SSH drop-in's content (DEV-R4). */
export const sshDropinContent = () => "";

/** The project's checkout in its VM: where nbs-director looks for it (`$HOME/<project>`). */
export const vmRepoDir = (project) => `${AGENT_HOME}/${project}`;

/** The project's bare repo on the host, through the SSH alias create-vm writes in the VM (HOST_ALIAS, push key, factory). */
export const cloneUrl = (root, project) => `${HOST_ALIAS}:${root}/${project}.git`;

/** A string as one word for a POSIX shell. */
export const shellQuote = (text) => `'${text.replace(/'/g, `'\\''`)}'`;

/** VM-R7: commands run in an interactive login shell: the dotfiles put claude, mise and node on the PATH only there. */
export const loginShell = (script) => `bash -lic ${shellQuote(script)}`;

/** The host's key as recorded in known_hosts ("ssh-ed25519 <base64>"), or null when the file isn't an ed25519 key. */
const hostKeyOf = (keyFileText) => keyFileText.trim().match(/^(ssh-ed25519 [A-Za-z0-9+/=]+)(\s|$)/)?.[1] ?? null;

/**
 * The known_hosts line pinning the host's SSH key at its bridge address, or null when the key file isn't an ed25519 key.
 * @param {string} hostAddress
 * @param {string} keyFileText content of HOST_KEY_FILE
 */
export const hostKnownHostsLine = (hostAddress, keyFileText) => {
  const key = hostKeyOf(keyFileText);
  return key ? `${hostAddress} ${key}` : null;
};

/**
 * The read-only script that reports the VM's state, one `key=value` line each (parseProbe).
 * `host=` is the key the VM holds for the host's address (empty when none), so the plan can compare it (VM-D12).
 * @param {{project: string, hostAddress: string}} inputs
 */
export const probeScript = ({ project, hostAddress }) =>
  [
    `r=${shellQuote(vmRepoDir(project))}`,
    `yn() { if "$@" >/dev/null 2>&1; then echo yes; else echo no; fi; }`,
    `echo "repo=$(yn test -d "$r/.git")"`,
    `echo "origin=$(cd "$r" 2>/dev/null && git remote get-url origin 2>/dev/null)"`,
    `echo "host=$(ssh-keygen -F ${shellQuote(hostAddress)} -f "$HOME/.ssh/known_hosts" 2>/dev/null | awk '!/^#/ { print $2 " " $3; exit }')"`,
    `c=no; for f in ${MISE_FILES.join(" ")}; do [ -f "$r/$f" ] && c=yes; done; echo "mise-config=$c"`,
    `echo "mise-missing=$( (cd "$r" 2>/dev/null && out=$(mise ls --missing 2>/dev/null) && [ -z "$out" ]) && echo no || echo yes)"`,
    `echo "kit=$(yn test -f "$r/AGENTS.md")"`,
  ].join("\n");

const PROBE_BOOLEANS = { repo: "repo", "mise-config": "miseConfig", "mise-missing": "miseMissing", kit: "kit" };
/** VM-D16: values read from the VM are printed later: printable ASCII only, and short. */
const PRINTABLE_VALUE = /^[\x20-\x7e]{0,500}$/;

/**
 * The VM's state from the probe's output. Other lines (an interactive shell's warnings) are ignored.
 * @param {string} text
 * @returns {{ok: true, value: {repo: boolean, origin: string, hostKey: string, miseConfig: boolean, miseMissing: boolean, kit: boolean}} | {ok: false, error: string}}
 */
export const parseProbe = (text) => {
  const pairs = Object.fromEntries(
    text
      .split("\n")
      .map((line) => line.match(/^(repo|origin|host|mise-config|mise-missing|kit)=(.*)$/))
      .filter(Boolean)
      .map((match) => [match[1], match[2].trim()]),
  );
  const missing = ["origin", "host", ...Object.keys(PROBE_BOOLEANS)].filter((key) => !(key in pairs));
  if (missing.length) return { ok: false, error: `the VM's answer lacks ${missing.join(", ")}` };
  const invalid = [
    ...Object.keys(PROBE_BOOLEANS).filter((key) => !["yes", "no"].includes(pairs[key])),
    ...["origin", "host"].filter((key) => !PRINTABLE_VALUE.test(pairs[key])),
  ];
  if (invalid.length) return { ok: false, error: `the VM's answer has unexpected values for ${invalid.join(", ")}` };
  const booleans = Object.fromEntries(Object.entries(PROBE_BOOLEANS).map(([key, name]) => [name, pairs[key] === "yes"]));
  return { ok: true, value: { ...booleans, origin: pairs.origin, hostKey: pairs.host } };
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
 * @param {object} config parsed config (ops/lib/config.mjs)
 * @param {object} facts projectName, commands, domainRunning, address, knownHostsFile, knownHostsExists, poolError,
 *   userKeyUsable, hostAddress, hostKey (HOST_KEY_FILE's text, or null), probe (parseProbe's value, or null),
 *   probeError (why the VM's state couldn't be read, already printable, or null), kitDir (the project kit's folder on the host)
 */
export const planProvisionVm = (config, facts) => {
  const checks = reachChecks(config, facts);
  if (checks.length) return { ...emptyPlan(), stops: checks };
  const project = config.projects.find((candidate) => candidate.name === facts.projectName);
  const name = vmName(project.name);
  if (!facts.probe) return { ...emptyPlan(), stops: [`cannot read ${name}'s state over SSH: ${facts.probeError ?? "no answer"}`] };

  const { probe } = facts;
  const dir = vmRepoDir(project.name);
  const url = cloneUrl(config.root, project.name);
  if (probe.repo && probe.origin !== url) {
    return { ...emptyPlan(), stops: [`${dir} already exists in ${name} with origin ${probe.origin || "(none)"}, not ${url}: move it away by hand (it may hold work)`] };
  }
  const needClone = !probe.repo;
  const hostKey = facts.hostKey ? hostKeyOf(facts.hostKey) : null;
  if (needClone && !hostKey) {
    return { ...emptyPlan(), stops: [`no usable SSH key of the host at ${HOST_KEY_FILE}: the host's SSH server for the VMs comes with VM-S3b; the VM can't clone before it`] };
  }
  if (needClone && probe.hostKey && probe.hostKey !== hostKey) {
    return { ...emptyPlan(), stops: [`${name} holds another key for the host ${facts.hostAddress} (${probe.hostKey}), not ${hostKey} from ${HOST_KEY_FILE}: remove its line from ~/.ssh/known_hosts in the VM by hand, then run again (VM-D12)`] };
  }
  const hostLine = needClone ? `${facts.hostAddress} ${hostKey}` : null;
  const quotedDir = shellQuote(dir);

  const actions = [
    ...(needClone && !probe.hostKey
      ? [vmAction("trustHost", facts, { line: hostLine, script: `mkdir -p ${AGENT_HOME}/.ssh && printf '%s\\n' ${shellQuote(hostLine)} >> ${AGENT_HOME}/.ssh/known_hosts` })]
      : []),
    ...(needClone ? [vmAction("cloneRepo", facts, { url, dir, script: `git clone ${shellQuote(url)} ${quotedDir}` })] : []),
    ...(probe.repo && probe.miseConfig && probe.miseMissing ? [vmAction("installRuntimes", facts, { dir, script: `cd ${quotedDir} && mise trust && mise install` })] : []),
    ...(probe.kit
      ? []
      : [
          vmAction("copyKit", facts, { from: facts.kitDir, to: VM_KIT_DIR }),
          vmAction("installKit", facts, { dir, script: `node ${VM_KIT_DIR}/install.mjs ${quotedDir}` }),
        ]),
    vmAction("checkClaude", facts, { script: `claude -p 'Reply with the single word OK.'` }),
  ];
  return {
    ...emptyPlan(),
    actions,
    notes: [
      ...(needClone
        ? [
            `the clone goes through the git gate: ${name}'s push key must be authorized on the host first (authorize-vm, VM-R4)`,
            "mise: the project's runtimes can only be seen once it is cloned: run again after this run to install them (VM-D14)",
          ]
        : []),
      ...(probe.kit ? [] : [`the project kit's files are added to ${dir} but left uncommitted: commit them on a branch (VM-D14)`]),
    ],
  };
};

/** rsync arguments that copy the project kit into the VM (the VM's copy is replaced, nothing on the host changes). */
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
