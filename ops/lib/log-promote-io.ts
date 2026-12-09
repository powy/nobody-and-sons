// LOGS-S2: the file I/O of the promotion (spec docs/specs/LOGS-log-retrieval.md, LOGS-R1 to R8, R13, LOGS-D5): the
// destination's lock, the pass's staging folder, and the walk that promotes staged entries into the destination. Not
// called yet: LOGS-S3 switches the hourly pass to it. The decisions are log-promote.ts's.
import { chmodSync, closeSync, constants, fstatSync, fsyncSync, futimesSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { addCounts, emptyCounts, needsPrefixCheck, promotionOf, stagingOrder } from "./log-promote.ts";
import type { Counts, Entry } from "./log-promote.ts";
import { incomingPaths } from "./layout.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";
import { printable } from "./vm-content.mjs";

/** LOGS-R8: the destination's lock, never waited for: taken, held by a live run, or stuck (a `.break` left). */
export type LockResult = { ok: true } | { ok: false; holder: { pid: number | string; what: string; started: string } } | { ok: false; stuck: string };

export const takeIncomingLock = (dest: string, what: string, now: Date): LockResult =>
  takeLock(incomingPaths(dest).lock, what, now, `the lock of ${dest}`) as LockResult;

export const releaseIncomingLock = (dest: string): void => releaseLock(incomingPaths(dest).lock);

/** HRLY-D9, LOGS-R4: the archive's folders are 750 whatever the umask. */
const FOLDER_MODE = 0o750;

/** Makes `path` and the folders above it up to an existing one, each 750. */
const makeFolders = (path: string): void => {
  if (observe(path).kind !== "absent") return;
  makeFolders(dirname(path));
  mkdirSync(path, { mode: FOLDER_MODE });
  chmodSync(path, FOLDER_MODE);
};

/** LOGS-R4: the pass's staging folder `<dest>/incoming/<stamp>`, created exclusively (one that exists is an error). */
export const makeStagingFolder = (dest: string, stamp: string): string => {
  const { incoming } = incomingPaths(dest);
  makeFolders(incoming);
  const path = join(incoming, stamp);
  mkdirSync(path, { mode: FOLDER_MODE });
  chmodSync(path, FOLDER_MODE);
  return path;
};

/** One path as lstat sees it (LOGS-R7: never followed). Errors other than "not there" are the caller's. */
const observe = (path: string): Entry => {
  try {
    const stat = lstatSync(path);
    if (stat.isFile()) return { kind: "file", size: stat.size };
    if (stat.isDirectory()) return { kind: "dir" };
    return { kind: "other" };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "absent" };
    throw error;
  }
};

/** Opens a regular file without following a link (LOGS-R7); anything else is an error. */
const openFile = (path: string, flags: number = constants.O_RDONLY): number => {
  const fd = openSync(path, flags | constants.O_NOFOLLOW);
  if (!fstatSync(fd).isFile()) {
    closeSync(fd);
    throw new Error(`${path} is not a regular file`);
  }
  return fd;
};

const withFile = <T>(path: string, use: (fd: number) => T, flags?: number): T => {
  const fd = openFile(path, flags);
  try {
    return use(fd);
  } finally {
    closeSync(fd);
  }
};

const flushFile = (path: string): void => withFile(path, (fd) => fsyncSync(fd));

const flushFolder = (path: string): void => {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
};

const CHUNK = 1024 * 1024;

/** LOGS-D2: whether the file at `longer` starts with the `length` bytes of the file at `shorter`, both read unfollowed. */
const startsWith = (longer: string, shorter: string, length: number): boolean =>
  withFile(longer, (longFd) =>
    withFile(shorter, (shortFd) => {
      const a = Buffer.alloc(CHUNK);
      const b = Buffer.alloc(CHUNK);
      for (let offset = 0; offset < length; ) {
        const want = Math.min(CHUNK, length - offset);
        const gotA = readSync(longFd, a, 0, want, offset);
        const gotB = readSync(shortFd, b, 0, want, offset);
        if (gotA !== want || gotB !== want || !a.subarray(0, want).equals(b.subarray(0, want))) return false;
        offset += want;
      }
      return true;
    }),
  );

