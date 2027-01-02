import { test } from "node:test";
import assert from "node:assert/strict";
import type { BatchFacts, HeadPlace } from "./pr-check-plan.ts";
import { checkDocument, checkLines, checkedBranches } from "./pr-check-plan.ts";
import type { BranchChecks } from "./pr-checks-plan.ts";
import { branchChecks } from "./pr-checks-plan.ts";
import { conflictIn, conflictText } from "./pr-conflicts-plan.ts";
import { nameProblems, notChecked, problem } from "./pr-problems-plan.ts";

// SND-R2: what nbs pr --check prints: each branch's line, its pull request, its problems, then the count.

const TIP = "3f2c1d0".padEnd(40, "0");
const PASSED: BranchChecks = { state: "full-pass", at: "2026-12-24T09:48:00Z", age: 720 };
const linesOf = (facts: Partial<BatchFacts>): string[] =>
  checkLines(checkedBranches({ names: [], problems: [], entries: [], bases: [], nothing: [], tips: new Map(), pullRequests: new Map(), lastPullRequests: new Map(), checks: new Map(), vmWork: new Map(), copyAge: null, ...facts }), facts.copyAge ?? null);

test("SND-R2: each branch has its tip, base and title on its line, in the order of the names, then the count", () => {
  const lines = linesOf({
    names: ["feat/b", "feat/a"],
    entries: [
      { name: "feat/a", title: "feat(send): list" },
      { name: "feat/b", title: "feat(send): check" },
    ],
    bases: [
      { name: "feat/a", base: "main" },
      { name: "feat/b", base: "feat/a" },
    ],
    tips: new Map([
      ["feat/a", TIP],
      ["feat/b", "9a0b7e4".padEnd(40, "1")],
    ]),
    checks: new Map([
      ["feat/a", PASSED],
      ["feat/b", PASSED],
    ]),
    copyAge: 60,
  });
  assert.deepEqual(lines.filter((line) => !/^ {2}checks: |^the state copy/.test(line)), ["feat/b  9a0b7e4 -> feat/a  feat(send): check", "  ready", "feat/a  3f2c1d0 -> main  feat(send): list", "  ready", "2 ready"]);
});

test("SND-R2: a branch's problems are under its line; what isn't known is said, never guessed", () => {
  const lines = linesOf({
    names: ["feature/x", "feat/none", "fix/untitled", "feat/top"],
    problems: [
      ...nameProblems(["feature/x"]),
      problem("feat/none", "the mailbox has no branch feat/none"),
      problem("fix/untitled", ["no title. By hand:", "git fetch"]),
      problem("feat/top", "left out"),
      notChecked("feat/top", "its title and pull request", "no base is known for it"),
    ],
    bases: [
      { name: "fix/untitled", base: "main" },
      { name: "feat/top", base: null },
    ],
    tips: new Map([
      ["fix/untitled", TIP],
      ["feat/top", TIP],
    ]),
  });
  assert.equal(lines[0], "feature/x");
  assert.match(lines[1] ?? "", /^ {2}problem: not a branch the gate accepts/);
  assert.match(lines[2] ?? "", /^ {2}not checked: /);
  assert.equal(lines[3], "  not ready: 1 problem");
  assert.deepEqual(lines.slice(4), [
    "feat/none",
    "  problem: the mailbox has no branch feat/none",
    "  not ready: 1 problem",
    "fix/untitled  3f2c1d0 -> main  (no usable title)",
    "  problem: no title. By hand:",
    "    git fetch",
    "  not ready: 1 problem",
    "feat/top  3f2c1d0 -> (base not known)",
    "  problem: left out",
    "  not checked: its title and pull request (no base is known for it)",
    "  not ready: 1 problem",
    "4 with problems",
  ]);
});

test("SND-R2: an open pull request is said with where its head stands against the mailbox's tip", () => {
  const lineFor = (place: HeadPlace): string | undefined =>
    linesOf({
      names: ["feat/a"],
      entries: [{ name: "feat/a", title: "feat: a" }],
      bases: [{ name: "feat/a", base: "main" }],
      tips: new Map([["feat/a", TIP]]),
      pullRequests: new Map([["feat/a", { number: 12, url: null, head: null, place }]]),
    })[1];
  assert.equal(lineFor("same"), "  pull request #12 open, at the mailbox's tip");
  assert.equal(lineFor("behind"), "  pull request #12 open, behind the mailbox's tip");
  assert.equal(lineFor("ahead"), "  pull request #12 open, with commits the mailbox's branch lacks");
  assert.equal(lineFor("diverged"), "  pull request #12 open, each holding commits the other lacks");
  assert.equal(lineFor("elsewhere"), "  pull request #12 open, with commits the mailbox's branch lacks");
  assert.equal(lineFor("unknown"), "  pull request #12 open, its head not given by GitHub");
});

