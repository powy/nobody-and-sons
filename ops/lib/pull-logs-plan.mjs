// Pure core of ops/pull-vm-logs.mjs (VM-R10): from the config, the observed host and a UTC stamp,
// the plan that copies a project VM's logs and director files into the host archive. The VM is never
// changed, and nothing in the archive is deleted or overwritten (VM-D9).
import { projectPaths, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { copiedGitConfigNote, receiverFilterArgs } from "./copy-filters.mjs";
import { emptyPlan, runStamp } from "./plan.mjs";
import { vmName, vmSshOptions } from "./vm-content.mjs";

export { runStamp };

export const REQUIRED_TOOLS = ["virsh", "rsync", "ssh", "ssh-keygen", "ssh-add"];

/** A file larger than this is skipped (a VM must not be able to fill the host's disk with one file). */
export const MAX_FILE_SIZE = "200M";

/** Below this much free space in the archive folder's filesystem, nothing is copied. */
export const MIN_FREE_BYTES = 5 * 1024 ** 3;

/**
 * HRLY-D9, VM-D9: free inodes kept on the archive's filesystem: a million, or 5 % of a smaller filesystem's. Empty
 * files a VM sends never move the bytes floor, and the archive keeps every file.
 */
export const MIN_FREE_INODES = 1_000_000;
const MIN_FREE_INODES_SHARE = 0.05;

/** The inode floor of a filesystem with `total` inodes. */
export const inodeFloor = (total) => Math.min(MIN_FREE_INODES, Math.ceil(total * MIN_FREE_INODES_SHARE));

/**
 * Below the floor (`floor`: tests only). Unknown (null), or no fixed count (btrfs makes inodes on demand and reports
 * 0 in total), is never below.
 * @param {{free: number, total: number}|null|undefined} inodes
 */
export const inodesTooFew = (inodes, floor) => Boolean(inodes) && inodes.total > 0 && inodes.free < (floor ?? inodeFloor(inodes.total));

/**
 * HRLY-D9: of several filesystems' readings ({path, free, total}, or null when unread), the one nearest its floor;
 * null when none is read or counts inodes (btrfs: 0 in total). `floor`: tests only.
 */
export const nearestInodeFloor = (readings, floor) => {
  const margin = (inodes) => inodes.free - (floor ?? inodeFloor(inodes.total));
  const counted = readings.filter((inodes) => inodes && inodes.total > 0);
  return counted.length ? counted.reduce((nearest, inodes) => (margin(inodes) < margin(nearest) ? inodes : nearest)) : null;
};

/** The words of an inode stop, naming the filesystem's folder when the reading has one (else `path`). */
export const inodesStop = (inodes, path, floor) =>
  `only ${inodes.free} inodes free for ${inodes.path ?? path}: at least ${floor ?? inodeFloor(inodes.total)} needed`;

/** Where one run keeps the archive's previous copies of the files it replaces: outside every tree the VM writes into. */
export const historyDir = (dest, stamp) => `${dest}/history/${stamp}`;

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
 * The rsync command for one source (VM-D9). Copies only: no --delete. A file that changed on the VM is copied
 * again; the archive's previous copy moves to this run's history folder, whose names the VM can't choose.
 * Symbolic links are skipped; files over the size cap are skipped and named.
 * @param {{address: string, knownHostsFile: string, source: {from: string, to: string}, dest: string, stamp: string}} inputs
 */
export const rsyncArgs = ({ address, knownHostsFile, source, dest, stamp }) => [
  "--recursive",
  "--times",
  "--no-links",
  "--chmod=D750,F640",
  `--max-size=${MAX_FILE_SIZE}`,
  "--backup",
  `--backup-dir=${historyDir(dest, stamp)}/${source.to}`,
  "--no-inc-recursive",
  "--timeout=120",
  "--ignore-missing-args",
  "--itemize-changes",
  "--info=skip1",
  // VM-Q8: git's command-bearing files never reach the host.
  ...receiverFilterArgs({ directorRepo: source.to === "state" }),
  "--rsh",
  ["ssh", ...vmSshOptions(knownHostsFile)].join(" "),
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
    ...(facts.poolError ? [`libvirt pool ${config.libvirtPool}: ${facts.poolError} (is your user in group libvirt?)`] : []),
    ...(project && !facts.poolError && /\s/.test(facts.knownHostsFile) ? [`${facts.knownHostsFile}: a path with spaces can't be passed to rsync's ssh`] : []),
    ...(project && !facts.poolError && !facts.knownHostsExists ? [`no recorded host key for ${name} at ${facts.knownHostsFile}: it is written by create-vm`] : []),
    ...(facts.userKeyUsable === false ? ["your SSH key can't be used without a terminal: load it with ssh-add (VM-D5)"] : []),
    // The default folder comes from add-project; a folder given with --dest is created when missing.
    ...(facts.dest.exists || facts.dest.explicit ? [] : [`${facts.dest.path} does not exist: run install-host and add-project first, or give another folder with --dest`]),
    ...(facts.dest.exists && !facts.dest.writable ? [`${facts.dest.path} is not writable by you`] : []),
    ...(facts.freeBytes !== null && facts.freeBytes < MIN_FREE_BYTES ? [`only ${Math.floor(facts.freeBytes / 1024 ** 2)} MiB free for ${facts.dest.path}: at least ${MIN_FREE_BYTES / 1024 ** 3} GiB needed`] : []),
    ...(inodesTooFew(facts.freeInodes) ? [inodesStop(facts.freeInodes, facts.dest.path)] : []),
    ...(facts.historyExists ? [`${facts.historyPath} already exists: wait a second and run again`] : []),
  ];
};

/**
 * The plan that copies one project VM's logs and director files into the archive (pure).
 * @param {object} config parsed config (ops/lib/config.mjs)
 * @param {object} facts projectName, commands, domainRunning, address, knownHostsFile, knownHostsExists,
 *   poolError (null when the libvirt pool was read), userKeyUsable (false, true or null when it can't be told),
 *   dest ({path, exists, writable, explicit}), freeBytes (in dest's filesystem, or null), freeInodes ({free, total}
 *   there, or null), existingDirs (the dest sub-folders that already exist), historyPath and historyExists (this
 *   run's history folder), gitConfigCopied (a state/.git/config already in dest, VM-Q8)
 * @param {string} stamp UTC stamp to the second (runStamp)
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
      `copies only: nothing is deleted, on the VM or in ${facts.dest.path}; the previous copy of a file changed on the VM moves to ${historyDir(facts.dest.path, stamp)}/`,
      ...(facts.dest.explicit ? [] : [`archive folder: ${facts.dest.path} (${usesWorkspaces(config) ? "the project's workspace" : "from the config root"})`]),
      ...(facts.gitConfigCopied ? [copiedGitConfigNote(`${facts.dest.path}/state/.git/config`)] : []),
    ],
  };
};

/** Default archive folder of a project (design.md, "Archive and backup"). */
export const defaultDest = (root, project) => projectPaths(root, project).archive;

/** WS-R3: a project's archive folder, its workspace's logs folder with workspaces.root, as before without. */
export const archiveOf = (config, project) => workspacePaths(config, project).logs;
