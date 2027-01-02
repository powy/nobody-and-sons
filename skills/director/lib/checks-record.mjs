// The checks record the loop writes when it pushes a task's branch (spec docs/specs/REV-continuous-review.md, REV-R3;
// format: PRM-R5, docs/specs/PRM-pr-and-meetings.md): the host's review job reads it from the director's folder after
// the hourly copy. The loop pushes only after its check passed, or with no check set: a pushed tip's record is a pass;
// a full check of a pushed tip (CHK-R6) may also record a fail. Pure.

/**
 * REV-R3: the record of a pushed tip: its check command as its kind (the command has no other name), or `none` when
 * the project sets none (the report then says no checks ran); the check's log, where it ran in the VM.
 * CHK-R6: `level`, the check that ran ("light" by default, as a record without the field reads); `result`, "pass" by
 * default ("fail" only for a full check of a tip already pushed).
 * CHK-D6, D7, D8: `note`, what else to know of the check (a pass reused or given by a branch above, a second run's
 * result, a full check still to run); the field is there only when given.
 */
export const checksRecord = ({ sha, checkCommand, at, log, level = "light", result = "pass", note }) => ({
  sha,
  result,
  kind: checkCommand === null ? "none" : checkCommand,
  level,
  at: at.toISOString(),
  log: checkCommand === null ? "" : log,
  ...(note === undefined ? {} : { note }),
});

/** PRM-R5: the record as written: JSON, one file. */
export const checksRecordText = (record) => `${JSON.stringify(record, null, 2)}\n`;

/** PRM-R5: where a branch's record goes in the director's folder: checks/<type>/<slug>.json, as the host reads it. */
export const checksRecordPath = (branch) => `checks/${branch}.json`;

/**
 * CHK-R6: a record's level: a record without the field (or a record that can't be read) is a light one. CHK-D13: "documents",
 * the light check of a branch that changes only documents, which needs no full one.
 */
export const recordLevel = (record) => (["full", "documents"].includes(record?.level) ? record.level : "light");
