// Pure core of ops/hourly.mjs (spec docs/specs/HRLY-hourly-service.md): its command line, who may run it, its lock.
import { parseArgs } from "node:util";
import { FACTORY } from "./layout.mjs";

/** HRLY-R2: the lock file, in the factory's root folder. */
export const LOCK_FILE = "hourly.lock";

/** HRLY-R1: the command line. */
export const parseHourlyArgs = (args) => {
  try {
    const { values } = parseArgs({ args, options: { host: { type: "string" }, "dry-run": { type: "boolean" } } });
    return { ok: true, host: values.host, dryRun: Boolean(values["dry-run"]) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

/** HRLY-R1: why this user can't run a pass, or null. */
export const userRefusal = (user) =>
  user === FACTORY ? null : `a pass runs as ${FACTORY}, which owns the mailboxes and the index: sudo -u ${FACTORY} "$(command -v node)" ops/hourly.mjs`;

/**
 * HRLY-R2, HRLY-D3: the pass holding the lock, while it still runs as recorded (this boot, same start time); null for
 * a stale lock or a file that isn't one.
 * @param {string|null} text the lock's content
 * @param {{bootId: string, startTimeOf: (pid: number) => string|null}} probe
 */
export const lockHolder = (text, { bootId, startTimeOf }) => {
  let lock;
  try {
    lock = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  const valid = Number.isInteger(lock?.pid) && lock.pid > 1 && typeof lock.start === "string" && typeof lock.bootId === "string" && typeof lock.started === "string";
  if (!valid || lock.bootId !== bootId || startTimeOf(lock.pid) !== lock.start) return null;
  return { pid: lock.pid, started: lock.started };
};
