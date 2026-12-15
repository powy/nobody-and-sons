import { test } from "node:test";
import assert from "node:assert/strict";
import { branchStatus, continuedTitle, formatListing } from "./pr-merged-plan.mjs";

// PRM-S3: branches merged on GitHub (PRM-R4), listed after nbs pr --sync (PRM-R3's listing, PRM-D13).
const pr = (fields) => ({ number: 1, title: "feat(cart): add the cart", url: "https://example.invalid/pr/1", headRefOid: "a".repeat(40), headRepositoryOwner: { login: "me" }, ...fields });

test("PRM-R4: tip in main and a merged PR: merged, nothing since", () => {
  assert.deepEqual(branchStatus({ name: "feat/cart", tipInMain: true, onGitHub: false, prs: [pr({ state: "MERGED" })], mergedHeadInMain: true, commitsSince: [] }), { kind: "merged", name: "feat/cart", pr: 1 });
});

test("PRM-R4: tip in main but no merged PR (no commit of its own): not called merged, not listed", () => {
  assert.equal(branchStatus({ name: "feat/empty", tipInMain: true, onGitHub: false, prs: [], mergedHeadInMain: false, commitsSince: [] }), null);
});

test("PRM-R4: pushed to after its merge (the merged PR's head in main, its tip not): merged, with the commits since", () => {
  const status = branchStatus({ name: "feat/cart", tipInMain: false, onGitHub: true, prs: [pr({ state: "MERGED" })], mergedHeadInMain: true, commitsSince: [{ subject: "test(cart): more" }] });
  assert.deepEqual(status, { kind: "mergedWithWork", name: "feat/cart", pr: 1, commits: ["test(cart): more"] });
});

test("FLW-S2: pushed to after its merge with only merges (the director's refreshes): merged, nothing to send", () => {
  const status = branchStatus({ name: "feat/cart", tipInMain: false, onGitHub: true, prs: [pr({ state: "MERGED" })], mergedHeadInMain: true, commitsSince: [{ subject: "Merge branch 'main' into feat/cart", merge: true }] });
  assert.deepEqual(status, { kind: "merged", name: "feat/cart", pr: 1 });
});

test("PRM-R4: a merged PR whose head isn't in main (squash, or not brought in yet): not called merged", () => {
  assert.equal(branchStatus({ name: "feat/sq", tipInMain: false, onGitHub: false, prs: [pr({ state: "MERGED" })], mergedHeadInMain: false, commitsSince: [{ subject: "x" }] }), null);
});

test("PRM-R4: closed without merge and gone from GitHub: listed as deleted without being merged; still open: not listed", () => {
  assert.deepEqual(branchStatus({ name: "feat/no", tipInMain: false, onGitHub: false, prs: [pr({ state: "CLOSED" })], mergedHeadInMain: false, commitsSince: [{ subject: "feat(no): x" }] }), { kind: "deletedUnmerged", name: "feat/no", pr: 1 });
  assert.equal(branchStatus({ name: "feat/no", tipInMain: false, onGitHub: true, prs: [pr({ state: "CLOSED" })], mergedHeadInMain: false, commitsSince: [] }), null);
  assert.equal(branchStatus({ name: "feat/open", tipInMain: false, onGitHub: true, prs: [pr({ state: "OPEN" })], mergedHeadInMain: false, commitsSince: [] }), null);
});

test("PRM-R3: the listing names each branch, what to do, and the commits since; nothing to list says so", () => {
  const text = formatListing("shop", [
    { kind: "merged", name: "feat/cart", pr: 1 },
    { kind: "mergedWithWork", name: "feat/menu", pr: 2, commits: ["test(menu): more", "fix(menu): typo"] },
    { kind: "deletedUnmerged", name: "feat/no", pr: 3 },
  ]).join("\n");
  assert.match(text, /feat\/cart: merged \(PR #1\)/);
  assert.match(text, /feat\/menu: merged \(PR #2\), 2 commits since[\s\S]*test\(menu\): more[\s\S]*nbs pr shop feat\/menu/);
  assert.match(text, /feat\/no: deleted on GitHub without being merged \(PR #3\)/);
  assert.match(formatListing("shop", []).join("\n"), /no branch merged or deleted/);
});

test("PRM-R4: the new PR of a branch pushed to after its merge: the merged PR's title, continued", () => {
  assert.equal(continuedTitle("feat(cart): add the cart"), "feat(cart): add the cart (continued)");
  assert.equal(continuedTitle("feat(cart): add the cart (continued)"), "feat(cart): add the cart (continued)");
  assert.equal(continuedTitle(`feat(cart): ${"x".repeat(250)}`).length <= 256, true);
});

test("PRM-R4: a branch never sent (no PR, not on GitHub, not in main) is not listed", () => {
  assert.equal(branchStatus({ name: "feat/new", tipInMain: false, onGitHub: false, prs: [], mergedHeadInMain: false, commitsSince: [{ subject: "feat(new): x" }] }), null);
});

test("PRM-D14: merged then a follow-up PR open: not listed (the open PR carries it)", () => {
  const prs = [pr({ number: 1, state: "MERGED" }), pr({ number: 2, state: "OPEN" })];
  assert.equal(branchStatus({ name: "feat/cart", tipInMain: false, onGitHub: true, prs, mergedHeadInMain: true, commitsSince: [{ subject: "test(cart): more" }] }), null);
});

test("PRM-R4: two merged PRs: the latest is named; still on GitHub after its merge: merged all the same", () => {
  const prs = [pr({ number: 1, state: "MERGED" }), pr({ number: 2, state: "MERGED" })];
  assert.deepEqual(branchStatus({ name: "feat/cart", tipInMain: true, onGitHub: false, prs, mergedHeadInMain: true, commitsSince: [] }), { kind: "merged", name: "feat/cart", pr: 2 });
  assert.deepEqual(branchStatus({ name: "feat/cart", tipInMain: true, onGitHub: true, prs: [pr({ state: "MERGED" })], mergedHeadInMain: true, commitsSince: [] }), { kind: "merged", name: "feat/cart", pr: 1 });
});

test("review: a long list of commits since is cut at 50; the continued title never cuts a character in half", () => {
  const commits = Array.from({ length: 60 }, (_, i) => `test(x): ${i}`);
  const text = formatListing("shop", [{ kind: "mergedWithWork", name: "feat/x", pr: 1, commits }]).join("\n");
  assert.match(text, /… and 10 more/);
  assert.doesNotMatch(text, /test\(x\): 55/);
  const title = continuedTitle(`feat(x): ${"😀".repeat(200)}`);
  assert.equal(title.endsWith(" (continued)"), true);
  assert.equal(title.includes("�"), false);
  assert.equal([...title].length <= 256, true);
});
