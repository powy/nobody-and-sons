import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChecksRecord } from "./checks-record-io.ts";
import { branchChecks, checksText, copyAgeText, secondsSince, unprovenLines } from "./pr-checks-plan.ts";
import { parseChecksRecord } from "./review-report-plan.mjs";

// SND-R3: what a branch's checks record proves for its tip, its age, the state copy's, and what the approval names.

const TIP = "3f2c1d0".padEnd(40, "0");
const OLDER = "9a0b7e4".padEnd(40, "1");
const NOW = "2026-12-24T10:00:00.000Z";
const AT = "2026-12-24T09:48:00Z";

/** What a record of these fields, read from its file's text, says of TIP. */
const judged = (fields: Record<string, unknown>) =>
  branchChecks(parseChecksRecord(JSON.stringify({ sha: TIP, result: "pass", kind: "full", level: "full", at: AT, log: "", ...fields })) as ChecksRecord | { error: string }, TIP, NOW);

test("SND-R3: a record against a tip: full pass, older tip, light check only, failed", () => {
  const cases: Array<[Record<string, unknown>, string, string]> = [
    [{}, "full-pass", "full check passed at this tip (12 min ago)"],
    [{ sha: OLDER }, "older-tip", "passed at an older tip (12 min ago)"],
    [{ sha: OLDER, level: "light" }, "older-tip", "passed at an older tip (12 min ago)"],
    [{ level: "light" }, "light-only", "light check only (12 min ago)"],
    // CHK-R6: a record written before the levels.
    [{ level: undefined }, "light-only", "light check only (12 min ago)"],
    // CHK-D13: documents only, no full check is needed: as good as its pass.
    [{ level: "documents" }, "full-pass", "full check: not needed, documents only (12 min ago)"],
    [{ level: "documents", sha: OLDER }, "older-tip", "passed at an older tip (12 min ago)"],
    [{ level: "documents", result: "fail" }, "failed", "failed (12 min ago)"],
    [{ result: "fail" }, "failed", "failed (12 min ago)"],
    [{ result: "fail", sha: OLDER }, "failed", "failed (12 min ago)"],
    [{ result: "fail", kind: "none" }, "failed", "failed (12 min ago)"],
  ];
  for (const [fields, state, text] of cases) {
    const checks = judged(fields);
    assert.deepEqual([checks.state, checks.at, checksText(checks)], [state, AT, text], JSON.stringify(fields));
  }
});

test("SND-R3: no record: a missing one, a malformed one, one that can't be read, one of a project without a check", () => {
  const textOf = (checks: ReturnType<typeof branchChecks>): string => {
    assert.deepEqual([checks.state, checks.at], ["none", null]);
    return checksText(checks);
  };
  assert.equal(textOf(branchChecks(null, TIP, NOW)), "no record");
  assert.equal(textOf(branchChecks({ error: "record unreadable: too big" }, TIP, NOW)), "no record (record unreadable: too big)");
  assert.equal(textOf(branchChecks(parseChecksRecord("{") as { error: string }, TIP, NOW)), "no record (record unreadable: not JSON)");
  assert.equal(textOf(judged({ sha: "main" })), "no record (record unreadable: sha is not a full commit id)");
  assert.equal(textOf(judged({ kind: "none" })), "no check is set");
});

test("SND-R3: a record's age in minutes, hours, days; a time that is none, or is ahead of this host's, is said", () => {
  const ageOf = (at: unknown): string => checksText(judged({ at }));
  assert.match(ageOf("2026-12-24T09:59:30Z"), /\(0 min ago\)$/);
  assert.match(ageOf("2026-12-24T08:00:00Z"), /\(2 h ago\)$/);
  assert.match(ageOf("2026-12-24T07:55:00.123Z"), /\(2 h 4 min ago\)$/);
  assert.match(ageOf("2026-12-22T07:00:00Z"), /\(2 d 3 h ago\)$/);
  assert.match(ageOf("2026-12-24T11:00:00Z"), /\(dated ahead of this host's clock\)$/);
  for (const at of [undefined, "", "yesterday", "1", "2026-13-45T99:00:00Z", "2026-12-24T09:48:00Z\nready"]) {
    const checks = judged({ at });
    assert.equal(checks.state, "full-pass");
    assert.equal(checks.at, null, "a text that is no time is never passed on as one");
    assert.equal(checksText(checks), "full check passed at this tip (time unknown)");
  }
});

test("SND-R3, SND-Q4: the state copy's age is said; past one hour, that it is stale; unknown without its date", () => {
  assert.equal(copyAgeText(secondsSince("2026-12-24T09:55:00.000Z", NOW)), "the state copy is 5 min old");
  assert.equal(copyAgeText(3600), "the state copy is 1 h old");
  assert.equal(copyAgeText(3601), "the state copy is 1 h old: stale");
  assert.equal(copyAgeText(4800), "the state copy is 1 h 20 min old: stale");
  assert.equal(copyAgeText(secondsSince(null, NOW)), "the state copy's age is not known");
});

test("SND-R3: the approval names every branch without a full pass at its tip, and no other, with the copy's age", () => {
  const checks = new Map([
    ["feat/full", judged({})],
    ["feat/older", judged({ sha: OLDER })],
    ["feat/light", judged({ level: "light" })],
    ["feat/failed", judged({ result: "fail" })],
    ["feat/none", branchChecks(null, TIP, NOW)],
  ]);
  assert.deepEqual(unprovenLines(["feat/none", "feat/full", "feat/older", "feat/light", "feat/failed"], { checks, copyAge: 4800 }), [
    "  sent without a full check passed at its tip (the state copy is 1 h 20 min old: stale):",
    "    feat/none: no record",
    "    feat/older: passed at an older tip (12 min ago)",
    "    feat/light: light check only (12 min ago)",
    "    feat/failed: failed (12 min ago)",
  ]);
  assert.deepEqual(unprovenLines(["feat/full"], { checks, copyAge: null }), []);
});
