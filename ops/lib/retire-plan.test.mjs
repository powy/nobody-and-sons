// FLW-R15 (FLW-S8): which mailbox branches the host retires, and what the timer says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { retireDryRunLines, retireVerdict, retireWords, retiredLines } from "./retire-plan.mjs";

const sha = (c) => c.repeat(40);
const merge = (c) => ({ sha: sha(c), parents: [sha("1"), sha("2")], tree: sha("t"), mergedTree: sha("t") });

test("FLW-R15: a branch whose tip is in main is retired", () => {
  assert.equal(retireVerdict({ inMain: true, count: 0, commits: [] }), null);
});

test("FLW-D17: a branch with only clean merges beyond main is retired (refreshed after it was sent)", () => {
  assert.equal(retireVerdict({ inMain: false, count: 2, commits: [merge("c"), merge("d")] }), null);
});

test("FLW-D17: a branch with anything of its own beyond main is kept, with the reason", () => {
  assert.match(retireVerdict({ inMain: false, count: 1, commits: [{ sha: sha("d"), parents: [sha("1")], tree: sha("t") }] }), /^dddddddddddd is not a merge: new work/);
  assert.match(retireVerdict({ inMain: false, count: 1, commits: [{ ...merge("c"), mergedTree: null }] }), /resolved a conflict/);
  assert.match(retireVerdict({ inMain: false, count: 1, commits: [{ ...merge("c"), mergedTree: sha("x") }] }), /changes more than the merge of its parents/);
  assert.match(retireVerdict({ inMain: false, count: 201, commits: [] }), /201 commits/);
});

test("FLW-R15: the wrapper's lines become the timer's, other lines dropped", () => {
  assert.deepEqual(retiredLines("shop", "retired feat/a cccccccccccc\nnoise\nretired fix/b dddddddddddd\n"), [
    "shop: feat/a retired from the mailbox (merged, cccccccccccc)",
    "shop: fix/b retired from the mailbox (merged, dddddddddddd)",
  ]);
  assert.deepEqual(retiredLines("shop", ""), []);
});

test("FLW-R15: the wrapper run unattended as factory; the dry run names it", () => {
  assert.deepEqual(retireWords("shop"), ["sudo", "-n", "-u", "factory", "/opt/nbs/bin/nbs-retire-merged", "shop"]);
  assert.match(retireDryRunLines("shop").join("\n"), /sudo -n -u factory \/opt\/nbs\/bin\/nbs-retire-merged shop/);
});
