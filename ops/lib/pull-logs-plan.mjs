// The rules of a VM's log copy (VM-D9, HRLY-D9) that the hourly pass and its checks share: what is copied and where it
// goes in the archive, the size cap, the free-space and inode floors, the history folder. Since LOGS-D6 the hourly pass
// is the only copy (ops/pull-vm-logs.mjs is retired); the file keeps its name.
import { runStamp } from "./plan.mjs";

export { runStamp };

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
