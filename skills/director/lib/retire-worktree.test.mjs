// FLW-R15 (FLW-S8 review): a retired task's left worktree is removed only when nothing lives in it alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { worktreeFate } from "./retire.mjs";

test("FLW-R15: a worktree on the task's branch, or whose HEAD is in main or the last push, is removed", () => {
  assert.deepEqual(worktreeFate({ onBranch: true, headSafe: false }), { remove: true });
  assert.deepEqual(worktreeFate({ onBranch: false, headSafe: true }), { remove: true });
});

test("FLW-R15: a worktree whose HEAD left the branch with commits of its own is kept, with the reason", () => {
  assert.match(worktreeFate({ onBranch: false, headSafe: false }).keep, /its HEAD left the branch/);
});
