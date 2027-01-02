import { test } from "node:test";
import assert from "node:assert/strict";
import { checkoutPath } from "./layout.mjs";
import { parseCommandLine } from "./nbs-plan.mjs";
import { PR_BODY_MAX, branchRefusal, bundleRefsRefusal, fitBody, ghCreateWords, isProjectRemote, ownOpenPrs, prBody, prDryRunLines, prTitle, printable, pushWords, reportTitle, stagingUpdates, titleRefusal, titleTypeNote, usedReport, withoutCredentials } from "./pr-plan.mjs";

// PRM-S1: nbs pr <project> <branch> (PRM-R1, R2, R9).
const config = { hostName: "box", root: "/home/me/work", layout: "split", libvirtPool: "scald", projects: [{ name: "shop" }] };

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
  assert.equal(checkoutPath(config, "shop"), "/home/me/work/projects/shop-ws/shop");
  assert.equal(checkoutPath({ ...config, layout: undefined }, "shop"), null);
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
  // Only the report the title or the body comes from is read: the newest kit report, else the only one.
  const kit = (day) => `docs/reports/2026-12-${day}-1015Z_none_cart.md`;
  assert.equal(usedReport([kit("12"), "docs/reports/notes.md", kit("11")]), kit("12"));
  assert.equal(usedReport([kit("11"), kit("12")]), kit("12"));
  assert.equal(usedReport(["docs/reports/notes.md"]), "docs/reports/notes.md");
  assert.equal(usedReport(["docs/reports/a.md", "docs/reports/b.md"]), null);
  assert.equal(usedReport([]), null);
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
    "/home/me/work/exchange/shop/from-vm/branches.bundle",
    "index-pack --stdin --strict",
    "/home/me/work/projects/shop-ws/staging.git",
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

