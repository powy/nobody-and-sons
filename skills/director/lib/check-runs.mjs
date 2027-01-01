// The full checks as they run, the loop's and the sessions' (spec docs/specs/DIR-director.md, DIR-D25): each notes its
// start and its end, so that the loop sees one that failed only because another ran beside it. Noted only where several
// builders are asked. The rules are pure; startRun and readRuns are I/O.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { CHECK_PASSES, commandHash } from "./check-passes.mjs";
import { writeWhole } from "./files.mjs";
import { runsAgain } from "./full-check.mjs";
import { bootId, identityOf, readStat } from "./proc.mjs";
import { isSameProcess } from "./process.mjs";

/** Whether a file of check-passes/ is a run's note, by its name. */
export const isRunName = (name) => /^run-\d+-\d+\.json$/.test(name);

/** Whether another run overlapped this one; one without an end still runs. */
export const ranBeside = (run, runs) =>
  runs.some((other) => other.id !== run.id && other.startedAt < (run.endedAt ?? Infinity) && (other.endedAt ?? Infinity) > run.startedAt);

/**
 * DIR-D25: the run that failed beside another and whose commit then passed alone, among the runs of this command started
 * `since` (ms); undefined when there is none.
 */
export const contendedFailure = (runs, { since, commandHash: hash }) => {
  const judged = runs.filter((run) => run.commandHash === hash && run.startedAt >= since && run.endedAt !== undefined);
  const passedAlone = (failed) => judged.some((run) => run.result === "pass" && run.commit === failed.commit && run.startedAt >= failed.endedAt && !ranBeside(run, runs));
  return judged.find((run) => run.result === "fail" && ranBeside(run, runs) && passedAlone(run));
};

/**
 * Notes a run's start in the director's folder. Returns the function that notes its end, given its result ("pass", "fail",
 * or null when it says nothing of the code), and returns the run. Never throws: a note that can't be written is said.
 */
export const startRun = (folder, { commit, command }) => {
  const startedAt = Date.now();
  const id = `run-${startedAt}-${process.pid}.json`;
  const started = { commit, commandHash: commandHash(command), startedAt, pid: process.pid, ...identityOf(process.pid) };
  const path = join(folder, CHECK_PASSES, id);
  const write = (run) => {
    try {
      mkdirSync(join(folder, CHECK_PASSES), { recursive: true });
      writeWhole(folder, path, `${JSON.stringify(run)}\n`);
    } catch (error) {
      console.error(`this full check's run could not be noted: ${error.message}`);
      // A start without its end would say that this check runs for as long as the loop lives.
      try {
        rmSync(path, { force: true });
      } catch {
        // Said above: the note stays, and the loop ignores its own (waitAlone).
      }
    }
  };
  write(started);
  return (result) => {
    const ended = { ...started, endedAt: Date.now(), result };
    write(ended);
    return { id, ...ended };
  };
};

/** What a finished check says of the code, from spawnSync's result: "pass", "fail", or null (its environment, a limit, a cut). */
export const verdictOf = (result) => {
  // `error`: a time limit too, even when the command took its signal and exited 0.
  if (result.error || result.merged || result.unwatched || result.signal) return null;
  if (result.status === 0) return "pass";
  return runsAgain(result) ? "fail" : null;
};

/**
 * DIR-D25: a full check run by `check` (which gives spawnSync's result), noted where several builders are asked:
 * { ran: its result, beside: whether another one ran at the same time }.
 */
export const notedRun = (folder, { maxConcurrentTasks, fullCheckCommand }, commit, check) => {
  if (maxConcurrentTasks === 1) return { ran: check(), beside: false };
  const end = startRun(folder, { commit, command: fullCheckCommand });
  try {
    const ran = check();
    return { ran, beside: ranBeside(end(verdictOf(ran)), readRuns(folder)) };
  } catch (error) {
    // Left open, the note would say that this check runs for as long as the loop lives.
    end(null);
    throw error;
  }
};

const readRun = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    // Removed meanwhile, or cut by a crash: no run.
    return null;
  }
};

/** The runs noted in the director's folder, each with its `id`; one killed before its end is left out. */
export const readRuns = (folder) => {
  const notes = join(folder, CHECK_PASSES);
  if (!existsSync(notes)) return [];
  const boot = bootId();
  const isAlive = (run) => isSameProcess(run, readStat(run.pid), boot);
  return readdirSync(notes)
    .filter(isRunName)
    .map((id) => ({ ...readRun(join(notes, id)), id }))
    .filter((run) => Number.isFinite(run.startedAt) && (run.endedAt !== undefined || isAlive(run)));
};
