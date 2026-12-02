// Pure core of ops/pull-vm-logs.mjs (VM-R10): from the config, the observed host and a UTC stamp,
// the plan that copies a project VM's logs and director files into the host archive. The VM is never
// changed, and nothing in the archive is deleted or overwritten (VM-D9).
import { projectPaths } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { vmName } from "./vm-content.mjs";

export const REQUIRED_TOOLS = ["virsh", "rsync", "ssh", "ssh-keygen", "ssh-add"];

/** A file larger than this is skipped (a VM must not be able to fill the host's disk with one file). */
const MAX_FILE_SIZE = "200M";

/**
 * What is copied, from the VM's `agent` home (relative paths) into the project's archive folder (VM-D9).
 * @param {string} project
 */
export const pullSources = (project) => [
  { from: ".agent-workflow/logs/", to: "vm-logs/agent-workflow" },
  { from: ".claude/projects/", to: "vm-logs/claude" },
  { from: `director/${project}/`, to: "state" },
];

/**
 * The rsync command for one source. Copies only: no --delete; a file that changed on the VM is copied
 * again and the archive's previous copy is kept as `<name>.~<stamp>~`. Symbolic links are skipped.
 * @param {{address: string, knownHostsFile: string, source: {from: string, to: string}, dest: string, stamp: string}} inputs
 */
export const rsyncArgs = ({ address, knownHostsFile, source, dest, stamp }) => [
  "--recursive",
  "--times",
  "--no-links",
  "--chmod=D750,F640",
  `--max-size=${MAX_FILE_SIZE}`,
  "--backup",
  `--suffix=.~${stamp}~`,
  "--ignore-missing-args",
  "--itemize-changes",
  "--rsh",
  `ssh -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${knownHostsFile} -o ForwardAgent=no -o ClearAllForwardings=yes`,
  `agent@${address}:${source.from}`,
  `${dest}/${source.to}/`,
];

const planChecks = (config, project, facts) => {
  const missingTools = REQUIRED_TOOLS.filter((tool) => !facts.commands[tool]);
  const name = vmName(facts.projectName);
  return [
    ...(project ? [] : [`unknown project ${facts.projectName}: declare it in the host file (projects.<name>.github)`]),
    ...(missingTools.length ? [`missing tools: ${missingTools.join(", ")} (Debian: rsync, openssh-client, libvirt-clients)`] : []),
    ...(project && !facts.domainRunning ? [`${name} is not running (virsh start ${name}): nothing to copy from`] : []),
    ...(project && facts.domainRunning && !facts.address ? [`${name} has no IPv4 address yet (virsh domifaddr ${name} --source lease)`] : []),
    ...(project && !facts.knownHostsExists ? [`no recorded host key for ${name} at ${facts.knownHostsFile}: it is written by create-vm`] : []),
    ...(facts.userKeyUsable === false ? ["your SSH key can't be used without a terminal: load it with ssh-add (VM-D5)"] : []),
    // The default folder comes from add-project; a folder given with --dest is created when missing.
    ...(facts.dest.exists || facts.dest.explicit ? [] : [`${facts.dest.path} does not exist: run install-host and add-project first, or give another folder with --dest`]),
    ...(facts.dest.exists && !facts.dest.writable ? [`${facts.dest.path} is not writable by you`] : []),
  ];
};

/**
 * The plan that copies one project VM's logs and director files into the archive (pure).
 * @param {object} config parsed config (ops/lib/config.mjs)
 * @param {object} facts projectName, commands, domainRunning, address, knownHostsFile, knownHostsExists,
 *   userKeyUsable (false, true or null when it can't be told), dest ({path, exists, writable, explicit}),
 *   existingDirs (the dest sub-folders that already exist)
 * @param {string} stamp UTC stamp (stampOf)
 */
export const planPullLogs = (config, facts, stamp) => {
  const project = config.projects.find((candidate) => candidate.name === facts.projectName);
  const stops = planChecks(config, project, facts);
  if (stops.length) return { ...emptyPlan(), stops };
  const sources = pullSources(project.name);
  const missingDirs = sources.map((source) => `${facts.dest.path}/${source.to}`).filter((dir) => !facts.existingDirs.includes(dir));
  return {
    ...emptyPlan(),
    actions: [
      ...missingDirs.map((path) => ({ type: "makeDir", path })),
      ...sources.map((source) => ({
        type: "pullFromVm",
        name: vmName(project.name),
        args: rsyncArgs({ address: facts.address, knownHostsFile: facts.knownHostsFile, source, dest: facts.dest.path, stamp }),
      })),
    ],
    notes: [
      `copies only: nothing is deleted, on the VM or in ${facts.dest.path}; a file changed on the VM keeps its previous copy as <name>.~${stamp}~`,
      ...(facts.dest.explicit ? [] : [`archive folder: ${facts.dest.path} (from the config root)`]),
    ],
  };
};

/** Default archive folder of a project (design.md, "Archive and backup"). */
export const defaultDest = (root, project) => projectPaths(root, project).archive;