test("SND-R2: a branch already in main is said and not counted; nothing to check is one line", () => {
  assert.deepEqual(linesOf({ names: ["feat/done"], nothing: [{ name: "feat/done" }], tips: new Map([["feat/done", TIP]]) }), ["feat/done's tip is already in main: nothing to send"]);
  assert.deepEqual(linesOf({}), ["every branch of the mailbox is in its main: nothing to check"]);
});

test("SND-R2: a branch or base name longer than 200 characters is cut in the branch's line", () => {
  const [branch, base] = [`feat/${"a".repeat(300)}`, `fix/${"b".repeat(300)}`];
  const lineFor = (name: string): string | undefined => linesOf({ names: [name], entries: [{ name, title: "feat: a" }], bases: [{ name, base }], tips: new Map([[name, TIP]]) })[0];
  assert.equal(lineFor(branch), `${branch.slice(0, 200)}…  3f2c1d0 -> ${base.slice(0, 200)}…  feat: a`);
  assert.equal(linesOf({ names: [branch], nothing: [{ name: branch }], tips: new Map([[branch, TIP]]) })[0], `${branch.slice(0, 200)}…'s tip is already in main: nothing to send`);
  const whole = branch.slice(0, 200);
  assert.equal(lineFor(whole), `${whole}  3f2c1d0 -> ${base.slice(0, 200)}…  feat: a`);
});

test("SND-R2: a title is shown whole, up to GitHub's 256 characters, and makes no line of its own", () => {
  const titled = (title: string): string[] =>
    linesOf({ names: ["feat/a"], entries: [{ name: "feat/a", title }], bases: [{ name: "feat/a", base: "main" }], tips: new Map([["feat/a", TIP]]), checks: new Map([["feat/a", PASSED]]) }).filter((line) => !/^ {2}checks: |^the state copy/.test(line));
  const forged = titled("feat: a\u202e\nfix/forged");
  assert.deepEqual(forged.slice(1), ["  ready", "1 ready"]);
  assert.match(forged[0] ?? "", /feat: a\\u202e\\nfix\/forged$/);
  const long = `feat: ${"a".repeat(250)}`;
  assert.equal(titled(long)[0], `feat/a  3f2c1d0 -> main  ${long}`);
});

test("SND-R8: a title of another type than the branch's is said right under the branch's line; it is no problem", () => {
  const lines = linesOf({
    names: ["feat/a", "feat/b"],
    entries: [
      { name: "feat/a", title: "fix(send): keep the commit" },
      { name: "feat/b", title: "feat(send): list" },
    ],
    bases: [
      { name: "feat/a", base: "main" },
      { name: "feat/b", base: "main" },
    ],
    tips: new Map([
      ["feat/a", TIP],
      ["feat/b", TIP],
    ]),
    pullRequests: new Map([["feat/a", { number: 12, url: null, head: null, place: "behind" }]]),
    checks: new Map([
      ["feat/a", PASSED],
      ["feat/b", PASSED],
    ]),
  });
  const at = lines.indexOf("feat/a  3f2c1d0 -> main  fix(send): keep the commit");
  assert.deepEqual(lines.slice(at + 1, at + 3), ["  title: type fix, branch type feat", "  pull request #12 open, behind the mailbox's tip"]);
  assert.equal(lines.filter((line) => line.includes("branch type")).length, 1);
  assert.equal(lines.at(-1), "2 ready");
});

