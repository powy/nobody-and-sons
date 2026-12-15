// FLW-S4: corrections in the loop (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R8, R9, R10, R12, FLW-D19).
// A correction is one file in ~/director/<project>/corrections/, run as a new attempt of its task. Pure: the loop
// lists the folder, moves the files, runs the gate and the session.

const NOT_BUILT = "FLW-S4: not built yet";

/**
 * FLW-D19: a correction's file name, `<YYYYMMDDTHHMMSSZ>-<task id>.md`: { file, id, receivedAt (ISO) }, or null when it
 * isn't one (the task id as the roadmap's: lowercase letters and digits, single dashes, at most 63).
 */
export const parseCorrectionName = (_name) => {
  throw new Error(NOT_BUILT);
};

/**
 * FLW-R8, R10, FLW-Q6: what the next pending correction does, from the pending files' names (in any order), the tasks
 * by id and the merged tasks' ids: null (none pending); { file, refuse } (why it is set aside); or { file, task } (the
 * id of the task whose new attempt runs it) with `newTask` ({ id, branch, base, correctionOf }) when that task is to be
 * made: the named task is merged. Order: the oldest by stamp, then name; a pending correction of a task it stacks on
 * first.
 */
export const nextCorrection = (_args) => {
  throw new Error(NOT_BUILT);
};

/**
 * FLW-R12, FLW-Q6: the merged task once a new task runs its correction: its `corrections` list names the file, when it
 * was received and the new task (`task`).
 */
export const correctionMoved = (_task, { file: _file, receivedAt: _receivedAt, task: _newTask }) => {
  throw new Error(NOT_BUILT);
};

/**
 * FLW-R12: the task once its correction ended (its attempt left it done or blocked): its `corrections` list gets
 * { file, receivedAt, startedAt, endedAt, result, summary, tip? } (`tip` when pushed).
 */
export const correctionEnded = (_task, { file: _file, receivedAt: _receivedAt, startedAt: _startedAt, now: _now, result: _result, summary: _summary, tip: _tip }) => {
  throw new Error(NOT_BUILT);
};

/**
 * FLW-R9, R10: the correction session's prompt: its rules (CORRECTION.md), the remark's path (never its text), the
 * task's branch and place, the question a blocked task asked, the merged task a new one corrects, the conflict to merge
 * first, how to answer.
 */
export const correctionPrompt = (_args) => {
  throw new Error(NOT_BUILT);
};
