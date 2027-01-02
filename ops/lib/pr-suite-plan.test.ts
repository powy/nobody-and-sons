import { test } from "node:test";
import assert from "node:assert/strict";
import { planDifferences, readPlan } from "./pr-approve-plan.ts";
import type { PresentState } from "./pr-approve-plan.ts";
import type { BatchFacts, CheckedBranch } from "./pr-check-plan.ts";
import { checkDocument, checkLines, checkedBranches } from "./pr-check-plan.ts";
import type { BranchChecks } from "./pr-checks-plan.ts";
import { problem } from "./pr-problems-plan.ts";
import { leftOutLines, nothingReadyLine } from "./pr-ready-plan.ts";
import { planDigest, sendPlan } from "./pr-send-plan.ts";
import type { SendPlan } from "./pr-send-plan.ts";
import type { BranchSuite, SuiteState } from "./pr-suite-plan.ts";
import { branchSuite, namesSuite, parseSuiteRecord, suiteText } from "./pr-suite-plan.ts";

// SND-R3, SND-R5: what the suite's record proves for a branch's tip, and what nbs pr makes of it.

const TIP = "3f2c1d0".padEnd(40, "0");
const OLDER = "9a0b7e4".padEnd(40, "1");
const NOW = "2026-12-24T10:00:00.000Z";
const AT = "2026-12-24T09:48:00Z";
const CHECKED: BranchChecks = { state: "full-pass", at: AT, age: 720 };
const suiteOf = (state: Exclude<SuiteState, "none">, fields: { corrections?: number | null } = {}): BranchSuite => ({ state, at: AT, age: 720, corrections: null, ...fields });
const NOT_RUN: BranchSuite = { state: "none", at: null, age: null, corrections: null, missing: "not run" };

/** What a record of these fields, read from its file's text, says of TIP. */
const judged = (fields: Record<string, unknown>): BranchSuite => branchSuite(parseSuiteRecord(JSON.stringify({ sha: TIP, state: "passed", at: AT, ...fields })), TIP, NOW);

test("SND-R3: the suite's record against a tip: passed, older tip, failed, being corrected, failing", () => {
  const cases: Array<[Record<string, unknown>, SuiteState, string]> = [
    [{}, "passed", "passed (12 min ago)"],
    [{ sha: OLDER }, "older-tip", "passed at an older tip (12 min ago)"],
    [{ state: "failed" }, "failed", "failed (12 min ago)"],
    // As a checks record (readiness): a failure stands until a pass.
    [{ state: "failed", sha: OLDER }, "failed", "failed (12 min ago)"],
    [{ state: "correcting", corrections: 1 }, "correcting", "being corrected (12 min ago)"],
    [{ state: "correcting", sha: OLDER, corrections: 1 }, "correcting", "being corrected (12 min ago)"],
    [{ state: "failing", corrections: 2 }, "failing", "failing after 2 corrections (12 min ago)"],
    [{ state: "failing", sha: OLDER, corrections: 2 }, "failing", "failing after 2 corrections (12 min ago)"],
    [{ state: "failing", corrections: 1 }, "failing", "failing after 1 correction (12 min ago)"],
    [{ state: "failing", corrections: "2\nx" }, "failing", "failing after its corrections (12 min ago)"],
    [{ at: "yesterday" }, "passed", "passed (time unknown)"],
  ];
  for (const [fields, state, text] of cases) {
    const suite = judged(fields);
    assert.deepEqual([suite.state, suiteText(suite)], [state, text], JSON.stringify(fields));
  }
  assert.deepEqual([judged({}).at, judged({ at: "yesterday" }).at], [AT, null], "no text of the VM's as a time (SND-D13)");
});

test("SND-R3: no record, or one that can't be read, is a suite not run, never a pass", () => {
  assert.deepEqual(branchSuite(null, TIP, NOW), NOT_RUN);
  assert.equal(suiteText(NOT_RUN), "not run");
  for (const text of ["{", "null", "[]", JSON.stringify({ sha: "abc", state: "passed", at: AT }), JSON.stringify({ sha: TIP, state: "pass", at: AT }), JSON.stringify({ sha: TIP, state: "constructor", at: AT })]) {
    const suite = branchSuite(parseSuiteRecord(text), TIP, NOW);
    assert.equal(suite.state, "none", text);
    assert.match(suiteText(suite), /^not run \(record unreadable: [^\n]+\)$/, text);
  }
});

