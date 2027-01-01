// FLW-S2 (FLW-R3, R4, R6): which base a done branch follows, the order of the refreshes, whether one is due, and the
// task's state after it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { baseMergeSubject, followBase, followDecision, followed, followOrder, mergedBase, mergeTreeVerdict, notFollowing } from "./follow.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);
const M = "c".repeat(40);
const done = (id, extra = {}) => ({ id, branch: `feat/${id}`, state: "done", tip: A, base: "main", attempts: [{ startedAt: `2026-12-15T0${extra.order ?? 0}:00:00Z` }], ...extra });

test("FLW-R3, R4: a branch follows its base while the base's task is unmerged and pushed, else main", () => {
  const tasks = { a: done("a"), b: done("b", { base: "feat/a" }) };
  assert.equal(followBase(tasks.b, tasks, new Set()), "feat/a");
  assert.equal(followBase(tasks.b, tasks, new Set(["a"])), "main", "the base merged: main");
  assert.equal(followBase(tasks.a, tasks, new Set()), "main");
  assert.equal(followBase(done("c", { base: "feat/gone" }), tasks, new Set()), "main", "no task for that base");
  assert.equal(followBase(done("d", { base: undefined }), tasks, new Set()), "main", "a task from before REV-S3");
  const unpushed = { a: { ...done("a"), tip: undefined }, b: tasks.b };
  assert.equal(followBase(tasks.b, unpushed, new Set()), "main", "a base never pushed is not in the mailbox");
});

test("FLW-R4: the done, unmerged tasks, bases before the branches built on them, else in the order they were first started", () => {
  const tasks = {
    c: done("c", { base: "feat/b", order: 1 }),
    b: done("b", { base: "feat/a", order: 2 }),
    a: done("a", { order: 3 }),
    x: done("x", { order: 0 }),
    gone: done("gone", { order: 4 }),
    run: { ...done("run", { order: 5 }), state: "running" },
    blk: { ...done("blk", { order: 6 }), state: "blocked" },
  };
  assert.deepEqual(followOrder(tasks, new Set(["gone"])), ["x", "a", "b", "c"]);
  assert.deepEqual(followOrder(tasks, new Set(["a", "gone"])), ["x", "b", "c"], "a merged: b follows main, still before c");
});

test("FLW-R4, R6: a refresh is due when the base's tip isn't in the branch, unless that same pair was already found unable to follow", () => {
  const task = done("a");
  assert.equal(followDecision({ task, contained: true, baseTip: M }), "current");
  assert.equal(followDecision({ task, contained: false, baseTip: M }), "refresh");
  const marked = notFollowing(task, { base: "main", reason: "merge conflict in README.md", baseTip: M, now: new Date("2026-12-15T10:00:00Z") });
  assert.equal(followDecision({ task: marked, contained: false, baseTip: M }), "held", "nothing new on either side: not tried again");
  assert.equal(followDecision({ task: marked, contained: false, baseTip: B }), "refresh", "the base moved: tried again");
  assert.equal(followDecision({ task: { ...marked, tip: B }, contained: false, baseTip: M }), "refresh", "the branch moved: tried again");
  assert.equal(followDecision({ task: marked, contained: true, baseTip: M }), "current");
});

test("FLW-R5: a branch whose upkeep is due or running for this pair is held: no second merge, no second session", () => {
  const upkeep = { base: "main", tip: A, baseTip: M, failure: { kind: "conflict", files: ["x"] }, at: "2026-12-15T10:00:00.000Z" };
  for (const state of ["due", "running"]) {
    const task = done("a", { upkeep: { ...upkeep, state } });
    assert.equal(followDecision({ task, contained: false, baseTip: M }), "held", state);
    assert.equal(followDecision({ task, contained: false, baseTip: B }), "refresh", `${state}: the base moved`);
  }
  const followedNow = followed(done("a", { upkeep: { ...upkeep, state: "due" } }), { tip: B, now: new Date() });
  assert.equal(followedNow.upkeep, undefined, "a branch that follows has no upkeep left due");
});

test("FLW-R6: a branch that can't follow is marked with the reason, the pair tried, and one question; its tip unchanged", () => {
  const marked = notFollowing(done("a"), { base: "main", reason: "merge conflict in README.md", baseTip: M, now: new Date("2026-12-15T10:00:00Z") });
  assert.equal(marked.state, "done", "still done: the review can still take its last pushed tip");
  assert.equal(marked.tip, A);
  assert.deepEqual(Object.keys(marked.notFollowing).sort(), ["at", "base", "baseTip", "question", "reason", "tip"]);
  assert.equal(marked.notFollowing.reason, "merge conflict in README.md");
  assert.deepEqual([marked.notFollowing.base, marked.notFollowing.tip, marked.notFollowing.baseTip, marked.notFollowing.at], ["main", A, M, "2026-12-15T10:00:00.000Z"]);
  assert.match(marked.notFollowing.question, /feat\/a.*main.*merge conflict in README\.md.*\?$/);
});

test("FLW-R4: a refreshed branch gets its new tip and loses its mark; an up-to-date one only loses its mark", () => {
  const marked = notFollowing(done("a"), { base: "main", reason: "x", baseTip: M, now: new Date() });
  const refreshed = followed(marked, { tip: B, now: new Date("2026-12-15T11:00:00Z") });
  assert.equal(refreshed.tip, B);
  assert.equal(refreshed.notFollowing, undefined);
  assert.equal(refreshed.followedAt, "2026-12-15T11:00:00.000Z");
  assert.equal(followed(marked, { tip: A, now: new Date() }).tip, A);
  assert.equal(followed(done("b"), { tip: A, now: new Date() }).state, "done");
});

test("ROL-R2, FLW-D16: the base a merge's message names, in the loop's own form only", () => {
  assert.equal(baseMergeSubject("feat/a", "feat/b"), "Merge branch 'feat/a' into feat/b");
  assert.equal(mergedBase(baseMergeSubject("feat/a", "feat/b"), "feat/b"), "feat/a");
  for (const subject of ["Merge branch 'main' into feat/c", "Merge remote-tracking branch 'origin/main' into feat/b", "Merge branch 'main' into feat/b again", "docs: report"]) {
    assert.equal(mergedBase(subject, "feat/b"), null, subject);
  }
});

test("ROL-R16: git merge-tree's answer: clean, a conflict with its tree, else unknown: exit 1 is also a commit it lacks", () => {
  const tree = "f".repeat(40);
  assert.equal(mergeTreeVerdict({ status: 0, out: tree }), "clean");
  assert.equal(mergeTreeVerdict({ status: 1, out: `${tree}\n100644 ${tree} 1\tx.txt` }), "conflict");
  for (const failed of [{ status: 1, out: "" }, { status: 128, out: "" }, { status: null, out: "" }, { status: null, out: tree }]) assert.equal(mergeTreeVerdict(failed), "unknown", JSON.stringify(failed));
});
