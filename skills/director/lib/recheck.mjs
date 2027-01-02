// ROL-S5 (ROL-R7, ROL-D26, spec docs/specs/ROL-builder-and-corrector.md): a branch blocked only by its full check is checked
// again, without a session, when its base moved. Pure: the loop merges the base, runs the check and pushes.
import { parseCorrectionName } from "./corrections.mjs";
import { followBase } from "./follow.mjs";
import { RECHECKED } from "./full-check.mjs";
import { tasksBelow } from "./stack-walk.mjs";
import { endAttempt } from "./tasks.mjs";

/** ROL-R7: whether the task is blocked by its full check, and by nothing else. */
export const isBlockedByCheck = (task) => task.state === "blocked" && task.attempts.at(-1)?.failedOn === "check" && task.attempts.at(-1).checked !== undefined;

/** The base's tip the task is to be checked again with, { base, baseTip }, or null. Arguments as nextRecheck's. */
const movedBase = (task, { tasks, merged, tips, contains, localTip, isInMain }) => {
  if (!isBlockedByCheck(task)) return null;
  const { checked } = task.attempts.at(-1);
  const base = followBase(task, tasks, merged);
  const baseTip = tips.get(base);
  if (baseTip === undefined || baseTip === checked.baseTip || contains(baseTip, checked.tip)) return null;
  // A commit made on the branch since was neither reviewed nor checked; a merged branch takes no more pushes.
  return localTip(task.branch) === checked.tip && !isInMain(task) ? { base, baseTip } : null;
};

/**
 * ROL-R7: the next task to check again, { id, base, baseTip }, or null: one blocked by its check whose base's tip is another
 * than the one it was last checked with; one built on no other due first. Not one whose answer waits in `names` (the
 * pending corrections' files): its session checks it. `tips`: branch → its tip in the mailbox; `contains(lower, upper)`: whether
 * a commit holds another; `localTip(branch)`: the local branch's tip; `isInMain(task)`: whether main holds its pushed work.
 */
export const nextRecheck = (view) => {
  const { tasks, merged, names } = view;
  const answered = new Set(names.map((name) => parseCorrectionName(name)?.id));
  const due = Object.values(tasks)
    .filter((task) => !answered.has(task.id))
    .map((task) => ({ id: task.id, moved: movedBase(task, view) }))
    .filter(({ moved }) => moved !== null);
  const isBelowDue = ({ id }) => tasksBelow(tasks[id], { tasks, merged }).some((under) => due.some((other) => other.id === under.id));
  const next = due.find((each) => !isBelowDue(each));
  return next === undefined ? null : { id: next.id, ...next.moved };
};

const SHORT = 12;
const atTip = ({ base, baseTip }) => `(${base} at ${baseTip.slice(0, SHORT)})`;
/** ROL-R7: what the record and the review copy say of a re-check that passed. */
const recheckedText = (moved) => `${RECHECKED} ${atTip(moved)}`;

/** ROL-R7: the checks record's note of a re-check that passed; `note`: the check's own, when it has one (a flaky pass, CHK-D7). */
export const recheckedNote = (moved, note) => (note === undefined ? `full check: passed, ${recheckedText(moved)}` : `full check: ${recheckedText(moved)}: ${note.replace(/^(full|light) check: /, "")}`);

/**
 * ROL-R7: the task once its re-check with `baseTip` ended, from `startedAt` to `now`: recorded as an attempt without a session of
 * its own (it names the one whose work was checked), in the place of an earlier re-check, so that the file doesn't grow with each
 * move. `result`: done; failed: still blocked by its check, until the base moves again, whatever `maxAttempts` is now; or
 * blocked, on `question`: never checked again. `reason`, `check`: as endAttempt's.
 */
export const recheckEnded = (task, { startedAt, now, base, baseTip, result, reason, question, check }) => {
  const last = task.attempts.at(-1);
  const { session, correction, checked } = last;
  const attempts = last.recheck ? task.attempts.slice(0, -1) : task.attempts;
  const opened = { startedAt: startedAt.toISOString(), session, recheck: true, ...(correction ? { correction } : {}) };
  const moved = { base, baseTip };
  const ended =
    result === "done"
      ? { reason: recheckedText(moved), reviewTime: checked.reviewTime }
      : { reason: `checked again after its base moved ${atTip(moved)}: ${reason}`, question, check, checked: { ...checked, baseTip }, failedOn: result === "failed" ? "check" : "question" };
  return endAttempt({ ...task, attempts: [...attempts, opened] }, { now, result, ...ended }, 0);
};