/**
 * Moves a file without ever replacing what is at `to` (LOGS-D5: a hard link fails on an existing name, where a rename
 * would replace it): linked at `to`, the folder flushed, then the old name removed. Both names are on one filesystem.
 */
const moveFile = (from: string, to: string): void => {
  linkSync(from, to);
  flushFolder(dirname(to));
  unlinkSync(from);
};

/** Moves a folder (a type change, LOGS-R2) to a name checked free; only this destination's lock holder writes there. */
const moveFolder = (from: string, to: string): void => {
  if (observe(to).kind !== "absent") throw new Error(`${to} is taken`);
  renameSync(from, to);
  flushFolder(dirname(to));
};

/** Removes a folder if it is empty; one that still holds entries stays. */
const removeIfEmpty = (path: string): void => {
  try {
    rmdirSync(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "ENOENT") throw error;
  }
};

/** Removes `folder` and the folders above it while empty, never `stop` itself or above. */
const removeEmptyUpTo = (folder: string, stop: string): void => {
  if (folder === stop || !folder.startsWith(`${stop}/`)) return;
  try {
    rmdirSync(folder);
  } catch {
    return;
  }
  removeEmptyUpTo(dirname(folder), stop);
};

const one = (key: "new" | "identical", count = 1): Counts => ({ ...emptyCounts(), [key]: count });
const left = (label: string): Counts => ({ ...emptyCounts(), leftStaged: [printable(label)] });

// The names the destination keeps for itself at its top: a staged entry never takes them.
const RESERVED = ["incoming", "incoming.lock", "history"];

type Walk = { dest: string; history: string; replaced: string; root: string; label: string };

/** LOGS-D5: the archive copy set aside, the longer staged copy in its place, checked, then the set-aside copy removed. */
const grow = (walk: Walk, relative: string, archive: string, staged: string, archiveSize: number, stagedSize: number): Counts => {
  const setAside = join(walk.replaced, relative);
  if (observe(setAside).kind !== "absent") return left(`${walk.label}/${relative}`);
  makeFolders(dirname(setAside));
  flushFile(staged);
  moveFile(archive, setAside);
  try {
    moveFile(staged, archive);
  } catch (error) {
    moveFile(setAside, archive);
    throw error;
  }
  if (!startsWith(archive, setAside, archiveSize)) {
    moveFile(archive, staged);
    moveFile(setAside, archive);
    return left(`${walk.label}/${relative}`);
  }
  unlinkSync(setAside);
  flushFolder(dirname(setAside));
  removeEmptyUpTo(dirname(setAside), dirname(walk.replaced));
  return { ...emptyCounts(), grown: 1, grownBytes: stagedSize - archiveSize };
};

/** LOGS-R2: the archive's entry to the pass's history folder, then the staged one in its place (a folder walked). */
const rewrite = (walk: Walk, relative: string, archive: string, staged: string, archiveEntry: Entry, stagedEntry: Entry): Counts => {
  const target = join(walk.history, relative);
  if (observe(target).kind !== "absent") return left(`${walk.label}/${relative}`);
  if (stagedEntry.kind === "file") flushFile(staged);
  makeFolders(dirname(target));
  if (archiveEntry.kind === "file") moveFile(archive, target);
  else moveFolder(archive, target);
  const moved = { ...emptyCounts(), rewritten: 1, rewrittenBytes: archiveEntry.kind === "file" ? archiveEntry.size : 0 };
  if (stagedEntry.kind === "file") {
    moveFile(staged, archive);
    return moved;
  }
  makeFolders(archive);
  return addCounts(moved, promoteFolder(walk, relative));
};

