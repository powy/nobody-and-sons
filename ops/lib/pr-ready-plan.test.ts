import { test } from "node:test";
import assert from "node:assert/strict";
import type { BatchFacts, CheckedBranch, HeadPlace, OpenPullRequest } from "./pr-check-plan.ts";
import { checkedBranches } from "./pr-check-plan.ts";
import type { BranchChecks } from "./pr-checks-plan.ts";
import { conflictIn } from "./pr-conflicts-plan.ts";
import type { Unmergeable } from "./pr-conflicts-plan.ts";
import { notChecked, problem } from "./pr-problems-plan.ts";
import type { LastPullRequest } from "./pr-ready-plan.ts";
import { choiceLine, endOf, lastEndedPr, leftOutLines, nothingReadyLine } from "./pr-ready-plan.ts";

// SND-R5: which branches are ready, and why the others wait.

const PASSED: BranchChecks = { state: "full-pass", at: "2026-12-24T09:48:00Z", age: 720 };
const NO_RECORD: BranchChecks = { state: "none", at: null, age: null, missing: "no record" };
const openPr = (number: number, place: HeadPlace): OpenPullRequest => ({ number, url: null, head: null, place });

/** Branches given as [name, base], each with a title and a full pass at its tip unless `facts` says otherwise. */
const judged = (branches: Array<[string, string | null]>, facts: Partial<BatchFacts> = {}): CheckedBranch[] => {
  const names = branches.map(([name]) => name);
  return checkedBranches({
    names,
    problems: [],
    entries: names.map((name) => ({ name, title: "feat: a change" })),
    bases: branches.map(([name, base]) => ({ name, base })),
    nothing: [],
    tips: new Map(names.map((name) => [name, "a".repeat(40)])),
    pullRequests: new Map(),
    lastPullRequests: new Map(),
    vmWork: new Map(),
    copyAge: null,
    ...facts,
    checks: new Map([...names.map((name): [string, BranchChecks] => [name, PASSED]), ...(facts.checks ?? [])]),
  });
};
const reasons = (...given: Parameters<typeof judged>): Record<string, string[]> => Object.fromEntries(judged(...given).map(({ branch, notReady }) => [branch, notReady]));

test("SND-R5: in a stack of four whose third branch has no full pass, the first two are ready and the others say why not", () => {
  const stack: Array<[string, string]> = [
    ["feat/one", "main"],
    ["feat/two", "feat/one"],
    ["feat/three", "feat/two"],
    ["feat/four", "feat/three"],
  ];
  const expected = { "feat/one": [], "feat/two": [], "feat/three": ["no full check at its tip"], "feat/four": ["its base feat/three isn't ready"] };
  assert.deepEqual(reasons(stack, { checks: new Map([["feat/three", NO_RECORD]]) }), expected);
  assert.deepEqual(reasons(stack.toReversed(), { checks: new Map([["feat/three", NO_RECORD]]) }), expected);
});

test("SND-R5, SND-D2: only a full pass at the tip is one", () => {
  for (const state of ["older-tip", "light-only", "failed"] as const) {
    assert.deepEqual(reasons([["feat/a", "main"]], { checks: new Map([["feat/a", { state, at: null, age: null }]]) }), { "feat/a": ["no full check at its tip"] }, state);
  }
});

test("SND-R5: a branch's problems are its one reason, counted; what couldn't be checked is not one more", () => {
  const problems = [problem("feat/a", "no title"), problem("feat/a", "checked out"), notChecked("feat/a", "its base", "why"), problem("feat/c", "left out")];
  assert.deepEqual(reasons([["feat/a", "main"], ["feat/b", "feat/a"], ["feat/c", "main"]], { problems, checks: new Map([["feat/a", NO_RECORD]]) }), {
    "feat/a": ["2 problems"],
    "feat/b": ["its base feat/a isn't ready"],
    "feat/c": ["1 problem"],
  });
  assert.deepEqual(reasons([["feat/a", null]], { problems: [notChecked("feat/a", "its title and pull request", "no base is known for it")] }), { "feat/a": ["its base is not known"] });
});

