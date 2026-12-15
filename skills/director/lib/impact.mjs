// FLW-S6: the impact sessions (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R11, R12, FLW-D21). After a
// correction is pushed, each done branch built on the corrected one is checked by a session on the upkeep role's model:
// does its own work need the same change? Pure: the loop runs git, the gate, claude, the check and the push.

const NOT_BUILT = "FLW-S6: not built yet";

/**
 * FLW-R11, FLW-D21: the tasks that get an impact once a correction of `corrected` ended done with `to` pushed (`from`:
 * its tip before): every done, unmerged task whose chain of recorded bases reaches its branch, each with
 * `impact` {state "due", corrections: [{task, file, from, to}], at}; an impact already due gets the entry added.
 * Returns the tasks changed (none when nothing is built on it).
 */
export const impactsDue = (_tasks, _correction, _merged) => {
  throw new Error(NOT_BUILT);
};

/**
 * FLW-R11, FLW-D21: the task whose impact session starts next, if any: in `order` (followOrder: bases first), the first
 * with an impact due, unmerged, for which `ready(task)` (its mailbox tip holds its base's and each entry's `to`), and
 * whose bases have no impact due or running and no upkeep due.
 */
export const nextImpact = (_tasks, { order: _order, merged: _merged, ready: _ready }) => {
  throw new Error(NOT_BUILT);
};

/** FLW-R11: the task once its impact session started: `impact` running, as an upkeep's (session, pid, identity, startedAt, returnTo). */
export const impactStarted = (_task, { now: _now, session: _session, pid: _pid, identity: _identity = {}, returnTo: _returnTo }) => {
  throw new Error(NOT_BUILT);
};

/** FLW-R11: how the running impact session stands, as DIR-R11 judges an attempt: null while it lives; else {result, reason, question?}. */
export const judgeImpact = (_state) => {
  throw new Error(NOT_BUILT);
};

/** FLW-R11: the impact session's answer's file name, in tasks/: an `*.outcome.json` (the task readers skip it). */
export const impactAnswerName = (_id) => {
  throw new Error(NOT_BUILT);
};

/** FLW-R11: why what the session left can't be pushed, or null: a merge in progress, changes not committed, the branch's tip lost. */
export const impactProblem = (_facts) => {
  throw new Error(NOT_BUILT);
};

/**
 * FLW-R11, R12: the task once its impact session ended with `result` (changed, unchanged, blocked, failed, merged):
 * `impact` gone, the session added to `impacts`; changed: `tip` and `workTip` the pushed one. stopped and quota leave
 * it due (the session's fields gone).
 */
export const impactEnded = (_task, { now: _now, result: _result, summary: _summary, question: _question, pushed: _pushed }) => {
  throw new Error(NOT_BUILT);
};

/** FLW-R12: the corrected task with the impact's result added to its record of `file`: `propagated` gets {task, result, summary, question?, tip?}. */
export const propagationRecorded = (_corrected, { file: _file, task: _task, result: _result, summary: _summary, question: _question, tip: _tip }) => {
  throw new Error(NOT_BUILT);
};

/** FLW-R11: the impact session's prompt: per correction, its remark's path and its diff's command; check this branch for the same change, only that; how to answer. */
export const impactPrompt = (_input) => {
  throw new Error(NOT_BUILT);
};
