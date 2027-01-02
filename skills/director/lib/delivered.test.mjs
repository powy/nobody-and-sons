// ROL-S2: when the checkout leaves the branch it has checked out (ROL-R8). ROL-S8: how many delivered branches wait for their merge (ROL-R20).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mustLeaveBranch, unmergedCount, unmergedHold } from "./delivered.mjs";

const done = { id: "a", state: "done", branch: "feat/a", attempts: [{}] };
const running = (attempt) => ({ id: "b", state: "running", branch: "feat/b", attempts: [attempt] });

test("ROL-R8: the checkout leaves a delivered branch, and no other", () => {
  assert.equal(mustLeaveBranch({ a: done }, "feat/a"), true);
  assert.equal(mustLeaveBranch({ a: done }, "main"), false);
  assert.equal(mustLeaveBranch({ a: done }, ""), false, "on no branch");
  for (const state of ["waiting", "blocked", "running"]) assert.equal(mustLeaveBranch({ a: { ...done, state } }, "feat/a"), false, state);
});

test("ROL-R8: never under a session in the checkout; one in a worktree of its own doesn't count", () => {
  assert.equal(mustLeaveBranch({ a: done, b: running({}) }, "feat/a"), false);
  assert.equal(mustLeaveBranch({ a: done, b: running({ checkout: "/w/b" }) }, "feat/a"), true);
  for (const kind of ["upkeep", "impact"]) {
    assert.equal(mustLeaveBranch({ a: { ...done, [kind]: { state: "running" } } }, "feat/a"), false, kind);
    assert.equal(mustLeaveBranch({ a: { ...done, [kind]: { state: "due" } } }, "feat/a"), true, `${kind} due`);
    assert.equal(mustLeaveBranch({ a: { ...done, [kind]: { state: "running", checkout: "/h/shop-corrector" } } }, "feat/a"), true, `${kind} in the corrector's worktree`);
  }
});

test("ROL-R20: a branch counts from its delivery to its merge, whatever a correction makes of its task; one never pushed doesn't", () => {
  const inMain = (task) => task.tip === "merged";
  const delivered = (id, fields) => ({ id, state: "done", tip: "t", ...fields });
  const tasks = [
    delivered("a"),
    delivered("older", { tip: undefined }),
    ...["running", "waiting", "blocked"].map((state) => delivered(`corrected-${state}`, { state })),
    delivered("in-main", { tip: "merged" }),
    delivered("corrected-merged", { state: "blocked", tip: "merged" }),
    delivered("retired", { merged: "2027-01-02T09:00:00Z" }),
    { id: "building", state: "running" },
    { id: "stuck", state: "blocked" },
  ];
  assert.equal(unmergedCount(Object.fromEntries(tasks.map((task) => [task.id, task])), inMain), 5);
  assert.equal(unmergedCount({}, inMain), 0);
});

test("ROL-R20: new items are held from the limit on, in words; never without a limit", () => {
  assert.equal(unmergedHold(5, 6), null);
  assert.equal(unmergedHold(6, 6), "6 branches unmerged (limit 6)");
  assert.equal(unmergedHold(1, 1), "1 branch unmerged (limit 1)");
  assert.equal(unmergedHold(9, 6), "9 branches unmerged (limit 6)");
  assert.equal(unmergedHold(99, undefined), null);
});
