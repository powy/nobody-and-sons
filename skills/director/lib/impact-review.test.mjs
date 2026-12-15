// FLW-S6's review: only commits on top of the branch are pushed by an impact session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { impactProblem } from "./impact.mjs";

test("FLW-R11 (review): an impact session's commits holding a merge are never pushed", () => {
  assert.match(impactProblem({ mergeInProgress: false, dirty: false, hasTip: true, hasMerges: true }), /merge/);
  assert.equal(impactProblem({ mergeInProgress: false, dirty: false, hasTip: true, hasMerges: false }), null);
});
