// ROL-S2: when the checkout leaves the branch it has checked out (ROL-R8).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mustLeaveBranch } from "./delivered.mjs";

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
