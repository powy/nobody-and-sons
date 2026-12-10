// Unit tests of the checks record the loop writes at each push (spec docs/specs/REV-continuous-review.md, REV-R3;
// format: PRM-R5, read on the host by ops/lib/review-report-plan.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checksRecord, checksRecordPath, checksRecordText } from "./checks-record.mjs";
import { parseChecksRecord } from "../../../ops/lib/review-report-plan.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const AT = new Date("2026-12-09T15:00:00Z");
const LOG = "/home/agent/.agent-workflow/logs/shop/director/sessions/s1.check.log";

test("REV-R3: a pass with a check command: the pushed tip, pass, the command as its kind, the time, the check's log", () => {
  const record = checksRecord({ sha: SHA, checkCommand: "npm test", at: AT, log: LOG });
  assert.deepEqual(record, { sha: SHA, result: "pass", kind: "npm test", at: "2026-12-09T15:00:00.000Z", log: LOG });
});

test("REV-R3: no check command: kind none, no log (the report says no checks ran)", () => {
  assert.deepEqual(checksRecord({ sha: SHA, checkCommand: null, at: AT, log: LOG }), { sha: SHA, result: "pass", kind: "none", at: "2026-12-09T15:00:00.000Z", log: "" });
});

test("PRM-R5, REV-R3: the record as written is the one the host reads, whole", () => {
  for (const checkCommand of ["npm test", null]) {
    const record = checksRecord({ sha: SHA, checkCommand, at: AT, log: LOG });
    const text = checksRecordText(record);
    assert.ok(text.endsWith("\n"));
    assert.deepEqual(parseChecksRecord(text), record);
  }
});

test("PRM-R5: a branch's record is checks/<type>/<slug>.json in the director's folder, where the host looks", () => {
  assert.equal(checksRecordPath("feat/login"), "checks/feat/login.json");
  assert.equal(checksRecordPath("fix/a.b-c"), "checks/fix/a.b-c.json");
});
