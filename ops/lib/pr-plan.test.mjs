import { test } from "node:test";
import assert from "node:assert/strict";
import { checkoutPath } from "./layout.mjs";
import { parseCommandLine } from "./nbs-plan.mjs";
import { PR_BODY_MAX, branchRefusal, bundleRefsRefusal, fitBody, ghCreateWords, isProjectRemote, ownOpenPrs, prBody, prDryRunLines, prTitle, printable, pushWords, stagingUpdates, titleRefusal } from "./pr-plan.mjs";

// PRM-S1: nbs pr <project> <branch> (PRM-R1, R2, R9).
const config = { hostName: "box", root: "/srv/nbs", workspacesRoot: "/home/me/work", libvirtPool: "scald", projects: [{ name: "shop" }] };

test("PRM-R1: nbs pr takes a project and a branch; both are required", () => {
  const parsed = parseCommandLine(["pr", "shop", "feat/cart", "--dry-run"]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "pr");
  assert.equal(parsed.target, "shop");
  assert.equal(parsed.branch, "feat/cart");
  assert.equal(parsed.dryRun, true);
  assert.match(parseCommandLine(["pr", "shop"]).error, /branch/);
  assert.match(parseCommandLine(["pr"]).error, /project/);
  // PRM-D15 (by: user, 2026-12-08): several branches make one batch, approved once.
  assert.deepEqual(parseCommandLine(["pr", "shop", "feat/a", "feat/b"]).branches, ["feat/a", "feat/b"]);
  assert.deepEqual(parsed.branches, ["feat/cart"]);
});

test("PRM-Q1: with the workspaces, the user's checkout is <root>/<p>-ws/<p>; without them, none", () => {
  assert.equal(checkoutPath(config, "shop"), "/home/me/work/shop-ws/shop");
  assert.equal(checkoutPath({ ...config, workspacesRoot: undefined }, "shop"), null);
});

test("PRM-R1: only a branch the gate accepts: <type>/<slug>", () => {
  for (const ok of ["feat/cart", "fix/a.b-2", "docs/x"]) assert.equal(branchRefusal(ok), null, ok);
  for (const bad of ["main", "feat/Cart", "feat/../x", "wip/x", "--force", "feat/", "feat/a/b", "refs/heads/feat/x"]) assert.match(branchRefusal(bad), /branch/, bad);
});

test("PRM-R2: the title is the subject of the first commit with the branch's type; merges skipped; none gives null", () => {
  const commits = [
    { subject: "Merge branch 'main' into feat/cart", merge: true },
    { subject: "feat(other): a merged commit's subject", merge: true },
    { subject: "wip" },
    { subject: "fix(cart): a typo" },
    { subject: "feat(cart): add the cart" },
    { subject: "feat(cart): more" },
  ];
  assert.equal(prTitle("feat/cart", commits), "feat(cart): add the cart");
  assert.equal(prTitle("fix/cart", commits), "fix(cart): a typo");
  assert.equal(prTitle("feat/x", [{ subject: "feat!: drop the old API" }]), "feat!: drop the old API");
  assert.equal(prTitle("feat/x", [{ subject: "feat: plain" }]), "feat: plain");
  assert.equal(prTitle("docs/x", commits), null);
  assert.equal(prTitle("feat/x", [{ subject: "feature(x): not the type" }]), null);
});

test("PRM-R2: the body is the branch's one added report, else the list of its commits (merge commits left out, by their parents)", () => {
  const commits = [{ subject: "feat(cart): add" }, { subject: "Merge branch 'main' into feat/cart", merge: true }, { subject: "Merge sort: faster" }, { subject: "test(cart): more" }];
  assert.equal(prBody({ reports: [{ path: "docs/reports/cart.md", text: "# Cart\n" }], commits }), "# Cart\n");
  assert.equal(prBody({ reports: [], commits }), "- feat(cart): add\n- Merge sort: faster\n- test(cart): more\n");
  assert.equal(prBody({ reports: [{ path: "a", text: "A" }, { path: "b", text: "B" }], commits }), "- feat(cart): add\n- Merge sort: faster\n- test(cart): more\n");
});

test("PRM-R1: the staging repo mirrors the bundle's branches: created, moved, deleted; nothing else", () => {
  const bundle = new Map([
    ["refs/heads/main", "a".repeat(40)],
    ["refs/heads/feat/new", "b".repeat(40)],
    ["refs/heads/feat/moved", "c".repeat(40)],
    ["HEAD", "a".repeat(40)],
    ["refs/tags/v1", "d".repeat(40)],
  ]);
  const staging = new Map([
    ["refs/heads/main", "a".repeat(40)],
    ["refs/heads/feat/moved", "e".repeat(40)],
    ["refs/heads/feat/gone", "f".repeat(40)],
  ]);
  // One update-ref --stdin transaction: the order of its lines doesn't matter.
  assert.deepEqual([...stagingUpdates(bundle, staging)].sort(), [
    `create refs/heads/feat/new ${"b".repeat(40)}`,
    `delete refs/heads/feat/gone ${"f".repeat(40)}`,
    `update refs/heads/feat/moved ${"c".repeat(40)} ${"e".repeat(40)}`,
  ]);
  assert.deepEqual(stagingUpdates(bundle, new Map([...bundle].filter(([name]) => name.startsWith("refs/heads/")))), []);
});

