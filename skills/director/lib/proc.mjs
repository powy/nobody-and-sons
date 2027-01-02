// What /proc says of the processes of this machine, read for process.mjs to judge (DIR-R11), and the end of a check's: I/O.
import { readdirSync, readFileSync } from "node:fs";
import { parseProcStat } from "./process.mjs";

/** This process held for `ms`. */
export const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** What /proc says of a process now (parseProcStat); null when it is gone. */
export const readStat = (pid) => {
  try {
    return parseProcStat(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return null;
  }
};

/** Whether any live process is still in the process group. */
export const groupAlive = (pgid) =>
  readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .some((pid) => {
      const stat = readStat(pid);
      return stat !== null && stat.pgrp === pgid && stat.state !== "Z";
    });

/** The longest a timer can wait (24 days): past it, Node fires at once. */
export const TIMER_MAX_MS = 2 ** 31 - 1;

/** A signal to all of a process group; one already gone is no error. */
export const signalGroup = (pgid, signal) => {
  try {
    process.kill(-pgid, signal);
  } catch {
    // The group is gone.
  }
};

/**
 * A check's process group ended: SIGTERM to all of it, then SIGKILL to what is left 10 s later: the shell dies first, a
 * test runner may still be cleaning up (its containers, say).
 */
export const endGroup = async (pgid) => {
  signalGroup(pgid, "SIGTERM");
  for (const deadline = Date.now() + 10_000; groupAlive(pgid) && Date.now() < deadline; ) await new Promise((resolve) => setTimeout(resolve, 200));
  signalGroup(pgid, "SIGKILL");
};

/** This boot's id: a pid and a start time mean nothing across two boots. */
export const bootId = () => readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();

/** What tells a process from a later one with its pid: its start time and this boot. */
export const identityOf = (pid) => ({ startTicks: readStat(pid)?.startTicks, bootId: bootId() });