test("SND-R5: every reason is given, the checks' first, then its pull request's and its base's", () => {
  const facts = { checks: new Map([["feat/a", NO_RECORD], ["feat/b", NO_RECORD]]), pullRequests: new Map([["feat/b", openPr(6, "same")]]) };
  assert.deepEqual(reasons([["feat/a", "main"], ["feat/b", "feat/a"]], facts)["feat/b"], ["no full check at its tip", "its pull request #6 already has its tip", "its base feat/a isn't ready"]);
});

test("SND-R5: a branch the mailbox lacks, or already in main, is not ready", () => {
  const branches = checkedBranches({
    names: ["feat/none", "feat/done"],
    problems: [problem("feat/none", "the mailbox has no branch feat/none")],
    entries: [],
    bases: [],
    nothing: [{ name: "feat/done" }],
    tips: new Map([["feat/done", "a".repeat(40)]]),
    pullRequests: new Map(),
    lastPullRequests: new Map(),
    checks: new Map(),
    vmWork: new Map(),
    copyAge: null,
  });
  assert.deepEqual(branches.map(({ notReady }) => notReady), [["1 problem"], ["its tip is already in main"]]);
});

test("SND-R5: an open pull request leaves something to send only when its head is behind the mailbox's tip", () => {
  const withPr = (place: HeadPlace) => reasons([["feat/a", "main"]], { pullRequests: new Map([["feat/a", openPr(5, place)]]) })["feat/a"];
  assert.deepEqual(withPr("behind"), []);
  assert.deepEqual(withPr("same"), ["its pull request #5 already has its tip"]);
  assert.deepEqual(withPr("ahead"), ["its pull request #5 already has its tip"]);
  assert.deepEqual(withPr("diverged"), ["its pull request #5 and the mailbox's branch each hold commits the other lacks"]);
  assert.deepEqual(withPr("elsewhere"), ["its pull request #5's head is a commit neither the mailbox nor the checkout has"]);
  assert.deepEqual(withPr("unknown"), ["GitHub gave no head for its pull request #5"]);
});

test("SND-R5, SND-Q2, PRM-D21: a base that isn't ready counts when its open pull request holds its tip", () => {
  const onBase = (place: HeadPlace, checks: BranchChecks) =>
    reasons([["feat/a", "main"], ["feat/b", "feat/a"]], { pullRequests: new Map([["feat/a", openPr(5, place)]]), checks: new Map([["feat/a", checks]]) })["feat/b"];
  assert.deepEqual(onBase("same", NO_RECORD), []);
  assert.deepEqual(onBase("ahead", NO_RECORD), []);
  assert.deepEqual(onBase("behind", PASSED), [], "the base is ready in the same run");
  assert.deepEqual(onBase("behind", NO_RECORD), ["its base feat/a isn't ready, and its pull request #5 lacks its last commits"]);
  for (const place of ["diverged", "elsewhere", "unknown"] as const) assert.deepEqual(onBase(place, PASSED), ["its base feat/a isn't ready, and its pull request #5 isn't known to hold its tip"], place);
});

test("SND-R5: a base left out of a check's names counts by its open pull request", () => {
  assert.deepEqual(reasons([["feat/b", "feat/a"]], { pullRequests: new Map([["feat/a", openPr(5, "same")]]) }), { "feat/b": [] });
});

test("SND-R5, SND-Q8: a pull request closed, or merged by a squash, keeps its branch out; work since a merge commit doesn't", () => {
  const after = (end: LastPullRequest["end"]) => reasons([["feat/a", "main"]], { lastPullRequests: new Map([["feat/a", { number: 5, end }]]) })["feat/a"];
  assert.deepEqual(after("closed"), ["its pull request #5 was closed"]);
  assert.deepEqual(after("notInMain"), ["its pull request #5 was merged, its commits not in main"]);
  assert.deepEqual(after("nothingSince"), ["its pull request #5 was merged, with no work since"]);
  assert.deepEqual(after("workedSince"), []);
});

