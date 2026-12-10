// LOGS-S2, S3: the file I/O of the promotion (spec docs/specs/LOGS-log-retrieval.md, LOGS-R1 to R8, R13, LOGS-D5): the
// destination's lock, the pass's staging folder, and the walk that promotes staged entries into the destination. The
// hourly pass calls it (ops/lib/hourly-pass.mjs). The decisions are log-promote.ts's.
import { chmodSync, closeSync, constants, fstatSync, fsyncSync, futimesSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmdirSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { addCounts, emptyCounts, needsPrefixCheck, promotionOf, stagingOrder } from "./log-promote.ts";
import type { Counts, Entry } from "./log-promote.ts";
import { incomingPaths, stagingDir } from "./layout.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";
import { printableLine } from "./vm-content.mjs";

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
  flushFolder(dirname(path));
};

/** LOGS-R4: the pass's staging folder `<dest>/incoming/<stamp>`, created exclusively (one that exists is an error). */
export const makeStagingFolder = (dest: string, stamp: string): string => {
  const { incoming } = incomingPaths(dest);
  makeFolders(incoming);
  if (observe(incoming).kind !== "dir") throw new Error(`${incoming} is not a folder (a link or a file?): remove it by hand`);
  const path = stagingDir(dest, stamp);
  mkdirSync(path, { mode: FOLDER_MODE });
  chmodSync(path, FOLDER_MODE);
  flushFolder(incoming);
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
  // O_NONBLOCK: a FIFO in its place never blocks the pass (regular files ignore it).
  const fd = openSync(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK);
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

/** Whether the files at `fdA` and `fdB` hold the same bytes from `from` to `to`, each read through its own descriptor. */
const sameBytes = (fdA: number, fdB: number, from: number, to: number): boolean => {
  const bufferA = Buffer.alloc(CHUNK);
  const bufferB = Buffer.alloc(CHUNK);
  for (let offset = from; offset < to; ) {
    const want = Math.min(CHUNK, to - offset);
    const gotA = readSync(fdA, bufferA, 0, want, offset);
    const gotB = readSync(fdB, bufferB, 0, want, offset);
    if (gotA !== want || gotB !== want || !bufferA.subarray(0, want).equals(bufferB.subarray(0, want))) return false;
    offset += want;
  }
  return true;
};

/** LOGS-D2: whether the file at `longer` starts with the `length` bytes of the file at `shorter`, both read unfollowed. */
const startsWith = (longer: string, shorter: string, length: number): boolean =>
  withFile(longer, (longFd) => withFile(shorter, (shortFd) => sameBytes(longFd, shortFd, 0, length)));

/**
 * Moves a file without ever replacing what is at `to` (a hard link fails on an existing name, where a rename would
 * replace it): linked at `to`, the folder flushed, then the old name removed. Both names are on one filesystem.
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

/** LOGS-D5: how appended bytes are written (`writeSync`'s shape); tests pass one that fails or writes other bytes. */
export type AppendWrite = (fd: number, bytes: Buffer, offset: number, length: number) => number;

/** Where the reasons go (LOGS-R5: an entry left staged is named with why). One line each. */
export type Say = (line: string) => void;

const one = (key: "new" | "identical", count = 1): Counts => ({ ...emptyCounts(), [key]: count });
const reasonOf = (error: unknown): string => {
  const { code, message } = (error ?? {}) as NodeJS.ErrnoException;
  return code ?? (error instanceof Error ? `${error.name}: ${message}` : String(error));
};
/** An entry left staged, named printably on one line (LOGS-R7, VM-D16), its reason said. */
const leftWith = (say: Say, label: string, reason: string): Counts => {
  const name = printableLine(label);
  say(printableLine(`left staged: ${name}: ${reason}`));
  return { ...emptyCounts(), leftStaged: [name] };
};

// The names the destination keeps for itself at its top (its staging folders, lock and its `.break` and temporary
// files, history): a staged entry never takes one.
const isReserved = (name: string): boolean => name.startsWith("incoming") || name.startsWith("history");

// deadline: the time (ms) after which the walk stops and leaves the rest staged (review: a pass's share is bounded).
// timeUp: shared by every folder of one run, so the time running out is said and counted once (review).
// append: how appended bytes are written (LOGS-D5; tests replace it).
type Walk = { dest: string; history: string; root: string; label: string; say: Say; deadline: number; timeUp: { said: boolean }; append: AppendWrite };

/** Writes the staged file's bytes from `from` to `to` at the end of the archive file (`O_APPEND`), chunk by chunk. */
const appendBytes = (archiveFd: number, stagedFd: number, from: number, to: number, append: AppendWrite): void => {
  const chunk = Buffer.alloc(CHUNK);
  for (let offset = from; offset < to; ) {
    const want = Math.min(CHUNK, to - offset);
    const got = readSync(stagedFd, chunk, 0, want, offset);
    if (got !== want) throw new Error("the staged copy got shorter while it was read");
    for (let written = 0; written < got; ) {
      const count = append(archiveFd, chunk, written, got - written);
      // A write that wrote nothing (or claims more than asked) would loop or lie: the entry stays staged instead.
      if (!(count > 0 && count <= got - written)) throw new Error(`a write reported ${count} bytes written`);
      written += count;
    }
    offset += want;
  }
};

/**
 * LOGS-R1, R3, D5: a grown file. The archive file is opened once, for appending only and without following a link; only
 * the new bytes are written at its end, flushed, then read back through the same descriptor (the very file appended
 * to) and compared with the staged copy's bytes at the same offsets, its length included. Only then is its time set to
 * the staged copy's (rsync's quick check then sees it unchanged) and the staged copy removed. The bytes already in the
 * archive are never written. A failed write leaves a prefix (LOGS-R6: the next run completes it); a failed check leaves
 * the staged copy and the file's old time, and the next run sees the archive copy as no longer a prefix (LOGS-R2).
 */
const grow = (walk: Walk, relative: string, archive: string, staged: string, archiveSize: number, stagedSize: number): Counts => {
  const checked = withFile(staged, (stagedFd) =>
    withFile(
      archive,
      (archiveFd) => {
        // Compared under the lock just before; a size that moved since means another writer: nothing written.
        const before = fstatSync(archiveFd);
        if (before.size !== archiveSize) throw new Error("the archive file changed size since it was compared");
        // LOGS-R9 (review): an append changes every name of the file; another name (one left under history/ by a
        // rewrite cut between its link and its unlink) must never change. Left staged until the user looks.
        if (before.nlink !== 1) throw new Error("the archive file has other names (hard links; look under history/ for one): never appended to");
        appendBytes(archiveFd, stagedFd, archiveSize, stagedSize, walk.append);
        fsyncSync(archiveFd);
        if (fstatSync(archiveFd).size !== stagedSize || !sameBytes(archiveFd, stagedFd, archiveSize, stagedSize)) return false;
        const time = fstatSync(stagedFd).mtime;
        futimesSync(archiveFd, time, time);
        return true;
      },
      constants.O_RDWR | constants.O_APPEND,
    ),
  );
  if (!checked) return leftWith(walk.say, `${walk.label}/${relative}`, "the appended bytes don't read back as the staged copy's: the next pass sees a rewrite");
  unlinkSync(staged);
  return { ...emptyCounts(), grown: 1, grownBytes: stagedSize - archiveSize };
};

/** LOGS-R2: the archive's entry to the pass's history folder, then the staged one in its place (a folder walked). */
const rewrite = (walk: Walk, relative: string, archive: string, staged: string, archiveEntry: Entry, stagedEntry: Entry): Counts => {
  const target = join(walk.history, relative);
  if (observe(target).kind !== "absent") return leftWith(walk.say, `${walk.label}/${relative}`, "its history path is taken in this pass");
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
    if (!relative.includes("/") && isReserved(relative)) return leftWith(walk.say, label, "a name the destination keeps for itself");
    const archive = join(walk.dest, relative);
    const staged = join(walk.root, relative);
    const archiveEntry = observe(archive);
    const stagedEntry = observe(staged);
    if (stagedEntry.kind === "file" && sharesInode(staged, archive)) return leftWith(walk.say, label, "a staged file with other names (hard links)");
    const matches = needsPrefixCheck(archiveEntry, stagedEntry) && archiveEntry.kind === "file" ? startsWith(staged, archive, archiveEntry.size) : null;
    switch (promotionOf(archiveEntry, stagedEntry, matches)) {
      case "refuse":
        return leftWith(walk.say, label, "not a regular file or a folder on one side (a link, a device?)");
      case "new":
        flushFile(staged);
        moveFile(staged, archive);
        return one("new");
      case "identical":
        withFile(archive, (fd) => {
          // Review: a run killed between an append's writes and its flush leaves an identical file whose bytes may be
          // only in the page cache; flushed before the staged copy, their other copy, goes.
          fsyncSync(fd);
          const time = lstatSync(staged).mtime;
          futimesSync(fd, time, time);
        });
        unlinkSync(staged);
        return one("identical");
      case "grown":
        return archiveEntry.kind === "file" && stagedEntry.kind === "file" ? grow(walk, relative, archive, staged, archiveEntry.size, stagedEntry.size) : leftWith(walk.say, label, "unexpected");
      case "rewritten":
        return rewrite(walk, relative, archive, staged, archiveEntry, stagedEntry);
      case "descend":
        makeFolders(archive);
        return promoteFolder(walk, relative);
    }
  } catch (error) {
    // LOGS-R5: whatever failed, the staged entry stays for a later pass, named with the reason.
    return leftWith(walk.say, label, reasonOf(error));
  }
};

