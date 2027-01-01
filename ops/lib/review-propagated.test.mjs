// FLW-S6 (FLW-R12): the branches a correction was propagated to, read from the task file and listed once in the review
// report's corrections.
import { test } from "node:test";
import assert from "node:assert/strict";
import { correctionKeys, correctionLines, listedCorrectionKeys } from "./review-report-plan.mjs";
import { parseTaskState } from "./review-plan.ts";

const FILE = "20261216T090000Z-a.md";
const P = "e".repeat(40);
const record = (propagated) => ({ file: FILE, receivedAt: "2026-12-16T09:00:00.000Z", endedAt: "2026-12-16T09:30:00.000Z", result: "done", summary: "renamed", propagated });
const corrected = (propagated) => parseTaskState(JSON.stringify({ id: "a", branch: "feat/a", state: "done", attempts: [], corrections: [record(propagated)] }));

test("FLW-R12: a correction's record keeps its propagated entries (a roadmap id each, text fields only); none: left out", () => {
  const [kept] = corrected([{ task: "b", result: "unchanged", summary: "nothing here", extra: 1 }, { task: "<x>", result: "changed" }, { result: "changed" }, "junk", { task: "c", result: "changed", summary: "renamed too", tip: P }]).corrections;
  assert.deepEqual(kept.propagated, [{ task: "b", result: "unchanged", summary: "nothing here" }, { task: "c", result: "changed", summary: "renamed too", tip: P }]);
  assert.equal("propagated" in corrected([]).corrections[0], false);
  assert.equal("propagated" in corrected("x").corrections[0], false);
});

test("ROL-R10: an impact ended without a session has its line in the report, with why", () => {
  const ended = [{ task: "b", result: "failed", summary: "feat/b can't follow feat/a: it conflicts" }, { task: "c", result: "merged", summary: "its base was merged without it" }];
  assert.deepEqual(correctionLines([corrected(ended)], [`a ${FILE}`]), [`- b: impact of a's ${FILE}: failed: feat/b can't follow feat/a: it conflicts`, `- c: impact of a's ${FILE}: merged: its base was merged without it`]);
});

test("FLW-R12: each propagation is one line of the corrections, after its correction's, listed once with its own key", () => {
  const tasks = [corrected([{ task: "b", result: "unchanged", summary: "nothing here" }, { task: "c", result: "changed", summary: "renamed too", tip: P }, { task: "d", result: "blocked", summary: "two ways", question: "Rename here too?" }])];
  assert.deepEqual(correctionKeys(tasks), [`a ${FILE}`, `a ${FILE} b`, `a ${FILE} c`, `a ${FILE} d`]);
  assert.deepEqual(correctionLines(tasks, null), [
    `- a: ${FILE} done: renamed`,
    `- b: impact of a's ${FILE}: unchanged: nothing here`,
    `- c: impact of a's ${FILE}: changed: renamed too (tip eeeeeeeeeeee)`,
    `- d: impact of a's ${FILE}: blocked: two ways; Rename here too?`,
  ]);
  // The correction was listed by an earlier report, before its propagation ended: only the propagation is new.
  assert.deepEqual(correctionLines(tasks, [`a ${FILE}`, `a ${FILE} b`]), [`- c: impact of a's ${FILE}: changed: renamed too (tip eeeeeeeeeeee)`, `- d: impact of a's ${FILE}: blocked: two ways; Rename here too?`]);
  assert.deepEqual(listedCorrectionKeys(tasks, [`a ${FILE}`]).sort(), correctionKeys(tasks).sort());
});