test("SND-R3: the state copy's age comes first, once; each branch to send says what its record proves, under its problems", () => {
  const now = "2026-12-24T10:00:00.000Z";
  const passed = { sha: TIP, result: "pass", kind: "full", level: "full", at: "2026-12-24T09:48:00Z", log: "" } as const;
  const lines = linesOf({
    names: ["feat/a", "fix/untitled", "feat/done", "feat/none"],
    problems: [problem("fix/untitled", "no title"), problem("feat/none", "the mailbox has no branch feat/none")],
    entries: [{ name: "feat/a", title: "feat: a" }],
    bases: [
      { name: "feat/a", base: "main" },
      { name: "fix/untitled", base: "main" },
    ],
    nothing: [{ name: "feat/done" }],
    tips: new Map([
      ["feat/a", TIP],
      ["fix/untitled", TIP],
      ["feat/done", TIP],
    ]),
    pullRequests: new Map([["feat/a", { number: 12, url: null, head: null, place: "same" }]]),
    checks: new Map([
      ["feat/a", branchChecks(passed, TIP, now)],
      ["fix/untitled", branchChecks(null, TIP, now)],
    ]),
    copyAge: 4800,
  });
  assert.deepEqual(lines, [
    "the state copy is 1 h 20 min old: stale",
    "feat/a  3f2c1d0 -> main  feat: a",
    "  pull request #12 open, at the mailbox's tip",
    "  checks: full check passed at this tip (12 min ago)",
    "  not ready: its pull request #12 already has its tip",
    "fix/untitled  3f2c1d0 -> main  (no usable title)",
    "  problem: no title",
    "  checks: no record",
    "  not ready: 1 problem",
    "feat/done's tip is already in main: nothing to send",
    "feat/none",
    "  problem: the mailbox has no branch feat/none",
    "  not ready: 1 problem",
    "1 not ready, 2 with problems",
  ]);
});

test("SND-R5: a branch's reasons are on one line; the count tells the ready, the not ready and those with problems", () => {
  const names = ["feat/a", "feat/b", "feat/c", "fix/d"];
  const lines = linesOf({
    names,
    problems: [problem("fix/d", "no title")],
    entries: names.map((name) => ({ name, title: "feat: a change" })),
    bases: [
      { name: "feat/a", base: "main" },
      { name: "feat/b", base: "main" },
      { name: "feat/c", base: "feat/b" },
      { name: "fix/d", base: "main" },
    ],
    tips: new Map(names.map((name) => [name, TIP])),
    checks: new Map(names.map((name) => [name, name === "feat/a" ? PASSED : branchChecks(null, TIP, "2026-12-24T10:00:00.000Z")])),
  });
  assert.deepEqual(lines.filter((line) => /ready/.test(line)), [
    "  ready",
    "  not ready: no full check at its tip",
    "  not ready: no full check at its tip; its base feat/b isn't ready",
    "  not ready: 1 problem",
    "1 ready, 2 not ready, 1 with problems",
  ]);
});

test("SND-R9, SND-Q9: the work a branch has in its VM is under its checks; what will move its tip makes it not ready", () => {
  const names = ["feat/a", "feat/b", "feat/c"];
  const lines = linesOf({
    names,
    entries: names.map((name) => ({ name, title: "feat: a change" })),
    bases: names.map((name) => ({ name, base: "main" })),
    tips: new Map(names.map((name) => [name, TIP])),
    checks: new Map(names.map((name) => [name, name === "feat/b" ? branchChecks(null, TIP, "2026-12-24T10:00:00.000Z") : PASSED])),
    vmWork: new Map([
      [
        "feat/a",
        [
          { text: "its tip will move: a correction is waiting", moves: true },
          { text: "its tip will move: an upkeep is due", moves: true },
        ],
      ],
      ["feat/b", [{ text: "its tip will move: an attempt is running", moves: true }]],
      ["feat/c", [{ text: "it can't follow main: conflicts", moves: false }]],
    ]),
  });
  assert.deepEqual(lines.slice(1), [
    "feat/a  3f2c1d0 -> main  feat: a change",
    "  checks: full check passed at this tip (12 min ago)",
    "  vm: its tip will move: a correction is waiting",
    "  vm: its tip will move: an upkeep is due",
    "  not ready: work waiting in its VM",
    "feat/b  3f2c1d0 -> main  feat: a change",
    "  checks: no record",
    "  vm: its tip will move: an attempt is running",
    "  not ready: no full check at its tip; work waiting in its VM",
    "feat/c  3f2c1d0 -> main  feat: a change",
    "  checks: full check passed at this tip (12 min ago)",
    "  vm: it can't follow main: conflicts",
    "  ready",
    "1 ready, 2 not ready",
  ]);
});

// SND-R4: the same value as one JSON document.

const NOW = "2026-12-24T10:00:00.000Z";
const checked = (facts: Partial<BatchFacts>) =>
  checkedBranches({ names: [], problems: [], entries: [], bases: [], nothing: [], tips: new Map(), pullRequests: new Map(), lastPullRequests: new Map(), checks: new Map(), vmWork: new Map(), copyAge: null, ...facts });