/**
 * M3 (review): a staged file must have one name, or share its inode with the archive's name only (a move that a stop
 * cut between its link and its unlink): anything else could write the archive through another name.
 */
const sharesInode = (staged: string, archive: string): boolean => {
  const stat = lstatSync(staged);
  if (stat.nlink === 1) return false;
  try {
    const other = lstatSync(archive);
    return !(stat.nlink === 2 && other.ino === stat.ino && other.dev === stat.dev);
  } catch {
    return true;
  }
};

/** The entries of a staged folder, one by one; the folder removed if it ends empty. */
const promoteFolder = (walk: Walk, relative: string): Counts => {
  const folder = relative ? join(walk.root, relative) : walk.root;
  let counts = emptyCounts();
  for (const name of readdirSync(folder).sort()) {
    // Past the pass's time: the rest of the folder stays staged, said once (the next pass promotes it first).
    if (Date.now() >= walk.deadline) {
      if (!walk.timeUp.said) {
        walk.timeUp.said = true;
        counts = addCounts(counts, leftWith(walk.say, `${walk.label}/${relative || "."}`, "the pass's time is up: what is not promoted yet stays staged for the next pass"));
      }
      break;
    }
    counts = addCounts(counts, promoteEntry(walk, relative ? `${relative}/${name}` : name));
  }
  // Its entries are promoted and counted: a folder that can't be removed is said, never undoes the counts (review).
  try {
    removeIfEmpty(folder);
  } catch (error) {
    walk.say(printableLine(`${walk.label}/${relative}: empty folder not removed: ${reasonOf(error)}`));
  }
  return counts;
};

