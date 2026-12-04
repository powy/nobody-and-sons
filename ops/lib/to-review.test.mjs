import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_REPORTS, MAX_SUBJECT, markdownCell, parseBranchRefs, reviewQueue } from "./to-review.mjs";

const NOW = new Date("2026-12-04T15:00:00Z");
const branch = (fields) => ({ name: "feat/x", ahead: 1, lastCommit: Date.parse("2026-12-04T10:00:00Z") / 1000, subject: "feat: x", reports: [], ...fields });

test("HRLY-R4, HRLY-D2: a title, the generation time, one section per project in name order", () => {
  const text = reviewQueue([{ name: "shop", branches: [] }, { name: "blog", branches: [branch({})] }], NOW);
  assert.match(text, /^# To review\n/);
  assert.match(text, /2026-12-04 15:00 UTC/);
  assert.ok(text.indexOf("## blog") < text.indexOf("## shop"));
});

test("HRLY-R4: branches with the same last commit time are in name order", () => {
  const text = reviewQueue([{ name: "shop", branches: [branch({ name: "fix/b" }), branch({ name: "feat/a" })] }], NOW);
  assert.ok(text.indexOf("feat/a") < text.indexOf("fix/b"));
});

test("HRLY-R4, HRLY-D2: a project's waiting branches in a table, oldest last commit first", () => {
  const text = reviewQueue([{ name: "shop", branches: [branch({ name: "feat/new", lastCommit: 2000 }), branch({ name: "fix/old", lastCommit: 1000, ahead: 3, subject: "fix: old" })] }], NOW);
  assert.match(text, /^\| Branch \| Ahead \| Committer date \(UTC, set in the VM\) \| Subject \| Reports \|$/m);
  assert.ok(text.indexOf("fix/old") < text.indexOf("feat/new"));
  assert.match(text, /^\| fix\/old \| 3 \| 1970-01-01 00:16 \| fix: old \| {2}\|$/m);
});

test("HRLY-R4: a branch with nothing ahead of main isn't waiting; a project without waiting branches says so", () => {
  const text = reviewQueue([{ name: "shop", branches: [branch({ ahead: 0 })] }], NOW);
  assert.doesNotMatch(text, /feat\/x/);
  assert.match(text, /## shop\n\nNothing waiting\./);
});

test("HRLY-R4: the reports a branch adds are listed", () => {
  const text = reviewQueue([{ name: "shop", branches: [branch({ reports: ["docs/reports/A/S1_x.md", "docs/reports/A/S2_y.md"] })] }], NOW);
  assert.match(text, /docs\/reports\/A\/S1_x\.md<br>docs\/reports\/A\/S2_y\.md/);
});

test("HRLY-R3, HRLY-D2: a project whose mailbox can't be read says why, escaped, its section kept", () => {
  const text = reviewQueue([{ name: "shop", branches: null, error: "no such repo <x>" }], NOW);
  assert.match(text, /## shop\n\nCould not be read: no such repo &lt;x&gt;/);
});

test("HRLY-R4, VM-D16: text from a branch is made printable and can't break the table, inject HTML or disguise a link", () => {
  assert.equal(markdownCell("a|b"), "a\\|b");
  assert.equal(markdownCell("x\u001b]52;c;y\u0007"), "x?\\]52;c;y?");
  assert.equal(markdownCell("<img src=x onerror=1>"), "&lt;img src=x onerror=1&gt;");
  assert.equal(markdownCell("two\nlines\r"), "two lines?");
  assert.equal(markdownCell("a\\|b"), "a\\\\\\|b");
  assert.equal(markdownCell("[Approved](https://evil) ![](x) `code`"), "\\[Approved\\](https://evil) \\!\\[\\](x) \\`code\\`");
  const text = reviewQueue([{ name: "shop", branches: [branch({ subject: "evil | <b>x</b>" })] }], NOW);
  assert.match(text, /evil \\\| &lt;b&gt;x&lt;\/b&gt;/);
});

test("HRLY-R4: a commit date out of range (set by the VM) never stops the pass: shown as ?, listed last", () => {
  const text = reviewQueue([{ name: "shop", branches: [branch({ name: "feat/odd", lastCommit: 99999999999999999 }), branch({ name: "feat/a" }), branch({ name: "feat/nan", lastCommit: Number.NaN })] }], NOW);
  assert.match(text, /^\| feat\/odd \| 1 \| \? \|/m);
  assert.ok(text.indexOf("feat/a") < text.indexOf("feat/odd") && text.indexOf("feat/a") < text.indexOf("feat/nan"));
});

test("HRLY-R3: a branch that can't be read is a row saying why; the project's other branches stay", () => {
  const text = reviewQueue([{ name: "shop", branches: [branch({ name: "feat/a" }), { name: "feat/bad", error: "fatal: <no merge base>" }] }], NOW);
  assert.match(text, /^\| feat\/bad \| \? \| \? \| Could not be read: fatal: &lt;no merge base&gt; \| {2}\|$/m);
  assert.match(text, /feat\/a/);
});

test("HRLY-R4: a project with more branches than are read says how many were left out", () => {
  const text = reviewQueue([{ name: "shop", branches: [branch({})], notRead: 42 }], NOW);
  assert.match(text, /42 more branches not read\./);
});

test("HRLY-R4: long subjects and long report lists are cut, saying so", () => {
  const text = reviewQueue([{ name: "shop", branches: [branch({ subject: "x".repeat(5000), reports: Array.from({ length: MAX_REPORTS + 5 }, (_, i) => `docs/reports/A/S${i}.md`) })] }], NOW);
  assert.ok(text.includes(`${"x".repeat(MAX_SUBJECT)}…`));
  assert.ok(!text.includes("x".repeat(MAX_SUBJECT + 1)));
  assert.match(text, /\+5 more/);
  assert.equal(MAX_SUBJECT, 200);
  assert.equal(MAX_REPORTS, 20);
});

test("HRLY-R4: invisible format characters (bidi overrides, zero-width, line separators) become ?", () => {
  assert.equal(markdownCell("a\u202eb\u2066c\u200bd\ufeffe\u2028f"), "a?b?c?d?e?f");
});

test("HRLY-D2: projects and ties in code-point order, whatever the locale", () => {
  const text = reviewQueue([{ name: "b", branches: [] }, { name: "B", branches: [] }, { name: "a", branches: [] }], NOW);
  assert.ok(text.indexOf("## B") < text.indexOf("## a") && text.indexOf("## a") < text.indexOf("## b"));
});

test("HRLY-D1: branch refs from for-each-ref, main left out, only refs/heads", () => {
  assert.deepEqual(parseBranchRefs("refs/heads/main\nrefs/heads/feat/a\nrefs/tags/v1\nrefs/heads/fix/b\n\n"), ["feat/a", "fix/b"]);
});
