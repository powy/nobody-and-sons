// PRN-R8: what the hourly pass records of the factory's disks: pure functions (the reads are in hourly-pass.mjs).
import { archiveRoot, usesWorkspaces, workspacePaths } from "./layout.mjs";

type Config = { root: string; layout?: string; projects?: Array<{ name: string }> };
type Use = { totalBytes: number; usedBytes: number; freeBytes: number };
type Folder = { what: string; path: string; error?: string };
type Measured<T> = T & ({ use: Use; error?: undefined } | { error: string; use?: undefined });

const BYTES = /^\s*(Capacity|Allocation|Available):\s+(\d+)\s*$/;

/**
 * PRN-R8: the pool's filesystem from `virsh -r pool-info --bytes`: total, used and free bytes; null when a count is
 * missing or not a plain number of bytes (an inactive pool, units): never a guess.
 */
export const parsePoolInfo = (text: unknown): Use | null => {
  const counts: Record<string, number> = Object.fromEntries(
    String(text)
      .split("\n")
      .map((line) => line.match(BYTES))
      .filter((match) => match !== null)
      .map(([, key, value]) => [key, Number(value)]),
  );
  if (![counts.Capacity, counts.Allocation, counts.Available].every(Number.isSafeInteger)) return null;
  return { totalBytes: counts.Capacity, usedBytes: counts.Allocation, freeBytes: counts.Available };
};

/**
 * PRN-D14: a filesystem's use from statfs: free is what a writer other than root gets (bavail), used is what is taken
 * (blocks - bfree), as libvirt counts a directory pool.
 */
export const fsUse = ({ blocks, bfree, bavail, bsize }: { blocks: number; bfree: number; bavail: number; bsize: number }): Use => ({ totalBytes: blocks * bsize, usedBytes: (blocks - bfree) * bsize, freeBytes: bavail * bsize });

/** PRN-R8: virsh's arguments for the pool's use: read-only (factory isn't in group libvirt, HRLY), in bytes. */
export const poolInfoArgs = (uri: string, pool: string) => ["--readonly", "--connect", uri, "pool-info", "--bytes", pool];

/**
 * PRN-R8: the folders whose filesystem is recorded, one entry each (as PRN-D12 does for prune). Today's layout: the
 * root and the archive. With the split layout, what the pass can see (WS-R5): the factory's state folder and each
 * project's logs (its archive); the pool's folder is hidden from the service, so the pool comes from libvirt. A project
 * the pass refused (WS-R5) carries its refusal: it is never read through.
 */
export const diskFolders = (config: Config, factory: { state?: string; [key: string]: unknown }, refused: Map<string, string> = new Map()): Folder[] => {
  if (!usesWorkspaces(config)) {
    return [
      { what: "root", path: config.root },
      { what: "archive", path: archiveRoot(config.root) },
    ];
  }
  // The split layout's factory paths have a state folder (layout.mjs factoryPaths).
  return [{ what: "state", path: factory.state as string }, ...(config.projects ?? []).map((project) => logsFolder(config, project.name, refused.get(project.name)))];
};

const LOGS_OF = "logs of ";
/** HRLY-D12: whether a recorded entry is the logs of a project other than this one; the shared disks are no project's. */
export const isOtherProjectsLogs = (what: string, project: string): boolean => what.startsWith(LOGS_OF) && what !== `${LOGS_OF}${project}`;

const logsFolder = (config: Config, name: string, refusal: string | undefined): Folder => {
  const folder = { what: `${LOGS_OF}${name}`, path: workspacePaths(config, name).logs };
  return refusal === undefined ? folder : { ...folder, error: `not read: ${refusal}` };
};

const useOrError = (entry: Measured<object>) => (entry.error === undefined ? entry.use : { error: entry.error });

/**
 * PRN-R8: the record written as disks.json: when, then each folder's use (or why it can't be read), then the pool's
 * (none when no pool is named).
 */
export const disksRecord = ({ at, folders, pool }: { at: Date; folders: Measured<Folder>[]; pool?: Measured<{ name: string }> | null }) => ({
  at: at.toISOString(),
  disks: [
    ...folders.map((folder) => ({ what: folder.what, path: folder.path, ...useOrError(folder) })),
    ...(pool ? [{ what: `pool ${pool.name}`, pool: pool.name, ...useOrError(pool) }] : []),
  ],
});
