// The checks record the loop writes when it pushes a task's branch (spec docs/specs/REV-continuous-review.md, REV-R3;
// format: PRM-R5, docs/specs/PRM-pr-and-meetings.md): the host's review job reads it from the director's folder after
// the hourly copy. The loop pushes only after its check passed, or with no check set: a record is always a pass. Pure.

/**
 * REV-R3: the record of a pushed tip: its check command as its kind (the command has no other name), or `none` when
 * the project sets none (the report then says no checks ran); the check's log, where it ran in the VM.
 */
export const checksRecord = ({ sha, checkCommand, at, log }) => ({
  sha,
  result: "pass",
  kind: checkCommand === null ? "none" : checkCommand,
  at: at.toISOString(),
  log: checkCommand === null ? "" : log,
});

/** PRM-R5: the record as written: JSON, one file. */
export const checksRecordText = (record) => `${JSON.stringify(record, null, 2)}\n`;

/** PRM-R5: where a branch's record goes in the director's folder: checks/<type>/<slug>.json, as the host reads it. */
export const checksRecordPath = (branch) => `checks/${branch}.json`;