test("SND-Q8: a branch's last ended pull request decides, and how it ended", () => {
  const [merged, closed] = [{ number: 4, state: "MERGED" }, { number: 6, state: "CLOSED" }];
  assert.equal(lastEndedPr([merged, closed]), closed, "closed after a merge");
  assert.equal(lastEndedPr([{ ...closed, number: 3 }, merged]), merged, "merged after a close");
  assert.equal(lastEndedPr([{ number: 9, state: "OPEN" }]), undefined);
  assert.equal(lastEndedPr([]), undefined);
  assert.equal(endOf(closed, { headInMain: true, worked: true }), "closed");
  assert.equal(endOf(merged, { headInMain: false, worked: true }), "notInMain");
  assert.equal(endOf(merged, { headInMain: true, worked: true }), "workedSince");
  assert.equal(endOf(merged, { headInMain: true, worked: false }), "nothingSince");
});

test("SND-R5: the branches left out are named with their reasons, their checks and their problem; the choice's line dates the records", () => {
  const branches = judged([["feat/a", "main"], ["feat/b", "main"], ["feat/c", "feat/b"], ["fix/d", "main"]], {
    problems: [problem("fix/d", "no title\nfeat/forged"), notChecked("fix/d", "its pull request", "why")],
    checks: new Map([["feat/b", { state: "older-tip", at: "2026-12-24T08:00:00Z", age: 7200 }]]),
  });
  assert.equal(choiceLine(4800), "  chosen by the checks records (the state copy is 1 h 20 min old: stale)");
  assert.deepEqual(leftOutLines("shop", branches), [
    "  left out, not ready:",
    "    feat/b: no full check at its tip (checks: passed at an older tip (2 h ago))",
    "    feat/c: its base feat/b isn't ready",
    "    fix/d: 1 problem",
    "      problem: no title\\nfeat/forged",
    "    nbs pr shop --check says the rest of these problems",
  ]);
  assert.deepEqual(leftOutLines("shop", judged([["feat/a", "main"]])), []);
});

test("SND-R5: a branch left out with several problems gives the first; what is cut is said once", () => {
  const several = Array.from({ length: 9 }, (_, i) => problem("feat/a", `shares commits with feat/${i}`));
  const branches = judged([["feat/a", "main"], ["fix/b", "main"], ["fix/c", null]], { problems: [...several, problem("fix/b", ["no title. By hand:", "git push"]), notChecked("fix/c", "its title", "why")] });
  assert.deepEqual(leftOutLines("shop", branches), [
    "  left out, not ready:",
    "    feat/a: 9 problems",
    "      problem: shares commits with feat/0",
    "    fix/b: 1 problem",
    "      problem: no title. By hand:",
    "    fix/c: its base is not known",
    "      not checked: its title (why)",
    "    nbs pr shop --check says the rest of these problems",
  ]);
  assert.equal(leftOutLines("shop", judged([["fix/b", "main"]], { problems: [problem("fix/b", "left out")] })).length, 3, "nothing cut, nothing said");
});

test("SND-R5: nothing ready is one line, which dates the records and says where the reasons are", () => {
  const branches = judged([["feat/a", "main"], ["feat/b", "feat/a"]], { checks: new Map([["feat/a", NO_RECORD]]) });
  assert.equal(nothingReadyLine("shop", branches, null), "none of the 2 branches not in main is ready (the state copy's age is not known): nothing was pushed; nbs pr shop --check says why");
  assert.equal(nothingReadyLine("shop", branches.slice(0, 1), 60), "the 1 branch not in main is not ready (the state copy is 1 min old): nothing was pushed; nbs pr shop --check says why");
  assert.equal(nothingReadyLine("shop", [], null), "every branch of the mailbox is in its main: nothing to send");
});