/** One staged entry at `relative` (under the staging folder and the destination alike: LOGS-R7, the walk's own names). */
const promoteEntry = (walk: Walk, relative: string): Counts => {
  const label = `${walk.label}/${relative}`;
  try {
    if (!relative.includes("/") && RESERVED.includes(relative)) return left(label);
    const archive = join(walk.dest, relative);
    const staged = join(walk.root, relative);
    const archiveEntry = observe(archive);
    const stagedEntry = observe(staged);
    const matches = needsPrefixCheck(archiveEntry, stagedEntry) && archiveEntry.kind === "file" ? startsWith(staged, archive, archiveEntry.size) : null;
    switch (promotionOf(archiveEntry, stagedEntry, matches)) {
      case "refuse":
        return left(label);
      case "new":
        flushFile(staged);
        moveFile(staged, archive);
        return one("new");
      case "identical":
        withFile(archive, (fd) => {
          const time = lstatSync(staged).mtime;
          futimesSync(fd, time, time);
        });
        unlinkSync(staged);
        return one("identical");
      case "grown":
        return archiveEntry.kind === "file" && stagedEntry.kind === "file" ? grow(walk, relative, archive, staged, archiveEntry.size, stagedEntry.size) : left(label);
      case "rewritten":
        return rewrite(walk, relative, archive, staged, archiveEntry, stagedEntry);
      case "descend":
        makeFolders(archive);
        return promoteFolder(walk, relative);
    }
  } catch {
    // LOGS-R5: whatever failed, the staged entry stays for a later pass, named.
    return left(label);
  }
};

/** The entries of a staged folder, one by one; the folder removed if it ends empty. */
const promoteFolder = (walk: Walk, relative: string): Counts => {
  const folder = relative ? join(walk.root, relative) : walk.root;
  const counts = readdirSync(folder)
    .sort()
    .map((name) => promoteEntry(walk, relative ? `${relative}/${name}` : name))
    .reduce(addCounts, emptyCounts());
  removeIfEmpty(folder);
  return counts;
};

/**
 * LOGS-D5, R6: the copies an interrupted replacement left set aside. Put back where their place is empty; removed where
 * the archive file there starts with their bytes; otherwise kept and named (raw-log bytes the archive may not hold).
 */
const recoverFolder = (dest: string, replaced: string, relative: string): Counts => {
  const folder = relative ? join(replaced, relative) : replaced;
  const counts = readdirSync(folder)
    .sort()
    .map((name): Counts => {
      const inner = relative ? `${relative}/${name}` : name;
      const label = `.replaced/${inner}`;
      try {
        const setAside = join(replaced, inner);
        const entry = observe(setAside);
        if (entry.kind === "dir") return recoverFolder(dest, replaced, inner);
        if (entry.kind !== "file") return left(label);
        const archive = join(dest, inner);
        const archiveEntry = observe(archive);
        if (archiveEntry.kind === "absent") {
          makeFolders(dirname(archive));
          moveFile(setAside, archive);
          return emptyCounts();
        }
        if (archiveEntry.kind === "file" && archiveEntry.size >= entry.size && startsWith(archive, setAside, entry.size)) {
          unlinkSync(setAside);
          flushFolder(folder);
          return emptyCounts();
        }
        return left(label);
      } catch {
        return left(label);
      }
    })
    .reduce(addCounts, emptyCounts());
  removeIfEmpty(folder);
  return counts;
};

/**
 * LOGS-R5, R6, R13: under the lock, promotes into `dest` what earlier interrupted runs left (LOGS-D5's set-aside copies,
 * then every staging folder, oldest first), every move to history going to `historyDir` (the current pass's, made by
 * the caller). A staging folder is removed once empty; anything that can't be promoted stays, named in the counts.
 * Durability (LOGS-R6, D5): a file is flushed to disk before it is renamed into the archive, and the archive folder
 * after; nothing staged or set aside is removed before that. A set-aside copy is never renamed over (a kept one blocks
 * the next replacement of the same path: both stay, named).
 */
export const promoteAll = (dest: string, historyDir: string): Counts => {
  const { incoming, replaced } = incomingPaths(dest);
  if (observe(incoming).kind !== "dir") return emptyCounts();
  const recovered = observe(replaced).kind === "dir" ? recoverFolder(dest, replaced, "") : emptyCounts();
  return stagingOrder(readdirSync(incoming))
    .map((stamp) => promoteFolder({ dest, history: historyDir, replaced, root: join(incoming, stamp), label: stamp }, ""))
    .reduce(addCounts, recovered);
};