/**
 * LOGS-R5, R6, R13: under the lock, promotes into `dest` every staging folder that earlier interrupted runs left and the
 * current one, oldest first, every move to history going to `historyDir` (the current pass's, made by the caller). A
 * staging folder is removed once empty; anything that can't be promoted stays, named in the counts. Durability (LOGS-R6,
 * D5): a file is flushed to disk before it is linked into the archive, and the archive folder after; appended bytes are
 * flushed and read back before the staged copy goes. `append` writes appended bytes (`writeSync`; tests replace it).
 */
export const promoteAll = (dest: string, historyDir: string, say: Say = () => {}, deadline = Infinity, append: AppendWrite = writeSync): Counts => {
  const { incoming } = incomingPaths(dest);
  const incomingEntry = observe(incoming);
  if (incomingEntry.kind === "absent") return emptyCounts();
  if (incomingEntry.kind !== "dir") return leftWith(say, "incoming", "not a folder (a link or a file?): nothing promoted");
  // Each top folder on its own: one that fails is named, the others still promoted (review).
  const guarded = (label: string, run: () => Counts): Counts => {
    try {
      return run();
    } catch (error) {
      return leftWith(say, label, reasonOf(error));
    }
  };
  const timeUp = { said: false };
  return stagingOrder(readdirSync(incoming))
    .map((stamp) =>
      observe(join(incoming, stamp)).kind === "dir"
        ? guarded(stamp, () => promoteFolder({ dest, history: historyDir, root: join(incoming, stamp), label: stamp, say, deadline, timeUp, append }, ""))
        : leftWith(say, stamp, "a stamp's name that is not a folder"),
    )
    .reduce(addCounts, emptyCounts());
};

