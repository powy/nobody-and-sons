// What /proc says of the processes of this machine, read for process.mjs to judge (DIR-R11): I/O.
import { readdirSync, readFileSync } from "node:fs";
import { parseProcStat } from "./process.mjs";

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

/** This boot's id: a pid and a start time mean nothing across two boots. */
export const bootId = () => readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();

/** What tells a process from a later one with its pid: its start time and this boot. */
export const identityOf = (pid) => ({ startTicks: readStat(pid)?.startTicks, bootId: bootId() });