const documentOf = (facts: Partial<BatchFacts>) => checkDocument(checked(facts), { project: "shop", at: NOW, copyAge: facts.copyAge ?? null });

test("SND-R4: a stack as one document: each branch with every field of the contract, in the order of the names", () => {
  const [tipA, tipB, headB] = ["a", "b", "c"].map((digit) => digit.repeat(40)) as [string, string, string];
  const facts: Partial<BatchFacts> = {
    names: ["feat/a", "feat/b"],
    entries: [
      { name: "feat/a", title: "feat(send): list" },
      { name: "feat/b", title: "fix(send): keep the commit" },
    ],
    bases: [
      { name: "feat/a", base: "main" },
      { name: "feat/b", base: "feat/a" },
    ],
    tips: new Map([
      ["feat/a", tipA],
      ["feat/b", tipB],
    ]),
    pullRequests: new Map([["feat/b", { number: 123, url: "https://example.invalid/pr/123", head: headB, place: "behind" as const }]]),
    checks: new Map([
      ["feat/a", PASSED],
      ["feat/b", { state: "older-tip" as const, at: "2026-12-24T08:00:00Z", age: 7200 }],
    ]),
    vmWork: new Map([
      ["feat/a", [{ text: "it can't follow main: conflicts in a.ts", moves: false }]],
      ["feat/b", [{ text: "its tip will move: a correction is waiting", moves: true }]],
    ]),
    copyAge: 4800,
  };
  const expected = {
    version: 1,
    project: "shop",
    at: NOW,
    copyAge: 4800,
    branches: [
      { branch: "feat/a", tip: tipA, base: "main", title: "feat(send): list", problems: [], checks: { state: "full-pass", at: "2026-12-24T09:48:00Z" }, vmWork: ["it can't follow main: conflicts in a.ts"], ready: true, notReady: [], conflicts: [], pullRequest: null },
      {
        branch: "feat/b",
        tip: tipB,
        base: "feat/a",
        title: "fix(send): keep the commit",
        problems: [],
        checks: { state: "older-tip", at: "2026-12-24T08:00:00Z" },
        vmWork: ["its tip will move: a correction is waiting"],
        ready: false,
        notReady: ["no full check at its tip", "work waiting in its VM"],
        conflicts: [],
        pullRequest: { number: 123, url: "https://example.invalid/pr/123", head: headB },
      },
    ],
  };
  assert.deepEqual(documentOf(facts), expected);
  assert.deepEqual(JSON.parse(JSON.stringify(documentOf(facts))), expected, "nothing is lost once printed");
});

test("SND-R4: a problem is one line of text, a check that couldn't run is said as such; what isn't known is null", () => {
  const document = documentOf({
    names: ["feat/none", "fix/untitled"],
    problems: [problem("feat/none", "the mailbox has no branch feat/none"), notChecked("feat/none", "its title", "no such branch"), problem("fix/untitled", ["no title\nfeat/fake", "git push origin fix/untitled"])],
    bases: [{ name: "fix/untitled", base: null }],
    tips: new Map([["fix/untitled", TIP]]),
    checks: new Map([["fix/untitled", branchChecks(null, TIP, NOW)]]),
  });
  const none = { state: "none", at: null };
  const unknown = { base: null, title: null, checks: none, vmWork: [], ready: false, notReady: ["1 problem"], conflicts: [], pullRequest: null };
  const [missing, untitled] = document.branches;
  assert.equal(document.copyAge, null);
  assert.deepEqual(missing, { branch: "feat/none", tip: null, problems: ["the mailbox has no branch feat/none", "not checked: its title (no such branch)"], ...unknown });
  assert.equal(untitled?.problems.length, 1, "the commands to finish by hand are left out");
  assert.match(untitled?.problems[0] ?? "", /^no title[^\n]*feat\/fake$/);
  assert.deepEqual({ ...untitled, problems: [] }, { branch: "fix/untitled", tip: TIP, problems: [], ...unknown });
});

test("SND-R4: a title is carried as it is, the serializer escapes it; a pull request without a head commit has it null", () => {
  const [branch] = documentOf({
    names: ["feat/a"],
    entries: [{ name: "feat/a", title: "feat(a): one\u202etwo" }],
    bases: [{ name: "feat/a", base: "main" }],
    tips: new Map([["feat/a", TIP]]),
    checks: new Map([["feat/a", PASSED]]),
    pullRequests: new Map([["feat/a", { number: 4, url: null, head: "not a commit", place: "unknown" as const }]]),
  }).branches;
  assert.equal(branch?.title, "feat(a): one\u202etwo");
  assert.deepEqual(branch?.pullRequest, { number: 4, url: null, head: null });
});