/**
 * Review (risk S1): the earlier staging folders that still hold entries of `to`, newest first. A copy that can't be
 * promoted waits there; the next copy compares with it too, so it isn't staged again every pass. Known limit: a file
 * that keeps changing in the VM is staged again at each change while its cause lasts (the pass ends with 1 each time).
 */
export const earlierStaged = (dest: string, stamp: string, to: string): string[] => {
  const { incoming } = incomingPaths(dest);
  if (observe(incoming).kind !== "dir") return [];
  return stagingOrder(readdirSync(incoming))
    .filter((name) => name !== stamp && observe(join(incoming, name, to)).kind === "dir")
    .reverse();
};

/** The folders of `to` under `dest`, outermost first: `a/b` gives `<dest>/a`, `<dest>/a/b`. */
const foldersOf = (dest: string, to: string): string[] =>
  to
    .split("/")
    .filter(Boolean)
    .map((_, at, parts) => join(dest, ...parts.slice(0, at + 1)));

/**
 * LOGS-R5: after one module's copy, its staged entries (`incoming/<stamp>/<to>`) promoted into `<dest>/<to>`, every
 * move to history going to `historyDir`; the folders it empties removed up to the stamp's own folder (the caller's to
 * remove at the end of the pass). Earlier stamps are promoteAll's. LOGS-R7: each folder of `<to>` in the destination
 * is a real folder, made 750 when missing; one that isn't (a link?) leaves the module staged, said.
 */
export const promoteStaged = (dest: string, historyDir: string, stamp: string, to: string, say: Say = () => {}, deadline = Infinity, append: AppendWrite = writeSync): Counts => {
  const root = stagingDir(dest, stamp);
  const staged = join(root, to);
  const label = `${stamp}/${to}`;
  try {
    const entry = observe(staged);
    if (entry.kind === "absent") return emptyCounts();
    if (entry.kind !== "dir") return leftWith(say, label, "not a folder");
    for (const folder of foldersOf(dest, to)) {
      const kind = observe(folder).kind;
      if (kind === "absent") makeFolders(folder);
      else if (kind !== "dir") return leftWith(say, label, `the archive's ${to} is not a folder (a link?): nothing promoted`);
    }
    const counts = promoteFolder({ dest, history: historyDir, root, label: stamp, say, deadline, timeUp: { said: false }, append }, to);
    removeEmptyUpTo(dirname(staged), root);
    return counts;
  } catch (error) {
    return leftWith(say, label, reasonOf(error));
  }
};
