// FLW-S2 (review, the user's decision of 2026-12-15): a done branch refreshed after it was sent counts as merged once
// the tip of its own work is in main.
import { test } from "node:test";
import assert from "node:assert/strict";
import { workTipOf } from "./follow.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);

test("FLW-S2: a task's work tip is the one recorded, else its tip (a task pushed before S2 has had no refresh)", () => {
  assert.equal(workTipOf({ tip: B, workTip: A }), A);
  assert.equal(workTipOf({ tip: A }), A);
  assert.equal(workTipOf({}), undefined);
});
