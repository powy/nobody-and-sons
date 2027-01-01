import { test } from "node:test";
import assert from "node:assert/strict";
import type { BatchFacts, HeadPlace } from "./pr-check-plan.ts";
import { checkLines, checkedBranches } from "./pr-check-plan.ts";
import { branchChecks } from "./pr-checks-plan.ts";
import { nameProblems, notChecked, problem } from "./pr-problems-plan.ts";

// SND-R2: what nbs pr --check prints: each branch's line, its pull request, its problems, then the count.

const TIP = "3f2c1d0".padEnd(40, "0");
const linesOf = (facts: Partial<BatchFacts>): string[] =>
  checkLines(checkedBranches({ names: [], problems: [], entries: [], bases: [], nothing: [], tips: new Map(), pullRequests: new Map(), checks: new Map(), copyAge: null, ...facts }), facts.copyAge ?? null);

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
  });
  assert.deepEqual(lines, ["feat/b  9a0b7e4 -> feat/a  feat(send): check", "feat/a  3f2c1d0 -> main  feat(send): list", "no problem in 2 branches: nothing was pushed"]);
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
  assert.deepEqual(lines.slice(3), [
    "feat/none",
    "  problem: the mailbox has no branch feat/none",
    "fix/untitled  3f2c1d0 -> main  (no usable title)",
    "  problem: no title. By hand:",
    "    git fetch",
    "feat/top  3f2c1d0 -> (base not known)",
    "  problem: left out",
    "  not checked: its title and pull request (no base is known for it)",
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
    linesOf({ names: ["feat/a"], entries: [{ name: "feat/a", title }], bases: [{ name: "feat/a", base: "main" }], tips: new Map([["feat/a", TIP]]) });
  const forged = titled("feat: a\u202e\nfix/forged");
  assert.equal(forged.length, 2);
  assert.match(forged[0] ?? "", /feat: a\\u202e\\nfix\/forged$/);
  const long = `feat: ${"a".repeat(250)}`;
  assert.equal(titled(long)[0], `feat/a  3f2c1d0 -> main  ${long}`);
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
    "fix/untitled  3f2c1d0 -> main  (no usable title)",
    "  problem: no title",
    "  checks: no record",
    "feat/done's tip is already in main: nothing to send",
    "feat/none",
    "  problem: the mailbox has no branch feat/none",
  ]);
});