test("SND-R4: a branch's name is never cut: it is what the reader finds the branch by", () => {
  const [top, below] = [`feat/${"a".repeat(220)}`, `feat/${"b".repeat(220)}`];
  const [branch] = documentOf({ names: [top], bases: [{ name: top, base: below }], tips: new Map([[top, TIP]]) }).branches;
  assert.deepEqual([branch?.branch, branch?.base], [top, below]);
});

test("SND-R4: a branch already in main is not ready and says why; nothing to check is a document without a branch", () => {
  const [merged] = documentOf({ names: ["feat/a"], nothing: [{ name: "feat/a" }], tips: new Map([["feat/a", TIP]]) }).branches;
  assert.deepEqual([merged?.ready, merged?.notReady, merged?.checks], [false, ["its tip is already in main"], { state: "none", at: null }]);
  assert.deepEqual(documentOf({ copyAge: 60 }), { version: 1, project: "shop", at: NOW, copyAge: 60, branches: [] });
});

test("SND-R4: the text and the document say the same of one value", () => {
  const facts: Partial<BatchFacts> = {
    names: ["feat/a", "feat/b"],
    problems: [problem("feat/b", "feat/b is checked out")],
    bases: [
      { name: "feat/a", base: "main" },
      { name: "feat/b", base: "feat/a" },
    ],
    tips: new Map([
      ["feat/a", TIP],
      ["feat/b", TIP],
    ]),
    checks: new Map([
      ["feat/a", PASSED],
      ["feat/b", PASSED],
    ]),
  };
  const lines = checkLines(checked(facts), null);
  const { branches } = documentOf(facts);
  assert.equal(lines.filter((line) => line === "  ready").length, branches.filter(({ ready }) => ready).length);
  for (const { problems, notReady } of branches) {
    for (const text of problems) assert.ok(lines.includes(`  problem: ${text}`), text);
    if (notReady.length) assert.ok(lines.includes(`  not ready: ${notReady.join("; ")}`), notReady.join("; "));
  }
});

test("SND-R13: a conflict is the last line before the branch's readiness, in the document too, and is no problem", () => {
  const facts: Partial<BatchFacts> = {
    names: ["feat/a"],
    entries: [{ name: "feat/a", title: "feat: a" }],
    bases: [{ name: "feat/a", base: "main" }],
    tips: new Map([["feat/a", TIP]]),
    checks: new Map([["feat/a", PASSED]]),
    unmergeable: new Map([["feat/a", conflictIn("main", ["x\ny", "b"])]]),
  };
  const lines = linesOf(facts);
  assert.equal(lines.at(-3), `  ${conflictText(conflictIn("main", ["x\ny", "b"]))}`);
  assert.deepEqual(lines.slice(-2), ["  not ready: conflicts with main", "1 not ready"]);
  const [branch] = documentOf(facts).branches;
  assert.deepEqual([branch?.conflicts, branch?.notReady, branch?.problems], [[{ with: "main", files: ["x\ny", "b"], more: 0 }], ["conflicts with main"], []]);
});

test("SND-R13: conflicts that weren't checked are said once, before the branches", () => {
  const facts: Partial<BatchFacts> = { names: ["feat/a"], bases: [{ name: "feat/a", base: "main" }], tips: new Map([["feat/a", TIP]]), checks: new Map([["feat/a", PASSED]]) };
  const lines = checkLines(checked(facts), 60, { mergesSkipped: "this git is too old" });
  assert.equal(lines.filter((line) => /conflicts.*not checked: this git is too old/.test(line)).length, 1);
  assert.ok(lines.findIndex((line) => /not checked: this git/.test(line)) < lines.findIndex((line) => line.startsWith("feat/a")));
});

test("SND-R13: a merge git couldn't make is no conflict of the document, whose branch isn't ready", () => {
  const [branch] = documentOf({ names: ["feat/a"], bases: [{ name: "feat/a", base: "main" }], tips: new Map([["feat/a", TIP]]), checks: new Map([["feat/a", PASSED]]), unmergeable: new Map([["feat/a", { error: "fatal: x" }]]) }).branches;
  assert.deepEqual([branch?.conflicts, branch?.ready, branch?.notReady.length], [[], false, 1]);
});
