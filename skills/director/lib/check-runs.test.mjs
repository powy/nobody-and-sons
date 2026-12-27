// The full checks run beside one another (DIR-R16, DIR-D25): when they show that the builders' proof no longer holds. Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { contendedFailure, ranBeside } from "./check-runs.mjs";

const HASH = "h1";
const run = (id, startedAt, endedAt, result, more = {}) => ({ id, commit: "c1", commandHash: HASH, startedAt, endedAt, result, ...more });
const found = (runs, since = 0) => contendedFailure(runs, { since, commandHash: HASH })?.id;
const other = run("other", 5, 50, "pass", { commit: "c2" });

test("DIR-R16: a check that failed beside another and passed alone on the same commit withdraws the proof", () => {
  assert.equal(found([run("failed", 10, 40, "fail"), other, run("again", 60, 90, "pass")]), "failed");
});

test("DIR-R16: nothing is concluded without a pass alone, on the same commit, after the failure", () => {
  const failed = run("failed", 10, 40, "fail");
  assert.equal(found([failed, other]), undefined, "not run again");
  assert.equal(found([failed, other, run("again", 60, 90, "fail")]), undefined, "it fails alone too");
  assert.equal(found([failed, other, run("again", 60, 90, "pass", { commit: "c3" })]), undefined, "another commit");
  assert.equal(found([failed, other, run("again", 45, 90, "pass")]), undefined, "the other one still ran at its start");
  assert.equal(found([failed, other, run("again", 60, 90, "pass"), run("running", 80, undefined, undefined, { commit: "c4" })]), undefined, "one still running beside it");
  assert.equal(found([run("before", 1, 4, "pass"), failed, other]), undefined, "a pass before the failure");
});

test("DIR-R16: a failure alone is the code's or a flaky test's: the proof stays", () => {
  assert.equal(found([run("failed", 10, 40, "fail"), run("later", 41, 50, "pass", { commit: "c2" }), run("again", 60, 90, "pass")]), undefined);
});

test("DIR-R16: runs from before the proof, of another command, or without a verdict say nothing of it", () => {
  const runs = [run("failed", 10, 40, "fail"), other, run("again", 60, 90, "pass")];
  assert.equal(found(runs, 11), undefined);
  assert.equal(found(runs.map((one) => ({ ...one, commandHash: "h2" }))), undefined);
  assert.equal(found(runs.map((one) => ({ ...one, result: one.id === "failed" ? null : one.result }))), undefined, "ended by its environment");
});

test("DIR-R16: a run is beside another when their times overlap, one still running included", () => {
  const one = run("one", 10, 40, "fail");
  assert.equal(ranBeside(one, [one]), false);
  assert.equal(ranBeside(one, [one, run("two", 40, 60, "pass")]), false);
  assert.equal(ranBeside(one, [one, run("two", 39, 60, "pass")]), true);
  assert.equal(ranBeside(one, [one, run("two", 1, undefined, undefined)]), true);
});
