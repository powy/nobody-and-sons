// Unit tests of the full check's passes a session leaves for the loop (spec docs/specs/CHK-full-checks.md, CHK-R4, CHK-D6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPassPath, checkPassText, isCheckPassName, PASS_LIFETIME_MS, reusablePassTime, reuseNote } from "./check-passes.mjs";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "f".repeat(40);
const COMMAND = "npm run full";
const AT = new Date("2026-12-26T10:00:00.000Z");
const later = (ms) => new Date(AT.getTime() + ms);
const text = checkPassText({ commit: COMMIT, command: COMMAND, at: AT, durationMs: 1_234_567 });
const wanted = { commit: COMMIT, command: COMMAND, now: later(60_000) };

test("CHK-D6: a pass is reused for its commit and its command: the time it was recorded", () => {
  assert.equal(reusablePassTime(text, wanted), "2026-12-26T10:00:00.000Z");
  assert.equal(reuseNote("2026-12-26T10:00:00.000Z"), "full check: reused the pass of 2026-12-26T10:00:00.000Z");
});

test("CHK-D6: a pass recorded for another commit is not reused, whatever the name of its file", () => {
  assert.equal(reusablePassTime(text, { ...wanted, commit: OTHER }), null);
});

test("CHK-D6: a pass of another command is not reused, a space of difference included", () => {
  assert.equal(reusablePassTime(text, { ...wanted, command: "npm run light" }), null);
  assert.equal(reusablePassTime(text, { ...wanted, command: `${COMMAND} ` }), null);
});

test("CHK-D6: a pass is reused for less than a day, and never when it is dated later than now", () => {
  assert.equal(PASS_LIFETIME_MS, 24 * 3_600_000);
  assert.notEqual(reusablePassTime(text, { ...wanted, now: later(PASS_LIFETIME_MS - 1) }), null);
  assert.equal(reusablePassTime(text, { ...wanted, now: later(PASS_LIFETIME_MS) }), null);
  assert.equal(reusablePassTime(text, { ...wanted, now: later(-1) }), null);
});

test("CHK-D6: no file, or one that can't be read as a pass, is no pass", () => {
  const pass = JSON.parse(text);
  for (const bad of [undefined, "", "{ half", "null", "[]", "3", JSON.stringify({ ...pass, at: "yesterday" }), JSON.stringify({ ...pass, at: undefined }), JSON.stringify({ ...pass, commandHash: undefined })]) {
    assert.equal(reusablePassTime(bad, wanted), null, String(bad));
  }
});

test("CHK-D6: the record holds the commit, a hash of the command (never its text), when, and how long in seconds", () => {
  const pass = JSON.parse(text);
  assert.deepEqual(Object.keys(pass), ["commit", "commandHash", "at", "seconds"]);
  assert.match(pass.commandHash, /^[0-9a-f]{64}$/);
  assert.deepEqual([pass.commit, pass.at, pass.seconds], [COMMIT, "2026-12-26T10:00:00.000Z", 1235]);
  assert.ok(text.endsWith("\n"));
});

test("CHK-D6: a pass's file is check-passes/<commit>.json; only such names are the loop's to remove", () => {
  assert.equal(checkPassPath(COMMIT), `check-passes/${COMMIT}.json`);
  assert.equal(isCheckPassName(`${COMMIT}.json`), true);
  for (const name of ["notes.md", "abc.json", `${COMMIT}.json.tmp`]) assert.equal(isCheckPassName(name), false, name);
});