test("PRM-R2: the gh line to finish by hand, and the one nbs pr runs", () => {
  assert.deepEqual(ghCreateWords("feat/cart", "feat(cart): add"), ["gh", "pr", "create", "--base", "main", "--head", "feat/cart", "--title", "feat(cart): add", "--body-file", "-"]);
});

test("PRM-R9: the dry run lists every command, in order, changing nothing", () => {
  const lines = prDryRunLines(config, "shop", "feat/cart");
  const text = lines.join("\n");
  const order = [
    "sudo -u factory /opt/nbs/bin/nbs-bundle-branches shop",
    "/home/me/work/shop-ws/development-buffer-drop/branches.bundle",
    "index-pack --stdin --strict",
    "/home/me/work/shop-ws/staging.git",
    "update-ref --stdin",
    "refs/heads/feat/cart --not refs/heads/main",
    "transfer.fsckObjects=true fetch",
    "refs/heads/feat/cart:refs/heads/feat/cart",
    "push origin refs/heads/feat/cart:refs/heads/feat/cart",
    "gh pr list --head feat/cart --state open",
    "gh pr create --base main --head feat/cart",
  ];
  let at = -1;
  for (const part of order) {
    const found = text.indexOf(part, at + 1);
    assert.ok(found > at, `${part} after the previous step`);
    at = found;
  }
  assert.doesNotMatch(text, /--force|\+refs/);
});

test("review: text from the mailbox is printed with its control characters made visible; newlines and tabs kept", () => {
  assert.equal(printable("a\x1b[2Kb\rc\x07d\x9be\tf\ng"), "a\\x1b[2Kb\\x0dc\\x07d\\x9be\tf\ng");
  assert.equal(printable("plain é ✓"), "plain é ✓");
});

test("review: a title GitHub would refuse (over 256 characters, control characters) stops; a body over the limit is cut, saying so", () => {
  assert.equal(titleRefusal("feat(cart): add"), null);
  assert.match(titleRefusal(`feat(cart): ${"x".repeat(250)}`), /256/);
  assert.match(titleRefusal("feat(cart): a\x1bb"), /control/);
  assert.equal(fitBody("short\n"), "short\n");
  const cut = fitBody("y".repeat(70_000));
  assert.ok(cut.length <= PR_BODY_MAX);
  assert.match(cut, /cut at/);
});

test("review: the bundle's branch names: only the gate's and main; anything else is refused by name", () => {
  const ok = new Map([["refs/heads/main", "a".repeat(40)], ["refs/heads/feat/x", "b".repeat(40)], ["HEAD", "a".repeat(40)]]);
  assert.equal(bundleRefsRefusal(ok), null);
  assert.match(bundleRefsRefusal(new Map([["refs/heads/Weird name", "c".repeat(40)]])), /Weird/);
  assert.match(bundleRefsRefusal(new Map([["refs/heads/feat/x\0y", "c".repeat(40)]])), /refs\/heads\/feat\/x/);
});

test("review: the open PRs gh lists are only those of the project's own repo (another fork's same-named branch is not ours)", () => {
  const listed = [
    { number: 1, url: "u1", headRepositoryOwner: { login: "someone" } },
    { number: 2, url: "u2", headRepositoryOwner: { login: "me" } },
  ];
  assert.deepEqual(ownOpenPrs(listed, "me").map((pr) => pr.number), [2]);
  assert.deepEqual(ownOpenPrs(listed, undefined).map((pr) => pr.number), [1, 2]);
});

test("review: logins and origin's URL compared without case; origin must be the project's GitHub repo", () => {
  assert.deepEqual(ownOpenPrs([{ number: 3, headRepositoryOwner: { login: "thierry" } }], "Thierry").map((pr) => pr.number), [3]);
  for (const url of ["git@github.com:me/shop.git", "https://github.com/Me/Shop", "ssh://git@github.com/me/shop.git", "https://github.com/me/shop.git/"]) assert.equal(isProjectRemote(url, "me", "shop"), true, url);
  for (const url of ["git@github.com:other/shop.git", "https://gitlab.com/me/shop", "/srv/origin.git", "https://github.com/me/shop-fork"]) assert.equal(isProjectRemote(url, "me", "shop"), false, url);
});

test("review of PRM-S3: printable shows bidi and zero-width characters; isOid takes only full ids", async () => {
  const { isOid } = await import("./pr-plan.mjs");
  assert.equal(printable("a‮b​c"), "a\\u202eb\\u200bc");
  assert.equal(isOid("a".repeat(40)), true);
  assert.equal(isOid("a".repeat(64)), true);
  assert.equal(isOid("refs/heads/main"), false);
  assert.equal(isOid(`-${"a".repeat(39)}`), false);
});

test("review of the batch: printable shows the other invisible characters; a push can name the approved commit", () => {
  assert.equal(printable("a­b﻿c⁠d\u{e0041}e"), "a\\xadb\\ufeffc\\u2060d\\u{e0041}e");
  assert.deepEqual(pushWords("feat/x", "a".repeat(40)), ["git", "push", "origin", `${"a".repeat(40)}:refs/heads/feat/x`]);
  assert.deepEqual(pushWords("feat/x"), ["git", "push", "origin", "refs/heads/feat/x:refs/heads/feat/x"]);
});

test("review of the batch: a push never becomes a delete: an empty or odd source is refused", () => {
  for (const commit of ["", "main", `-${"a".repeat(39)}`, null]) assert.throws(() => pushWords("feat/x", commit), /not a commit id/);
});
