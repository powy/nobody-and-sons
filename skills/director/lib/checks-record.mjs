// The checks record the loop writes when it pushes a task's branch (spec docs/specs/REV-continuous-review.md, REV-R3;
// format: PRM-R5, docs/specs/PRM-pr-and-meetings.md): the host's review job reads it from the director's folder after
// the hourly copy. The loop pushes only after its check passed, or with no check set: a pushed tip's record is a pass;
// a full check of a pushed tip (CHK-R6) may also record a fail. Pure.

/**
 * REV-R3: the record of a pushed tip: its check command as its kind (the command has no other name), or `none` when
 * the project sets none (the report then says no checks ran); the check's log, where it ran in the VM.
 * CHK-R6: `level`, the check that ran ("light" by default, as a record without the field reads); `result`, "pass" by
 * default ("fail" only for a full check of a tip already pushed).
 * CHK-D6, CHK-D7: `note`, what else to know of the check (a pass reused, or a second run's result); the field is there only when given.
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

/** CHK-R6: a record's level: a record without the field (or a record that can't be read) is a light one. */
export const recordLevel = (record) => (record?.level === "full" ? "full" : "light");

/**
 * CHK-R6, CHK-Q3: the next done branch whose current tip has no full check on record, in the given order (review
 * order: bases first): its id, or undefined. A branch with an upkeep or impact session due or running waits for it; a
 * tip the mailbox doesn't show is left; a full check that failed (a "fail" record for that tip) isn't run again until
 * the tip moves.
 * @param {{order: string[], tasks: object, records: Map<string, object|undefined>, tips: Map<string, string>}} facts
 */
export const nextFullCheck = ({ order, tasks, records, tips }) =>
  order.find((id) => {
    const task = tasks[id];
    const tip = tips.get(task.branch);
    if (tip === undefined || task.upkeep?.state === "due" || task.upkeep?.state === "running") return false;
    if (task.impact?.state === "due" || task.impact?.state === "running") return false;
    const record = records.get(task.branch);
    return !(record?.sha === tip && recordLevel(record) === "full");
  });
