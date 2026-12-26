// Unit tests of the one full check of a refreshed stack (spec docs/specs/CHK-full-checks.md, CHK-R6, CHK-D8).
import { test } from "node:test";
import assert from "node:assert/strict";
import { coveredBy, fullVerdict, stackPlan, stacksOf, stackToCheck, stackWaits } from "./stack-check.mjs";

const done = (id, extra = {}) => ({ id, branch: `feat/${id}`, state: "done", ...extra });
const tasksOf = (...tasks) => Object.fromEntries(tasks.map((task) => [task.id, task]));
const tipsOf = (...ids) => new Map(ids.map((id) => [`feat/${id}`, `tip-${id}`]));
/** The stacks of these tasks, each on its `base`; `lacking`: the tips that don't hold their base's. */
const stacks = (tasks, { lacking = [], tips = tipsOf(...Object.keys(tasks)) } = {}) =>
  stacksOf({ order: Object.keys(tasks), tasks, bases: new Map(Object.values(tasks).map((task) => [task.id, task.base ?? "main"])), tips, contains: (_lower, upper) => !lacking.includes(upper) });

test("CHK-D8: a stack is a top branch and those it is built on, bottom first; unrelated branches are stacks of one", () => {
  const tasks = tasksOf(done("a"), done("b", { base: "feat/a" }), done("c", { base: "feat/b" }), done("z"));
  assert.deepEqual(stacks(tasks), [["a", "b", "c"], ["z"]]);
});

test("CHK-D8: a stack that forks is one stack per top, the shared branches in each", () => {
  const tasks = tasksOf(done("a"), done("b", { base: "feat/a" }), done("c", { base: "feat/a" }));
  assert.deepEqual(stacks(tasks), [["a", "b"], ["a", "c"]]);
});

test("CHK-D8: a branch that lacks its base's tip starts a stack of its own: a check above says nothing of what is below", () => {
  const tasks = tasksOf(done("a"), done("b", { base: "feat/a" }), done("c", { base: "feat/b" }));
  assert.deepEqual(stacks(tasks, { lacking: ["tip-b"] }), [["a"], ["b", "c"]]);
});

test("CHK-D8: a branch the mailbox doesn't show is in no stack", () => {
  const tasks = tasksOf(done("a"), done("b", { base: "feat/a" }));
  assert.deepEqual(stacks(tasks, { tips: tipsOf("a") }), [["a"]]);
});

test("CHK-R6: a full record counts for its own tip only; a light one, or none, is no verdict", () => {
  const tip = "a".repeat(40);
  assert.equal(fullVerdict({ sha: tip, level: "full", result: "pass" }, tip), "pass");
  assert.equal(fullVerdict({ sha: tip, level: "full", result: "fail" }, tip), "fail");
  assert.equal(fullVerdict({ sha: tip, level: "light", result: "pass" }, tip), undefined);
  assert.equal(fullVerdict({ sha: "b".repeat(40), level: "full", result: "pass" }, tip), undefined);
  assert.equal(fullVerdict(undefined, tip), undefined);
});

test("CHK-D8: a stack waits while an upkeep or impact session is due or running on any of its branches", () => {
  const stack = ["a", "b"];
  assert.equal(stackWaits(stack, tasksOf(done("a"), done("b"))), false);
  for (const work of ["upkeep", "impact"]) {
    for (const state of ["due", "running"]) assert.equal(stackWaits(stack, tasksOf(done("a", { [work]: { state } }), done("b"))), true, `${work} ${state}`);
  }
});

const plan = (stack, verdicts) => stackPlan(stack, (id) => verdicts[id]);

test("CHK-D8: the top is checked; its pass stands for every branch below that has no verdict", () => {
  assert.deepEqual(plan(["a", "b", "c"], {}), { run: "c" });
  assert.deepEqual(plan(["a", "b", "c"], { c: "pass" }), { passed: { by: "c", ids: ["a", "b"] } });
  assert.deepEqual(plan(["a", "b", "c"], { a: "pass", b: "pass", c: "pass" }), {});
  assert.deepEqual(plan(["a"], { a: "fail" }), { fault: "a" });
});

test("CHK-D8: a pass above never replaces a branch's own failure", () => {
  assert.deepEqual(plan(["a", "b", "c"], { a: "fail", c: "pass" }), { passed: { by: "c", ids: ["b"] } });
});

test("CHK-D8: an unchecked top is checked whatever is known below it: a pass covers up to its branch, a failure doesn't stop it", () => {
  assert.deepEqual(plan(["a", "b", "c"], { b: "pass" }), { passed: { by: "b", ids: ["a"] }, run: "c" });
  assert.deepEqual(plan(["a", "b"], { a: "fail" }), { run: "b" });
});

/** The runs of a stack of `size` whose branches fail from `fault` up, until nothing is left to run; and the last plan. */
const traced = (size, fault) => {
  const stack = Array.from({ length: size }, (_, index) => index);
  const follow = (verdicts, runs) => {
    const next = plan(stack, verdicts);
    return next.run === undefined ? { runs, next } : follow({ ...verdicts, [next.run]: next.run >= fault ? "fail" : "pass" }, [...runs, next.run]);
  };
  return follow({}, []);
};

test("CHK-D8: a failure on the top is traced by halves to the lowest branch that fails: a stack of eight costs at most three more runs", () => {
  for (let fault = 0; fault < 8; fault += 1) {
    const { runs, next } = traced(8, fault);
    assert.equal(runs[0], 7, "the top first");
    assert.ok(runs.length <= 4, `fault ${fault}: ${runs}`);
    assert.equal(new Set(runs).size, runs.length, "no branch checked twice");
    assert.equal(next.fault, fault);
  }
});

test("CHK-D8: once the lowest failure is known, the branches above it that weren't run fail by it, those below pass", () => {
  assert.deepEqual(plan(["a", "b", "c", "d", "e"], { a: "pass", b: "fail", e: "fail" }), { failed: { by: "b", ids: ["c", "d"] }, fault: "b" });
});

test("CHK-D8: a branch under two tops is said once: the pass that held it before the failure below it", () => {
  const plans = [{ failed: { by: "a", ids: ["b", "c"] }, fault: "a" }, { passed: { by: "d", ids: ["b"] } }, {}];
  assert.deepEqual(coveredBy(plans), [{ id: "b", by: "d", result: "pass" }, { id: "c", by: "a", result: "fail" }]);
});

test("CHK-D8: the stacks asked for are checked in the order given, the chain left first; one that waits, or couldn't be judged, is passed over", () => {
  const tasks = tasksOf(done("x1"), done("w1"), done("u1", { upkeep: { state: "due" } }), done("v"));
  const read = { tasks, stacks: [["x1"], ["w1"], ["u1"], ["v"]], verdictOf: () => undefined };
  const picked = (ids, unjudged = []) => stackToCheck(read, ids, new Set(unjudged))?.task.id;
  assert.equal(picked(["u1", "w1", "x1", "x2"]), "w1");
  assert.equal(picked(["u1", "w1", "x1", "x2"], ["w1"]), "x1");
  assert.equal(picked(["u1", "w1", "x1", "x2"], ["w1", "x1"]), undefined, "v wasn't asked for");
  assert.equal(picked(undefined), "x1", "all of them, in review order");
  assert.equal(stackToCheck({ ...read, verdictOf: () => "pass" }, undefined, new Set()), undefined);
});
