// What Linux says about this boot and its processes, from /proc: enough to tell a process from a later one that got
// its PID (a lock or marker naming a process, HRLY-D3, UI-D10).
import { readFileSync } from "node:fs";

/** This boot's identity, or "unknown" when /proc can't tell. */
export const bootId = () => {
  try {
    return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  } catch {
    return "unknown";
  }
};

/** A process's start time (field 22 of /proc/<pid>/stat, read after the command name, which may hold spaces), or null. */
export const startTimeOf = (pid) => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
  } catch {
    return null;
  }
};
