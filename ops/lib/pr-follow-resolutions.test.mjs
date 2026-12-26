// FLW-D15 (amended 2026-12-26), FLW-D24: what holds a resolved conflict before its checks record is looked at.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolutionProblem, resolvedElsewhere } from "./pr-follow-plan.mjs";
import { sentEntry, shownFile } from "./resolutions-sent.ts";

const sha = (c) => c.repeat(40);
const raw = (base = "main", branch = "feat/cart") => `tree ${sha("t")}\n\nMerge branch '${base}' into ${branch}\n`;
const facts = { raw: raw(), parents: [sha("1"), sha("2")], onGitHub: sha("1"), files: ["a.txt"], others: [], inBase: () => true, sharesUnmerged: () => false };

test("FLW-D15: GitHub's tip first, then main or a branch it shares unmerged work with, as GitHub has it", () => {
  assert.equal(resolutionProblem(facts), null);
  assert.match(resolutionProblem({ ...facts, parents: [sha("2"), sha("1")] }), /first parent isn't GitHub's 111111111111/);
  assert.match(resolutionProblem({ ...facts, inBase: () => false }), /second parent isn't in GitHub's main/);
  assert.match(resolutionProblem({ ...facts, raw: raw("feat/a") }), /feat\/a is neither main nor a branch it shares unmerged commits with/);
  assert.equal(resolutionProblem({ ...facts, raw: raw("feat/a"), sharesUnmerged: (base) => base === "feat/a" }), null);
});

test("FLW-D24: files changed without a conflict are named, five at most; a conflict git names no file for is held", () => {
  assert.match(resolutionProblem({ ...facts, others: ["b.txt"] }), /also changes b\.txt, not in conflict/);
  assert.match(resolutionProblem({ ...facts, others: ["1", "2", "3", "4", "5", "6", "7"] }), /also changes 1, 2, 3, 4, 5 and 2 more, not in conflict/);
  assert.match(resolutionProblem({ ...facts, files: [] }), /names no file in conflict/);
});

test("FLW-D24: a resolution made on a branch below in the stack names that branch; a name GitHub hasn't is never shown", () => {
  const bases = new Set(["main", "feat/a"]);
  assert.equal(resolvedElsewhere({ raw: raw("main", "feat/a"), branch: "feat/cart", bases }), "feat/a");
  assert.equal(resolvedElsewhere({ raw: raw(), branch: "feat/cart", bases }), null);
  assert.equal(resolvedElsewhere({ raw: raw("main", "$(evil)"), branch: "feat/cart", bases }), null);
  assert.equal(resolvedElsewhere({ raw: "no message", branch: "feat/cart", bases }), null);
});

test("FLW-D24: a file's name is cut, in the log and in what is kept", () => {
  const long = "x".repeat(5000);
  assert.equal(shownFile(long).length, 301);
  assert.equal(sentEntry({ branch: "feat/cart", tip: sha("c"), files: [long], at: "x" }).files[0].length, 301, "one more than a report shows whole, so the report says it is cut");
});
