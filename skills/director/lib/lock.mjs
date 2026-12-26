// One process at a time, by a lock file naming its holder: the loop's (DIR-S2b) and the full check's helper's (CHK-D6). I/O.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { isSameProcess, parseProcStat } from "./process.mjs";

/** What /proc says of a process now (parseProcStat); null when it is gone. */
export const readStat = (pid) => {
  try {
    return parseProcStat(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return null;
  }
};
export const bootId = () => readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
/** What tells a process from a later one with its pid: its start time and this boot. */
export const identityOf = (pid) => ({ startTicks: readStat(pid)?.startTicks, bootId: bootId() });

/** Whether a process (the lock's holder) is the one recorded: same boot, same start, not a zombie. */
const processAlive = (holder) => isSameProcess(holder, readStat(holder.pid), bootId());

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * The lock file at `path` taken until this process exits: null, or who keeps it from us: { pid }, or {} when another took
 * it at the same moment. It holds the holder's pid and identity: a lock whose process is gone (or a later one with its
 * pid) is stale and taken over.
 */
export const takeLock = (path) => {
  const mine = JSON.stringify({ pid: process.pid, ...identityOf(process.pid) });
  try {
    writeFileSync(path, mine, { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    let holder;
    try {
      holder = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      holder = {};
    }
    if (Number.isInteger(holder.pid) && processAlive(holder)) return { pid: holder.pid };
    writeFileSync(path, mine);
  }
  // Two taking over at once: the last writer holds it; each checks a moment later (DIR-S2b).
  sleep(200);
  let now;
  try {
    now = readFileSync(path, "utf8");
  } catch {
    now = "";
  }
  if (now !== mine) return {};
  process.on("exit", () => {
    try {
      if (readFileSync(path, "utf8") === mine) rmSync(path);
    } catch {}
  });
  return null;
};
