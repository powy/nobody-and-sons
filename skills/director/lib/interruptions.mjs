// ROL-R16 (ROL-S24, spec docs/specs/ROL-builder-and-corrector.md): a correction interrupts the running task, which goes
// on afterwards from where it was. Pure: the loop ends and starts the sessions, and reads their logs.
import { conflictText } from "./follow.mjs";
import { eventsOf } from "./review-ran.mjs";

/** ROL-R16: an item is interrupted at most this many times in a row, then it finishes first. */
const MAX_IN_A_ROW = 2;

/** ROL-R16: whether the task waits after a correction interrupted it: it goes on before anything else of the roadmap. */
export const isInterrupted = (task) => task?.state === "waiting" && task.attempts.at(-1)?.result === "interrupted";

/** ROL-R16: the roadmap's items whose interrupted task goes on, in its order: a task taken off the roadmap doesn't. */
export const interruptedItems = (items, tasks) => items.filter((item) => !item.stop && isInterrupted(tasks[item.id]));

/** An attempt that says nothing of the interruptions in a row: still running, stopped, out of quota, or never resumed. */
const isNeutral = ({ result, notResumed }) => result === undefined || result === "stopped" || result === "quota" || notResumed === true;

/** ROL-R16: whether a task with these attempts was interrupted as often in a row as it may be. */
export const mustFinishFirst = (attempts) => {
  const counted = attempts.filter((attempt) => !isNeutral(attempt));
  const lastOwnEnd = counted.findLastIndex((attempt) => attempt.result !== "interrupted");
  return counted.length - 1 - lastOwnEnd >= MAX_IN_A_ROW;
};

/**
 * ROL-R16: why a correction lets the running tasks end first, or null when it may interrupt them. One task that must
 * finish holds them all: a correction starts only once no session runs.
 */
export const finishesFirstReason = (running, { correctionsInterrupt }) => {
  if (!correctionsInterrupt) return "the running session ends first (correctionsInterrupt is false)";
  const correcting = running.find((task) => task.attempts.at(-1).correction !== undefined);
  if (correcting !== undefined) return `the session of ${correcting.id} for ${correcting.attempts.at(-1).correction} ends first`;
  const interrupted = running.find((task) => mustFinishFirst(task.attempts));
  return interrupted === undefined ? null : `${interrupted.id} was interrupted twice in a row: it finishes first`;
};

const SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** ROL-R16: the CLI's id of a session, from its log: what `claude --resume` takes; undefined when the log has none. */
export const sessionIdOf = (logText) => eventsOf(logText).findLast((event) => SESSION_ID.test(event.session_id))?.session_id;

/** ROL-R16: the id of the session an interrupted task goes on in; undefined when it takes a new one. */
export const resumableSession = (task) => (isInterrupted(task) ? task.attempts.at(-1).sessionId : undefined);

/** ROL-R16: why a session started to go on in an earlier one didn't, from its log, or null when it had a turn. */
export const resumeProblem = (logText) => {
  const events = eventsOf(logText);
  if (events.some((event) => event.type === "assistant")) return null;
  const said = events.findLast((event) => event.type === "result")?.errors?.[0];
  return `its session could not be resumed: ${typeof said === "string" ? said.split("\n")[0].slice(0, 200) : "it ended without a turn"}`;
};

/**
 * ROL-R16: `judged` (judgeAttempt's answer, null while it runs) for an attempt that goes on in an interrupted session: a
 * session that couldn't be resumed did nothing, so it isn't a failure, and the next attempt is a new one.
 */
export const judgeResumed = (judged, { attempt, alive, logText }) => {
  const problem = attempt.continues && !alive && judged?.result === "failed" ? resumeProblem(logText) : null;
  return problem === null ? judged : { result: "interrupted", reason: problem, notResumed: true };
};

/**
 * ROL-R16, CHK-R9: the logs the last attempt is judged by: its own, after those of the attempts whose session it goes on
 * in. A new attempt, from the kept work or after a failure, is judged alone.
 */
export const logsJudgedTogether = (attempts) => {
  const last = attempts.at(-1);
  const isSameSession = (attempt) => attempt === last || (last.continues !== undefined && attempt.sessionId === last.continues);
  return attempts.filter(isSameSession).map((attempt) => attempt.session);
};

/**
 * ROL-R16, ROL-D18: what a resumed session is told: it holds its first prompt and all it did, so only what happened
 * meanwhile. `merged`: the base merged into its branch since; `conflict` and `fold`: as a retry's prompt has them.
 */
export const resumePrompt = ({ item, outcomePath, merged, conflict, fold = "" }) =>
  [
    `The director's loop interrupted you so that a correction the user asked for, on another branch, could run. It is done: go on with your task, ${item.id}, from where you were, under the same rules.`,
    `Your work is on ${item.branch}, checked out again; what you had not committed was kept in a commit on it. The commands and agents that were running have ended: nobody refused them, start again those you still need. The reviews that had finished still count, unless you change what they read.`,
    merged ? `The mailbox's ${merged} had moved: it was merged into ${item.branch}.` : "",
    conflict ? conflictText(conflict, item.branch) : "",
    fold,
    `An answer you had already written was set aside. Before you end, write ${outcomePath} as your first prompt says: {"outcome": "done", …} or {"outcome": "blocked", …}.`,
  ]
    .filter(Boolean)
    .join("\n\n");
