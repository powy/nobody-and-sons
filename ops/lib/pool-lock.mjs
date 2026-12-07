// The pool's lock (PRN-R3): builds, prunes and VM creations in one pool exclude each other. Same scheme as the hourly
// service's lock (HRLY-R2, HRLY-D3): written whole, linked to its name, stale when its process is gone. A stale lock is
// replaced only under a second, short lock (`.break`), so two runs can't both replace it (PRN-S1 review, B1).
import { chmodSync, linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootId, startTimeOf } from "./proc.mjs";

/** The lock's name in the pool's folder. */
export const POOL_LOCK = "nbs-pool.lock";

const readIfThere = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

/** The run holding the lock, while it still runs as recorded (this boot, same start time); null when stale. */
export const lockHolder = (text, probe) => {
  let lock;
  try {
    lock = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  const valid = Number.isInteger(lock?.pid) && lock.pid >= 1 && typeof lock.start === "string" && typeof lock.bootId === "string";
  if (!valid || lock.bootId !== probe.bootId || probe.startTimeOf(lock.pid) !== lock.start) return null;
  return { pid: lock.pid, what: String(lock.what ?? "?"), started: String(lock.started ?? "?") };
};

/** This run's lock record; refused when /proc can't tell this boot or this process apart (a lock nobody could check). */
export const lockRecord = ({ bootId, pid, start, what, now }) => {
  if (!bootId || bootId === "unknown") return { error: "cannot read this boot's identity (/proc/sys/kernel/random/boot_id)" };
  if (!start) return { error: `cannot read this process's start time (/proc/${pid}/stat)` };
  return { ok: true, text: JSON.stringify({ bootId, pid, start, what, started: now.toISOString() }) };
};

const linked = (from, to) => {
  try {
    linkSync(from, to);
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
};

const probe = () => ({ bootId: bootId(), startTimeOf });

/**
 * Replaces a stale lock, under the `.break` lock: re-read there, the lock is removed only if still stale. Returns the
 * live holder found, or null when this run may link again. A `.break` left by a run that died (in microseconds of
 * work) is never guessed away: removing it is the user's call.
 */
export const replaceStale = (path, temporary) => {
  const breakPath = `${path}.break`;
  if (!linked(temporary, breakPath)) {
    const breaker = lockHolder(readIfThere(breakPath), probe());
    return breaker
      ? { pid: breaker.pid, what: `${breaker.what}, replacing a stale lock`, started: breaker.started }
      : { pid: "?", what: `a stale ${breakPath} (remove it once no build, prune or create-vm runs)`, started: "?" };
  }
  try {
    const holder = lockHolder(readIfThere(path), probe());
    if (!holder) rmSync(path, { force: true });
    return holder;
  } finally {
    rmSync(breakPath, { force: true });
  }
};

/** Takes the pool's lock for `what` (a script's name), or names the live run holding it. */
export const takePoolLock = (poolPath, what, now) => {
  const path = join(poolPath, POOL_LOCK);
  const record = lockRecord({ bootId: bootId(), pid: process.pid, start: startTimeOf(process.pid), what, now });
  if (!record.ok) throw new Error(`cannot take the pool's lock: ${record.error}`);
  const temporary = `${path}.${process.pid}.tmp`;
  rmSync(temporary, { force: true }); // a leftover of a killed run that had this PID
  writeFileSync(temporary, record.text, { flag: "wx" });
  try {
    chmodSync(temporary, 0o644); // readable by the pool's group whatever the umask (review M2)
    for (const attempt of [1, 2, 3]) {
      if (linked(temporary, path)) return { ok: true };
      const holder = lockHolder(readIfThere(path), probe());
      if (holder) return { ok: false, holder };
      if (attempt < 3) {
        const replacing = replaceStale(path, temporary);
        if (replacing) return { ok: false, holder: replacing };
      }
    }
    return { ok: false, holder: { pid: "?", what: "another run", started: "just now" } };
  } finally {
    rmSync(temporary, { force: true });
  }
};

/** Releases the lock if this process holds it. */
export const releasePoolLock = (poolPath) => {
  const path = join(poolPath, POOL_LOCK);
  let lock;
  try {
    lock = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return;
    throw error;
  }
  if (lock?.pid === process.pid) rmSync(path, { force: true });
};

/** The message for a held lock, the same for every script. */
export const heldMessage = (poolPath, holder) =>
  `the pool ${poolPath} is held by ${holder.what} (PID ${holder.pid}, since ${holder.started}): run again when it is done (PRN-R3)`;