test("SND-R3: a project names no suite only when its settings are read and their suiteCommand is absent or null", () => {
  assert.equal(namesSuite('{"suiteCommand": "npm run e2e"}'), true);
  for (const text of ["{}", '{"suiteCommand": null}', '{"fullCheckCommand": "x"}']) assert.equal(namesSuite(text), false, String(text));
  for (const text of [null, undefined, "{", "[]", ...[" ", "", 5, true, []].map((suiteCommand) => JSON.stringify({ suiteCommand }))]) assert.equal(namesSuite(text), true, String(text));
});

/** Branches given as [name, base], each passed by the full check unless `facts` says otherwise. */
const branchesOf = (given: Array<[string, string]>, facts: Partial<BatchFacts> = {}): CheckedBranch[] => {
  const names = given.map(([name]) => name);
  return checkedBranches({
    names,
    problems: [],
    entries: names.map((name) => ({ name, title: "feat: a change" })),
    bases: given.map(([name, base]) => ({ name, base })),
    nothing: [],
    tips: new Map(names.map((name) => [name, TIP])),
    pullRequests: new Map(),
    lastPullRequests: new Map(),
    checks: new Map(names.map((name) => [name, CHECKED])),
    vmWork: new Map(),
    copyAge: 60,
    ...facts,
  });
};
const STACK: Array<[string, string]> = [["feat/a", "main"], ["feat/b", "feat/a"], ["feat/c", "feat/b"]];

// SND-R6, SND-R7: a prepared plan holds what its approval shows of the suite.
const ENTRY = { name: "feat/a", base: "main", title: "feat: a", body: "Why.\n", commit: TIP };
const stateWith = (suite?: BranchSuite): PresentState => ({
  main: OLDER,
  entries: [ENTRY],
  tips: new Map([["feat/a", TIP]]),
  nothing: [],
  pullRequests: new Map(),
  checks: new Map([["feat/a", CHECKED]]),
  vmWork: new Map(),
  ...(suite ? { suites: new Map([["feat/a", suite]]) } : {}),
});
const planOf = (suite?: BranchSuite): SendPlan => sendPlan([ENTRY], { ...stateWith(suite), main: OLDER, project: "shop", at: NOW });

test("SND-R5: a branch is ready only when the suite passed at its tip, and so is its base", () => {
  for (const suite of [suiteOf("older-tip"), suiteOf("failed"), suiteOf("correcting"), suiteOf("failing"), NOT_RUN]) {
    const suites = new Map([["feat/a", suiteOf("passed")], ["feat/b", suite], ["feat/c", suiteOf("passed")]]);
    assert.deepEqual(branchesOf(STACK, { suites }).map(({ notReady }) => notReady), [[], ["no suite passed at its tip"], ["its base feat/b isn't ready"]], suite.state);
  }
});

test("SND-R5: without a suite, the same readiness, lines, document and plan as before", () => {
  const branches = branchesOf(STACK);
  assert.deepEqual(branches.map(({ notReady }) => notReady), [[], [], []]);
  assert.doesNotMatch(checkLines(branches, 60).join("\n"), /suite/);
  assert.ok(checkDocument(branches, { project: "shop", at: NOW, copyAge: 60 }).branches.every((branch) => !("suite" in branch)));
  assert.ok(planOf().branches.every((branch) => !("suite" in branch)));
});

test("SND-R3, SND-R4: the list says the suite under the checks, and the document holds the same", () => {
  const suites = new Map([["feat/a", suiteOf("failing", { corrections: 2 })], ["feat/b", NOT_RUN]]);
  const branches = branchesOf(STACK.slice(0, 2), { suites });
  const lines = checkLines(branches, 60);
  assert.deepEqual(lines.slice(2, 5), ["  checks: full check passed at this tip (12 min ago)", "  suite: failing after 2 corrections (12 min ago)", "  not ready: no suite passed at its tip"]);
  assert.equal(lines[7], "  suite: not run");
  assert.deepEqual(
    checkDocument(branches, { project: "shop", at: NOW, copyAge: 60 }).branches.map(({ suite }) => suite),
    [{ state: "failing", at: AT, corrections: 2 }, { state: "none", at: null, corrections: null }],
  );
});

