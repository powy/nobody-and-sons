// The pool's lock (PRN-R3): builds, prunes and VM creations in one pool exclude each other. Same scheme as the hourly
// service's lock (HRLY-R2, HRLY-D3): written whole, linked to its name, stale when its process is gone.
import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/** Takes the pool's lock for `what` (a script's name), or names the live run holding it. */
export const takePoolLock = (poolPath, what, now) => {
  const path = join(poolPath, POOL_LOCK);
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify({ bootId: bootId(), pid: process.pid, start: startTimeOf(process.pid), what, started: now.toISOString() }), { mode: 0o644 });
  try {
    for (const attempt of [1, 2]) {
      try {
        linkSync(temporary, path);
        return { ok: true };
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const holder = lockHolder(readIfThere(path), { bootId: bootId(), startTimeOf });
        if (holder) return { ok: false, holder };
        if (attempt === 1) rmSync(path, { force: true }); // stale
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

