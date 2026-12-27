// ROL-R16 (ROL-S24, spec docs/specs/ROL-builder-and-corrector.md): a correction interrupts the running task, which goes
// on afterwards from where it was. Pure: the loop ends and starts the sessions, and reads their logs.

/** ROL-R16: an item is interrupted at most this many times in a row, then it finishes first. */
const MAX_IN_A_ROW = 2;

/** ROL-R16: whether the task waits after a correction interrupted it: it goes on before anything else of the roadmap. */
export const isInterrupted = (task) => task?.state === "waiting" && task.attempts.at(-1)?.result === "interrupted";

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
