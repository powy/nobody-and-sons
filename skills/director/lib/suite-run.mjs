// A run of a project's big tests, beside the loop (spec docs/specs/CHK-full-checks.md, CHK-D10): started detached through
// director-watched-check, judged at a later step of the loop, which may be another process by then. I/O.
//
// What the watcher says goes to a file, two lines of JSON: the group of the command at its start, how it ended at its end.
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bootId, groupAlive, identityOf, readStat, signalGroup } from "./proc.mjs";
import { isSameProcess } from "./process.mjs";

const WATCHED_CHECK = join(dirname(dirname(fileURLToPath(import.meta.url))), "director-watched-check.mjs");
// The watcher gives the command 10 s to clean up before it kills it.
const END_MS = 15_000;

/** What the watcher of the run under way says, in the director's folder. An .nbs- name: never committed. */
export const SUITE_ANSWER = ".nbs-suite-run";

/**
 * Starts the watcher on `watched` (director-watched-check's argument), in `cwd`, its output appended to `log`, what it says in
 * `answer`: what tells its process, { pid, startTicks, bootId }. Throws when it can't be started or a file can't be opened.
 */
export const startRun = (watched, { cwd, env, log, answer }) => {
  mkdirSync(dirname(log), { recursive: true });
  const output = openSync(log, "a");
  try {
    // Emptied: what an earlier run said is not this one's.
    const said = openSync(answer, "w");
    try {
      const child = spawn(process.execPath, [WATCHED_CHECK, JSON.stringify(watched)], { cwd, env, detached: true, stdio: ["ignore", output, output, said] });
      child.on("error", (error) => console.error(`the big tests' watcher failed: ${error.message}`));
      if (child.pid === undefined) throw new Error("their watcher could not be started");
      child.unref();
      return { pid: child.pid, ...identityOf(child.pid) };
    } finally {
      closeSync(said);
    }
  } finally {
    closeSync(output);
  }
};

/** Whether the run's watcher still works. */
export const isRunAlive = (run) => isSameProcess(run, readStat(run.pid), bootId());

const parsedLine = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

/**
 * What the watcher left in `answer`, once it is gone: how the command ended, or undefined when it died first; what it had
 * started is then ended, unless the VM started again since: another process may have its number.
 */
export const readRunEnd = (run, answer) => {
  const [started, ended] = (() => {
    try {
      return readFileSync(answer, "utf8").split("\n").filter(Boolean).map(parsedLine);
    } catch {
      return [];
    }
  })();
  if (ended === undefined && started?.group !== undefined && run.bootId === bootId() && groupAlive(started.group)) signalGroup(started.group, "SIGKILL");
  return ended;
};

/** Ends a run: its watcher told to, which ends what it started; waits for it, 15 s at most, then kills it (readRunEnd ends the rest). */
export const stopRun = (run) => {
  signalGroup(run.pid, "SIGTERM");
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (const deadline = Date.now() + END_MS; isRunAlive(run) && Date.now() < deadline; ) Atomics.wait(wait, 0, 0, 200);
  if (isRunAlive(run)) signalGroup(run.pid, "SIGKILL");
};
