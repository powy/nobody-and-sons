// FLW-S7 (FLW-R14, FLW-D13): which branches on GitHub follow their mailbox tip, and whether what the tip adds is only the
// director's refreshes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { followCandidates, followDryRunLines, followLines, refreshOnly } from "./pr-follow-plan.mjs";

const sha = (c) => c.repeat(40);
const merge = (c, { tree = sha("t"), mergedTree = sha("t"), parents = [sha("1"), sha("2")] } = {}) => ({ sha: sha(c), parents, tree, mergedTree });

test("FLW-R14: candidates: branches on GitHub and in the mailbox at different commits, main and merged branches left out", () => {
  const github = new Map([["main", sha("m")], ["feat/a", sha("a")], ["feat/b", sha("b")], ["feat/gone", sha("g")], ["feat/merged", sha("x")]]);
  const mailbox = new Map([["main", sha("n")], ["feat/a", sha("c")], ["feat/b", sha("b")], ["feat/merged", sha("y")], ["feat/vm-only", sha("v")]]);
  assert.deepEqual(followCandidates({ github, mailbox, merged: new Set(["feat/merged"]) }), ["feat/a"]);
});

test("FLW-R14: refresh-only: every added commit a two-parent merge whose tree is the clean merge of its parents", () => {
  assert.equal(refreshOnly([]), null, "nothing added");
  assert.equal(refreshOnly([merge("c"), merge("d")]), null);
});

test("FLW-R14: not refresh-only, the first offending commit named: new work, a resolved conflict, an octopus, a merge with an extra change", () => {
  assert.match(refreshOnly([merge("c"), { sha: sha("d"), parents: [sha("1")], tree: sha("t") }]), /^dddddddddddd is not a merge: new work/);
  assert.match(refreshOnly([merge("c", { mergedTree: null })]), /^cccccccccccc resolved a conflict/);
  assert.match(refreshOnly([merge("c", { parents: [sha("1"), sha("2"), sha("3")], mergedTree: undefined })]), /^cccccccccccc merges 3 parents/);
  assert.match(refreshOnly([merge("c", { tree: sha("e") })]), /^cccccccccccc changes more than the merge of its parents/);
});

test("FLW-R14: a run says each branch it brought up to date; held ones only when asked (dry run)", () => {
  const result = { pushed: [{ branch: "feat/a", tip: sha("c") }], held: [{ branch: "feat/b", reason: "dddddddddddd is not a merge: new work" }] };
  assert.deepEqual(followLines("shop", result, { verbose: false }), ["shop: feat/a on GitHub brought up to cccccccccccc (only the director's merges)"]);
  const verbose = followLines("shop", result, { verbose: true });
  assert.equal(verbose.length, 2);
  assert.match(verbose[1], /^shop: feat\/b not brought up to date: dddddddddddd is not a merge: new work; send it with nbs pr shop feat\/b$/);
});

test("FLW-R14: the dry run lists its steps: the GitHub branches, the bundle, the check, the push", () => {
  const text = followDryRunLines("shop").join("\n");
  assert.match(text, /git ls-remote origin/);
  assert.match(text, /nbs-bundle-branches shop/);
  assert.match(text, /merge-tree/);
  assert.match(text, /git push/);
});
