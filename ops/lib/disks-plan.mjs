// PRN-R8: what the hourly pass records of the factory's disks: pure functions (the reads are in hourly-pass.mjs).
import { archiveRoot, usesWorkspaces, workspacePaths } from "./layout.mjs";

const BYTES = /^\s*(Capacity|Allocation|Available):\s+(\d+)\s*$/;

/**
 * PRN-R8: the pool's filesystem from `virsh -r pool-info --bytes`: total, used and free bytes; null when a count is
 * missing or not a plain number of bytes (an inactive pool, units): never a guess.
 */
export const parsePoolInfo = (text) => {
  const counts = Object.fromEntries(
    String(text)
      .split("\n")
      .map((line) => line.match(BYTES))
      .filter(Boolean)
      .map(([, key, value]) => [key, Number(value)]),
  );
  if (![counts.Capacity, counts.Allocation, counts.Available].every(Number.isSafeInteger)) return null;
  return { totalBytes: counts.Capacity, usedBytes: counts.Allocation, freeBytes: counts.Available };
};

/**
 * PRN-D14: a filesystem's use from statfs: free is what a writer other than root gets (bavail), used is what is taken
 * (blocks - bfree), as libvirt counts a directory pool.
 */
export const fsUse = ({ blocks, bfree, bavail, bsize }) => ({ totalBytes: blocks * bsize, usedBytes: (blocks - bfree) * bsize, freeBytes: bavail * bsize });

/** PRN-R8: virsh's arguments for the pool's use: read-only (factory isn't in group libvirt, HRLY), in bytes. */
export const poolInfoArgs = (uri, pool) => ["--readonly", "--connect", uri, "pool-info", "--bytes", pool];

/**
 * PRN-R8: the folders whose filesystem is recorded, one entry each (as PRN-D12 does for prune). Today's layout: the
 * root and the archive. With the split layout, what the pass can see (WS-R5): the factory's state folder and each
 * project's logs (its archive); the pool's folder is hidden from the service, so the pool comes from libvirt. A project
 * the pass refused (WS-R5) carries its refusal: it is never read through.
 */
export const diskFolders = (config, factory, refused = new Map()) => {
  if (!usesWorkspaces(config)) {
    return [
      { what: "root", path: config.root },
      { what: "archive", path: archiveRoot(config.root) },
    ];
  }
  return [{ what: "state", path: factory.state }, ...(config.projects ?? []).map((project) => logsFolder(config, project.name, refused.get(project.name)))];
};

const logsFolder = (config, name, refusal) => {
  const folder = { what: `logs of ${name}`, path: workspacePaths(config, name).logs };
  return refusal === undefined ? folder : { ...folder, error: `not read: ${refusal}` };
};

const useOrError = (entry) => (entry.error === undefined ? entry.use : { error: entry.error });

/**
 * PRN-R8: the record written as disks.json: when, then each folder's use (or why it can't be read), then the pool's
 * (none when no pool is named).
 */
export const disksRecord = ({ at, folders, pool }) => ({
  at: at.toISOString(),
  disks: [
    ...folders.map((folder) => ({ what: folder.what, path: folder.path, ...useOrError(folder) })),
    ...(pool ? [{ what: `pool ${pool.name}`, pool: pool.name, ...useOrError(pool) }] : []),
  ],
});