test("SND-R7: an address is said without the credential it holds; one that holds none is unchanged", () => {
  for (const url of ["https://u:t@h/a", "https://t@h/a"]) assert.equal(withoutCredentials(url), "https://…@h/a");
  for (const url of ["git@github.com:me/shop.git", "/srv/origin.git", "https://github.com/me/shop"]) assert.equal(withoutCredentials(url), url);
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

// PRM-S7, PRM-D20: the PR's title and description from the branch's kit report (DIR-D23's review document).
const KIT = "docs/reports/2026-12-12-1015Z_none_cart.md";
const kitReport = (fields = {}) =>
  [
    "",
    `# ${fields.title ?? "feat(cart): add the cart"}`,
    "",
    "- **Task ID:** 2026-12-12-1015Z_none_cart",
    `- **Spec / slice:** ${fields.spec ?? "docs/specs/CART-cart.md, slice CART-S1"}`,
    `- **Ticket:** ${fields.ticket ?? "none"}`,
    "- **PR:** none yet · base: main",
    "- **Feature flag:** none",
    "",
    "## Context",
    "",
    ...(fields.context ?? ["Adds the cart: items kept per session.", "The totals come later."]),
    "",
    "## Decisions made during the work",
    "- To confirm: kept 8 hours.",
    "",
    "## How to check",
    "npm test",
    "",
    "## Verification",
    "All green.",
    "",
  ].join("\n");

test("PRM-R2, PRM-D20: a kit report's # line is the PR's title; a branch without one keeps the commit rule (null)", () => {
  assert.deepEqual(reportTitle([{ path: KIT, text: kitReport() }]), { title: "feat(cart): add the cart" });
  assert.deepEqual(reportTitle([{ path: "docs/reports/CART/S1_2026-12-12-1015Z_none_cart.md", text: kitReport() }]), { title: "feat(cart): add the cart" });
  assert.deepEqual(reportTitle([{ path: KIT, text: kitReport({ title: "feat!: drop the old cart" }) }]), { title: "feat!: drop the old cart" });
  // Not a kit report's place or name: R2 as before.
  assert.equal(reportTitle([]), null);
  assert.equal(reportTitle([{ path: "docs/reports/cart.md", text: kitReport() }]), null);
  assert.equal(reportTitle([{ path: "docs/reports/2026-12-12-1015Z_cart.md", text: kitReport() }]), null);
  assert.equal(reportTitle([{ path: "docs/reports/2026-13-12-1015Z_none_cart.md", text: kitReport() }]), null);
});

test("PRM-D20: with several kit reports, the newest task ID's counts", () => {
  const older = { path: "docs/reports/2026-12-11-0900Z_none_cart.md", text: kitReport({ title: "feat(cart): the older" }) };
  const newer = { path: "docs/reports/CART/S1_2026-12-12-1015Z_none_cart.md", text: kitReport() };
  assert.deepEqual(reportTitle([newer, older]), { title: "feat(cart): add the cart" });
  assert.deepEqual(reportTitle([older, newer]), { title: "feat(cart): add the cart" });
  assert.match(prBody({ reports: [older, newer], commits: [] }), /^Report: docs\/reports\/CART\/S1_2026-12-12-1015Z_none_cart\.md$/m);
});

test("SND-R8, SND-D3: a kit report's title is the PR's whatever its type", () => {
  assert.deepEqual(reportTitle([{ path: KIT, text: kitReport({ title: "fix(cart): keep the items" }) }]), { title: "fix(cart): keep the items" });
});

test("SND-R8: the two types are said when they differ, and only then", () => {
  assert.equal(titleTypeNote("feat/cart", "fix(cart): keep the items"), "title: type fix, branch type feat");
  assert.equal(titleTypeNote("feat/cart", "docs: the cart"), "title: type docs, branch type feat");
  assert.equal(titleTypeNote("fix/cart", "feat!: drop the old cart"), "title: type feat, branch type fix");
  for (const title of ["feat(cart): add", "feat(cart)!: add", "feat!: add", "feat: fix the cart"]) assert.equal(titleTypeNote("feat/cart", title), null);
  // A merged PR's title sent again (PRM-D14) may have no type: nothing to compare.
  assert.equal(titleTypeNote("feat/cart", "Fix the cart (continued)"), null);
});

test("SND-R8, PRM-D20: a kit report's title that a PR can't take, or no title, stops, naming the report", () => {
  // No form; a type that no branch has (CI's title check refuses style and git's own revert); a subject that says
  // nothing; a scope the commit title rule refuses.
  const form = /<type>\(<scope>\)/;
  const saysNothing = /says nothing about the change/;
  const refused = [
    ["add the cart", form],
    ["feature(cart): add it", form],
    ["style(cart): spaces", form],
    ['Revert "feat(cart): add the cart"', form],
    ["feat(cart,menu): add them", /<type>\(<scope>\).*scope of letters, digits and \. \/ _ -/],
    ["feat: update", saysNothing],
    ["fix(cart): wip", saysNothing],
  ];
  for (const [title, why] of refused) {
    const { error = "" } = reportTitle([{ path: KIT, text: kitReport({ title }) }]);
    assert.ok(error.startsWith(`${KIT}'s title "${title}"`), `${title}: ${error}`);
    assert.match(error, why);
    assert.match(error, /nothing was pushed; fix the report in the VM$/);
  }
  assert.match(reportTitle([{ path: KIT, text: "no title line\n## Context\nx\n" }]).error, /# <PR title>/);
});

test("PRM-R2, PRM-D20: a kit report's PR description: its Context as written, then Report, Spec and Ticket lines", () => {
  const commits = [{ subject: "feat(cart): add" }];
  assert.equal(
    prBody({ reports: [{ path: KIT, text: kitReport() }], commits }),
    "Adds the cart: items kept per session.\nThe totals come later.\n\nReport: docs/reports/2026-12-12-1015Z_none_cart.md\nSpec: docs/specs/CART-cart.md, slice CART-S1\n",
  );
  // A ticket is named; a "none" spec is left out.
  assert.equal(prBody({ reports: [{ path: KIT, text: kitReport({ spec: "none", ticket: "#12" }) }], commits }), "Adds the cart: items kept per session.\nThe totals come later.\n\nReport: docs/reports/2026-12-12-1015Z_none_cart.md\nTicket: #12\n");
  // No Context text: the references alone.
  assert.equal(prBody({ reports: [{ path: KIT, text: kitReport({ context: [] }) }], commits }), "Report: docs/reports/2026-12-12-1015Z_none_cart.md\nSpec: docs/specs/CART-cart.md, slice CART-S1\n");
  // A kit report beside another report: the kit report's text, not the commit list.
  assert.match(prBody({ reports: [{ path: "docs/reports/notes.md", text: "# Notes\n" }, { path: KIT, text: kitReport() }], commits }), /^Adds the cart/);
});

test("PRM-D20 (review): the Context heading as the director's check reads it; header values only from the header; a none with a remark is none", () => {
  const description = (text) => prBody({ reports: [{ path: KIT, text }], commits: [] });
  // `## Context ##` and a tab after ## are the loop's headings too; the next such heading ends the section.
  const closed = kitReport().replace("## Context", "## Context ##").replace("## Decisions made during the work", "##\tDecisions made during the work");
  assert.match(description(closed), /^Adds the cart: items kept per session\.\nThe totals come later\.\n\nReport: /);
  // A header line missing, or `none yet`: left out; a look-alike line inside a section is not the header.
  const noSpec = kitReport({ ticket: "none (no ticket)" }).replace(/^- \*\*Spec \/ slice:\*\*.*\n/m, "");
  const lookAlike = noSpec.replace("The totals come later.", "The totals come later.\n- **Spec / slice:** docs/specs/FAKE-fake.md");
  assert.equal(description(lookAlike), "Adds the cart: items kept per session.\nThe totals come later.\n- **Spec / slice:** docs/specs/FAKE-fake.md\n\nReport: docs/reports/2026-12-12-1015Z_none_cart.md\n");
});

test("PRM-D20 (review): a wrong kit-report title quoted in the error is cut, so one line can't fill the terminal", () => {
  const long = reportTitle([{ path: KIT, text: kitReport({ title: `style(cart): ${"x".repeat(500)}` }) }]);
  assert.ok(long.error.length < 400, long.error.length);
  assert.match(long.error, /x…"/);
});

test("PRM-R9, PRM-D20: the dry run says each branch's base: the one given, or, in a batch, what decides it", () => {
  const ghLine = (lines) => lines.find((line) => line.includes("gh pr create"));
  assert.match(ghLine(prDryRunLines(config, "shop", "feat/cart")), /--base main --head feat\/cart/);
  assert.match(ghLine(prDryRunLines(config, "shop", "feat/cart", { base: "feat/base" })), /--base feat\/base --head feat\/cart/);
  assert.match(ghLine(prDryRunLines(config, "shop", "feat/cart", { base: null })), /--base <main, or the branch of the batch it is built on> --head feat\/cart/);
  const text = prDryRunLines(config, "shop", "feat/cart").join("\n");
  assert.match(text, /kit report/);
  // SND-R8: the report's title needn't have the branch's type.
  assert.doesNotMatch(text, /title without that type/);
});

test("review of the batch: a push never becomes a delete: an empty or odd source is refused", () => {
  for (const commit of ["", "main", `-${"a".repeat(39)}`, null]) assert.throws(() => pushWords("feat/x", commit), /not a commit id/);
});

test("SND-R1 (review): a long title with a control character, or a long report path, is cut in the refusal; its words stay whole", () => {
  assert.equal(titleRefusal("fix: a\tb"), "the title has control characters: fix: a\tb");
  const refusal = titleRefusal(`fix: \t${"x".repeat(100_000)}`);
  assert.match(refusal, /^the title has control characters: fix: \tx+…$/);
  assert.ok(refusal.length < 300, String(refusal.length));
  const path = `docs/reports/2026-12-12-1015Z_none_${"a".repeat(5000)}.md`;
  for (const text of ["no title", "# style: not a type of a PR\n"]) {
    const { error } = reportTitle([{ path, text }]);
    assert.match(error, /^docs\/reports\/2026-12-12-1015Z_none_a+…/);
    assert.match(error, /nothing was pushed; fix the report in the VM$/);
    assert.ok(error.length < 500, String(error.length));
  }
});