test("SND-R9: work in its VM leaves a branch and those built on it out, and is said beside its reason", () => {
  const vmWork = new Map([["feat/a", [{ text: "its tip will move: a correction is waiting", moves: true }]]]);
  const stack: Array<[string, string]> = [
    ["feat/a", "main"],
    ["feat/b", "feat/a"],
  ];
  assert.deepEqual(reasons(stack, { vmWork }), { "feat/a": ["work waiting in its VM"], "feat/b": ["its base feat/a isn't ready"] });
  // PRM-D21: its open pull request holds the base's present tip.
  assert.deepEqual(reasons(stack, { vmWork, pullRequests: new Map([["feat/a", openPr(5, "same")]]) })["feat/b"], []);
  assert.deepEqual(leftOutLines("shop", judged(stack, { vmWork, checks: new Map([["feat/a", NO_RECORD]]) })), [
    "  left out, not ready:",
    "    feat/a: no full check at its tip; work waiting in its VM (checks: no record) (vm: its tip will move: a correction is waiting)",
    "    feat/b: its base feat/a isn't ready",
  ]);
  assert.deepEqual(reasons(stack, { vmWork, problems: [problem("feat/a", "no title")] })["feat/a"], ["1 problem"]);
  const several = new Map([
    [
      "feat/a",
      [
        { text: "its tip will move: a correction is waiting", moves: true },
        { text: "its tip will move: an upkeep is due", moves: true },
      ],
    ],
  ]);
  assert.equal(leftOutLines("shop", judged([["feat/a", "main"]], { vmWork: several }))[1], "    feat/a: work waiting in its VM (vm: its tip will move: a correction is waiting; its tip will move: an upkeep is due)");
});

test("SND-R13, SND-R5: a branch that conflicts isn't ready, and --ready says with what and where", () => {
  const unmergeable = new Map([["feat/a", conflictIn("fix/b", ["x.ts", "y.ts"])]]);
  const branches: Array<[string, string]> = [["feat/a", "main"], ["fix/b", "main"]];
  assert.deepEqual(reasons(branches, { unmergeable }), { "feat/a": ["conflicts with fix/b"], "fix/b": [] });
  const [, line] = leftOutLines("shop", judged(branches, { unmergeable }));
  assert.match(line ?? "", /^ {4}feat\/a: conflicts with fix\/b.*x\.ts, y\.ts/);
  assert.deepEqual(reasons(branches, { unmergeable, problems: [problem("feat/a", "no title")] })["feat/a"], ["1 problem"]);
});

test("SND-R13: a branch git can't merge isn't ready either", () => {
  const [reason, ...others] = reasons([["feat/a", "main"]], { unmergeable: new Map([["feat/a", { error: "fatal: x" }]]) })["feat/a"] ?? [];
  assert.match(reason ?? "", /merge/);
  assert.deepEqual(others, []);
});

test("SND-R13: no branch above one that conflicts is ready, though the open pull requests between them hold their tips", () => {
  const stack: Array<[string, string]> = [["feat/one", "main"], ["feat/two", "feat/one"], ["feat/three", "feat/two"]];
  const facts = { unmergeable: new Map([["feat/one", conflictIn("main", ["a"])]]), pullRequests: new Map([["feat/one", openPr(5, "same")], ["feat/two", openPr(6, "same")]]) };
  const found = reasons(stack, facts);
  assert.ok(found["feat/two"]?.includes("its base feat/one isn't ready"), String(found["feat/two"]));
  assert.deepEqual(found["feat/three"], ["its base feat/two isn't ready"]);
});

test("SND-R13: a branch left out says its conflict once, then the files, or git's words", () => {
  const lineOf = (why: Unmergeable): string | undefined => leftOutLines("shop", judged([["feat/a", "main"]], { unmergeable: new Map([["feat/a", why]]) }))[1];
  assert.equal(lineOf(conflictIn("main", ["a", "b", "c", "d", "e", "f"])), "    feat/a: conflicts with main (files: a, b, c, d, e and 1 more)");
  assert.equal(lineOf(conflictIn("main", [])), "    feat/a: conflicts with main");
  assert.equal(lineOf({ error: "fatal: x" }), "    feat/a: git can't merge it (git: fatal: x)");
});
