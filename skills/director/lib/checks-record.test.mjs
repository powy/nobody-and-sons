// Unit tests of the checks record the loop writes at each push (spec docs/specs/REV-continuous-review.md, REV-R3;
// format: PRM-R5, read on the host by ops/lib/review-report-plan.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checksRecord, checksRecordPath, checksRecordText, recordLevel } from "./checks-record.mjs";
import { parseChecksRecord } from "../../../ops/lib/review-report-plan.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const AT = new Date("2026-12-09T15:00:00Z");
const LOG = "/home/agent/.agent-workflow/logs/shop/director/sessions/s1.check.log";

test("REV-R3: a pass with a check command: the pushed tip, pass, the command as its kind, the time, the check's log", () => {
  const record = checksRecord({ sha: SHA, checkCommand: "npm test", at: AT, log: LOG });
  assert.deepEqual(record, { sha: SHA, result: "pass", kind: "npm test", level: "light", at: "2026-12-09T15:00:00.000Z", log: LOG });
});

test("CHK-R6: a record names the level that passed; a full fail is recordable; a missing level reads as light", () => {
  assert.equal(checksRecord({ sha: SHA, checkCommand: "npm run all", at: AT, log: LOG, level: "full" }).level, "full");
  assert.equal(checksRecord({ sha: SHA, checkCommand: "npm run all", at: AT, log: LOG, level: "full", result: "fail" }).result, "fail");
  assert.equal(recordLevel({ sha: SHA }), "light");
  assert.equal(recordLevel(undefined), "light");
  assert.equal(recordLevel({ level: "full" }), "full");
  assert.equal(recordLevel({ level: "heavy" }), "light");
});

test("REV-R3: no check command: kind none, no log (the report says no checks ran)", () => {
  assert.deepEqual(checksRecord({ sha: SHA, checkCommand: null, at: AT, log: LOG }), { sha: SHA, result: "pass", kind: "none", level: "light", at: "2026-12-09T15:00:00.000Z", log: "" });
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

test("CHK-D6: a record says a reused pass in its note, which the host's reader leaves out; without one, no field", () => {
  const fields = { sha: SHA, checkCommand: "npm run all", at: AT, log: LOG, level: "full" };
  const note = "full check: reused the pass of 2026-12-09T14:00:00.000Z";
  const record = checksRecord({ ...fields, note });
  assert.equal(record.note, note);
  assert.deepEqual(parseChecksRecord(checksRecordText(record)), checksRecord(fields));
  assert.equal(Object.hasOwn(checksRecord(fields), "note"), false);
});