test("SND-R4: in a project with a suite, a branch with nothing to send has no suite in the document", () => {
  const facts = { suites: new Map([["feat/a", suiteOf("passed")]]), nothing: [{ name: "feat/b" }] };
  const { branches } = checkDocument(branchesOf(STACK.slice(0, 2), facts), { project: "shop", at: NOW, copyAge: 60 });
  assert.deepEqual(branches.map((branch) => "suite" in branch), [true, false]);
});

test("SND-R5: --ready says what the suite proved for each branch left out, with the line that asks for it", () => {
  const suites = new Map([["feat/a", suiteOf("correcting")], ["feat/b", suiteOf("passed")], ["feat/c", NOT_RUN]]);
  assert.deepEqual(leftOutLines("shop", branchesOf(STACK, { suites, problems: [problem("feat/c", "checked out")] })), [
    "  left out, not ready:",
    "    feat/a: no suite passed at its tip (suite: being corrected (12 min ago); to ask for it: nbs director suite shop feat/a)",
    "    feat/b: its base feat/a isn't ready",
    "    feat/c: 1 problem",
    "      problem: checked out",
  ]);
  const unchecked = { suites: new Map([["feat/a", NOT_RUN]]), checks: new Map<string, BranchChecks>([["feat/a", { state: "none", at: null, age: null, missing: "no record" }]]) };
  assert.equal(
    leftOutLines("shop", branchesOf(STACK.slice(0, 1), unchecked))[1],
    "    feat/a: no full check at its tip; no suite passed at its tip (checks: no record) (suite: not run; to ask for it: nbs director suite shop feat/a)",
  );
});

test("SND-R5: nothing ready is still one line, which says how to ask for the suite when a branch lacks it", () => {
  const end = "nothing was pushed; nbs pr shop --check says why";
  const lacking = nothingReadyLine("shop", branchesOf(STACK, { suites: new Map(STACK.map(([name]) => [name, NOT_RUN])) }), 60);
  assert.ok(lacking.endsWith(`${end}; nbs director suite shop asks for the suite`), lacking);
  const passed = new Map(STACK.map(([name]) => [name, suiteOf("passed")]));
  assert.ok(nothingReadyLine("shop", branchesOf(STACK, { suites: passed, checks: new Map() }), 60).endsWith(end));
});

test("SND-R7: a suite in another state than the plan's refuses it, unless it has passed since", () => {
  const between = (then?: BranchSuite, now?: BranchSuite): string[] => planDifferences(planOf(then), stateWith(now));
  const FAILED = suiteOf("failed");
  assert.deepEqual(between(NOT_RUN, FAILED), ["feat/a's suite changed since the plan: not run then, failed now"]);
  assert.deepEqual(between(undefined, NOT_RUN), ["feat/a's suite changed since the plan: none named then, not run now"]);
  assert.equal(between(suiteOf("passed"), FAILED).length, 1);
  for (const [then, now] of [[FAILED, FAILED], [FAILED, suiteOf("passed")], [FAILED, undefined], [undefined, suiteOf("passed")], [undefined, undefined]]) assert.deepEqual(between(then, now), []);
});

test("SND-R7: the plan's suite is read back; one that --prepare doesn't write refuses the plan", () => {
  const read = (plan: object) => readPlan(JSON.stringify(plan), { digest: planDigest(JSON.parse(JSON.stringify(plan))), project: "shop", now: Date.parse(NOW) });
  const plan = planOf(suiteOf("failing", { corrections: 2 }));
  assert.deepEqual(read(plan), { plan });
  assert.deepEqual(plan.branches[0]?.suite, { state: "failing", at: AT, corrections: 2 });
  for (const suite of [null, "passed", { state: "pass", at: AT, corrections: null }, { state: "passed", at: 1, corrections: null }, { state: "passed", at: AT, corrections: "2" }]) {
    assert.ok("error" in read({ ...plan, branches: [{ ...plan.branches[0], suite }] }), JSON.stringify(suite));
  }
});
