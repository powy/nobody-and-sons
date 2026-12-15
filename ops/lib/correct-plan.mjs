// FLW-S5: nbs correct, a review remark (or a blocked task's answer) written into the director's folder in the VM
// (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R7, R13, FLW-D19, FLW-D20, contract "nbs correct and the
// review report (S5)"). Pure: the text's checks, the file's name, the script run in the VM, what is said.

const NOT_BUILT = "FLW-S5: not built yet";

/** FLW-D20: the largest remark written, in bytes (the text goes inside the SSH script). */
export const CORRECTION_MAX = 64 * 1024;

/** FLW-R7: a task id as the roadmap's: lowercase letters and digits, single dashes, at most 63. */
export const isTaskId = (_text) => {
  throw new Error(NOT_BUILT);
};

/** FLW-D19: the correction's file name, from the host's clock: `<YYYYMMDDTHHMMSSZ>-<id>.md` (UTC). */
export const correctionFileName = (_now, _id) => {
  throw new Error(NOT_BUILT);
};

/** FLW-R7: why the remark (a Buffer) can't be written: empty, too big, not UTF-8; null when it can. */
export const correctionTextProblem = (_bytes) => {
  throw new Error(NOT_BUILT);
};

/** Exit statuses of the write script, besides 0 (written) and others (a failure, its stderr said). */
export const NO_TASK = 3;
export const NAME_TAKEN = 4;

/**
 * FLW-R7, FLW-D20: the shell script run as agent in the VM: exits NO_TASK without the task's state file, writes the
 * text whole in a dot file of corrections/ (umask 077) and links it to its name (never over one there: NAME_TAKEN),
 * then prints the task's state file. `folder` (the director's folder) is for tests only.
 */
export const writeCorrectionScript = (_project, { id: _id, name: _name, bytes: _bytes }, _folder) => {
  throw new Error(NOT_BUILT);
};

/**
 * FLW-R7: what is said once written, from the name and the task's state file as the script printed it (its text, or
 * unreadable: the state is then unknown).
 */
export const correctionWritten = (_name, _id, _taskText) => {
  throw new Error(NOT_BUILT);
};
