// FLW-R15 (FLW-S8): a merged task retired in the VM: its file's field, its local branch's fate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { branchFate, isRetired, retired } from "./retire.mjs";

test("FLW-D17: a retired task keeps its state done and gets the time it was retired", () => {
  const task = { id: "a", state: "done", branch: "feat/a" };
  const after = retired(task, new Date("2026-12-15T10:00:00Z"));
  assert.deepEqual(after, { ...task, merged: "2026-12-15T10:00:00.000Z" });
  assert.equal(task.merged, undefined, "the input is untouched");
  assert.equal(isRetired(after), true);
  assert.equal(isRetired(task), false);
});

test("FLW-R15: the local branch is deleted when its work is safe, the checkout leaving it first when it is on it", () => {
  const base = { localTip: "a".repeat(40), safe: true, checkedOutIn: null, checkoutOnIt: false, checkoutClean: true };
  assert.deepEqual(branchFate(base), { action: "delete" });
  assert.deepEqual(branchFate({ ...base, checkoutOnIt: true }), { action: "detach-delete" });
  assert.deepEqual(branchFate({ ...base, localTip: null }), { action: "none" });
});

test("FLW-R15: the local branch is kept, with the reason, when deleting it could lose something", () => {
  const base = { localTip: "a".repeat(40), safe: true, checkedOutIn: null, checkoutOnIt: false, checkoutClean: true };
  assert.match(branchFate({ ...base, safe: false }).keep, /commits neither main nor its last push has/);
  assert.match(branchFate({ ...base, checkedOutIn: "/w/x" }).keep, /checked out in \/w\/x/);
  assert.match(branchFate({ ...base, checkoutOnIt: true, checkoutClean: false }).keep, /the checkout is on it with changes/);
});
