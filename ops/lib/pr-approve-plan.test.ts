import { test } from "node:test";
import assert from "node:assert/strict";
import { planDifferences, readSendPlan } from "./pr-approve-plan.ts";
import type { PresentState } from "./pr-approve-plan.ts";
import type { HeadPlace, OpenPullRequest } from "./pr-check-plan.ts";
import type { BranchChecks } from "./pr-checks-plan.ts";
import { planDigest, sendPlan } from "./pr-send-plan.ts";
import type { PlanEntry, SendPlan } from "./pr-send-plan.ts";
import { conflictIn } from "./pr-conflicts-plan.ts";
import type { VmWork } from "./pr-vm-work-plan.ts";

// SND-R7: whether a prepared plan may still be sent: its file, its age, and what moved since.

const [MAIN, TIP_A, TIP_B, HEAD, OTHER] = ["a", "b", "c", "d", "e"].map((digit) => digit.repeat(40)) as [string, string, string, string, string];
const AT = "2026-12-24T10:00:00.000Z";
const minutesLater = (minutes: number): number => Date.parse(AT) + minutes * 60_000;
const ENTRY_A: PlanEntry = { name: "feat/a", base: "main", title: "feat(send): list", body: "Why.\n", commit: TIP_A };
const ENTRY_B: PlanEntry = { name: "feat/b", base: "feat/a", title: "fix(send): keep", body: "- fix(send): keep\n", commit: TIP_B };
const open = (number: number, head: string | null, place: HeadPlace): OpenPullRequest => ({ number, url: `https://example.invalid/${number}`, head, place });
const passed: BranchChecks = { state: "full-pass", at: AT, age: 60 };
const older: BranchChecks = { state: "older-tip", at: AT, age: 60 };
const waiting: VmWork = { text: "its tip will move: a correction is waiting", moves: true };

/** The state the plan of these entries is made from; `changes` say what moved since. */
const stateOf = (entries: PlanEntry[], changes: Partial<PresentState> = {}): PresentState => ({
  main: MAIN,
  entries,
  tips: new Map(entries.map(({ name, commit }) => [name, commit])),
  nothing: [],
  pullRequests: new Map(),
  checks: new Map(),
  vmWork: new Map(),
  ...changes,
});
const planOf = (state: PresentState): SendPlan => sendPlan(state.entries, { ...state, main: MAIN, project: "shop", at: AT });
/** The differences between the plan of `before` and the state `after`. */
const between = (before: PresentState, after: PresentState): string[] => planDifferences(planOf(before), after);
const BOTH = [ENTRY_A, ENTRY_B];

test("SND-R7: a state that didn't move has no difference", () => {
  const facts = { pullRequests: new Map([["feat/a", open(5, HEAD, "behind")]]), checks: new Map([["feat/a", older]]), vmWork: new Map([["feat/a", [waiting]]]) };
  assert.deepEqual(between(stateOf(BOTH, facts), stateOf(BOTH, facts)), []);
});

test("SND-R7: main, a tip, a base, a title, a description: each that moved is one difference, which names the branch", () => {
  const changed = (change: Partial<PlanEntry>): string[] => between(stateOf(BOTH), stateOf([ENTRY_A, { ...ENTRY_B, ...change }]));
  const only = (differences: string[], words: RegExp): void => {
    assert.equal(differences.length, 1, differences.join("\n"));
    assert.match(differences[0] ?? "", words);
  };
  only(between(stateOf(BOTH), stateOf(BOTH, { main: OTHER })), /main.*aaaaaaa then, eeeeeee now/);
  only(between(stateOf(BOTH), stateOf(BOTH, { main: null })), /main/);
  only(changed({ commit: OTHER }), /^feat\/b moved since the plan \(ccccccc then, eeeeeee now\)$/);
  only(changed({ base: "main" }), /^feat\/b.*base.*feat\/a then, main now/);
  only(changed({ title: "fix(send): keep it\nfeat/x" }), /^feat\/b.*title.*fix\(send\): keep it/);
  only(changed({ body: "- another\n" }), /^feat\/b.*description/);
});

test("SND-R7: every difference is listed, and no value makes a line of its own", () => {
  const found = between(stateOf(BOTH), stateOf([{ ...ENTRY_A, commit: OTHER, title: "feat(send): x\ny" }, { ...ENTRY_B, body: "other" }], { main: OTHER }));
  assert.equal(found.length, 4, found.join("\n"));
  assert.ok(found.every((line) => !line.includes("\n")));
});

test("SND-R7: a branch that is in main now, or can't be sent any more, is a difference", () => {
  const inMain = between(stateOf(BOTH), stateOf([ENTRY_B], { nothing: [{ name: "feat/a" }], tips: new Map([["feat/a", TIP_A], ["feat/b", TIP_B]]) }));
  assert.deepEqual([inMain.length, /^feat\/a.*in main/.test(inMain[0] ?? "")], [1, true], inMain.join("\n"));
  const gone = between(stateOf(BOTH), stateOf([ENTRY_B], { tips: new Map([["feat/b", TIP_B]]) }));
  assert.deepEqual([gone.length, /^feat\/a/.test(gone[0] ?? "")], [1, true], gone.join("\n"));
});

test("SND-R7: a pull request opened, closed or replaced since is a difference", () => {
  const withPr = (pullRequest?: OpenPullRequest): PresentState => stateOf([ENTRY_A], pullRequest ? { pullRequests: new Map([["feat/a", pullRequest]]) } : {});
  assert.match(between(withPr(), withPr(open(5, HEAD, "behind"))).join("\n"), /^feat\/a.*#5.*opened/);
  assert.match(between(withPr(open(5, HEAD, "behind")), withPr()).join("\n"), /^feat\/a.*#5.*no longer open/);
  assert.match(between(withPr(open(5, HEAD, "behind")), withPr(open(6, HEAD, "behind"))).join("\n"), /#5.*#6/);
});

test("SND-R7: a pull request's head that moved is a difference, but when the approved commit holds it", () => {
  const withHead = (head: string | null, place: HeadPlace): PresentState => stateOf([ENTRY_A], { pullRequests: new Map([["feat/a", open(5, head, place)]]) });
  const before = withHead(HEAD, "behind");
  assert.deepEqual(between(before, withHead(OTHER, "behind")), []);
  assert.deepEqual(between(before, withHead(TIP_A, "same")), []);
  for (const place of ["ahead", "diverged", "elsewhere"] as const) assert.match(between(before, withHead(OTHER, place)).join("\n"), /^feat\/a.*#5.*\(ddddddd then, eeeeeee now\)/, place);
  assert.equal(between(before, withHead(null, "unknown")).length, 1);
});

test("SND-R7: the pull request of a base outside the plan may move while it holds the base's tip; closed, it is a difference", () => {
  const withBase = (pullRequest?: OpenPullRequest): PresentState => stateOf([ENTRY_B], pullRequest ? { pullRequests: new Map([["feat/a", pullRequest]]) } : {});
  const before = withBase(open(5, TIP_A, "same"));
  assert.deepEqual(between(before, withBase(open(5, OTHER, "ahead"))), []);
  for (const place of ["behind", "diverged", "elsewhere"] as const) assert.match(between(before, withBase(open(5, OTHER, place))).join("\n"), /feat\/a.*#5/, place);
  assert.match(between(before, withBase()).join("\n"), /feat\/a.*#5.*no longer open/);
  // PRM-D21's limit: a head neither repo has was accepted when the plan was made; unchanged, it is no difference.
  const unseen = withBase(open(5, OTHER, "elsewhere"));
  assert.deepEqual(between(unseen, unseen), []);
});

test("SND-R7: another checks state is a difference, unless it is now a full pass; its time is not", () => {
  const withChecks = (checks?: BranchChecks): PresentState => stateOf([ENTRY_A], checks ? { checks: new Map([["feat/a", checks]]) } : {});
  assert.match(between(withChecks(passed), withChecks({ state: "failed", at: AT, age: 1 })).join("\n"), /^feat\/a.*full check passed at this tip then, failed/);
  assert.match(between(withChecks(older), withChecks()).join("\n"), /^feat\/a.*passed at an older tip then, no record/);
  assert.deepEqual(between(withChecks(older), withChecks(passed)), []);
  assert.deepEqual(between(withChecks(), withChecks(passed)), []);
  assert.deepEqual(between(withChecks(passed), withChecks({ ...passed, at: "2026-12-24T10:05:00Z", age: 1 })), []);
});

test("SND-R7: a new line of work in the VM is a difference; one that ended is not", () => {
  const withWork = (...work: VmWork[]): PresentState => stateOf([ENTRY_A], { vmWork: new Map([["feat/a", work]]) });
  const running: VmWork = { text: "its tip will move: an attempt is running", moves: true };
  assert.match(between(withWork(waiting), withWork(waiting, running)).join("\n"), /^feat\/a.*an attempt is running$/);
  assert.deepEqual(between(withWork(waiting, running), withWork(running)), []);
});

test("SND-R7: a count of work that dropped is a difference, said as a change and not as new work", () => {
  const waitingCount = (count: number): PresentState => stateOf([ENTRY_A], { vmWork: new Map([["feat/a", [{ text: `its tip will move: ${count} corrections are waiting`, moves: true }]]]) });
  assert.deepEqual(between(waitingCount(3), waitingCount(2)), ["feat/a's work in its VM changed since the plan: its tip will move: 2 corrections are waiting"]);
});

/** A plan's file as --prepare writes it, and its digest, from any value. */
const fileOf = (plan: object): { text: string; digest: string } => ({ text: JSON.stringify(plan, null, 2), digest: planDigest(plan as SendPlan) });
const reading = (plan: object, now = minutesLater(1)): ReturnType<typeof readSendPlan> => {
  const { text, digest } = fileOf(plan);
  return readSendPlan(text, { digest, project: "shop", now });
};

test("SND-R7: a plan's file is read back as it was made", () => {
  const plan = planOf(stateOf(BOTH, { pullRequests: new Map([["feat/a", open(5, HEAD, "behind")]]), checks: new Map([["feat/a", older]]), vmWork: new Map([["feat/a", [waiting]]]) }));
  assert.deepEqual(reading(plan), { plan });
});

test("SND-R7: a plan is good for 30 minutes, and never before its time", () => {
  const plan = planOf(stateOf([ENTRY_A]));
  assert.ok("plan" in reading(plan, minutesLater(30)));
  const errorAt = (now: number): string => {
    const read = reading(plan, now);
    return "error" in read ? read.error : "";
  };
  assert.match(errorAt(minutesLater(30) + 1), /^the plan is 31 min old \(30 at most\): nothing was sent; prepare it again/);
  assert.match(errorAt(minutesLater(41)), /41 min old/);
  assert.match(errorAt(minutesLater(0) - 1), /ahead of this host's clock.*nothing was sent/);
});

test("SND-R7: a file whose content doesn't give its digest is refused, whatever else is wrong with it", () => {
  const plan = planOf(stateOf([ENTRY_A]));
  const { text, digest } = fileOf(plan);
  const tampered = /^the plan's content does not give its digest: nothing was sent/;
  for (const other of [text.replace("feat(send): list", "feat(send): lists"), "{}", "not json", "", "[".repeat(200_000) + "]".repeat(200_000)]) {
    const read = readSendPlan(other, { digest, project: "shop", now: minutesLater(1) });
    assert.match("error" in read ? read.error : "", tampered, other.slice(0, 40));
  }
});

test("SND-R7, SND-D5: another version, kind or project, or a field that isn't a plan's, is refused though the digest is right", () => {
  const plan = planOf(stateOf([ENTRY_A]));
  const [branch] = plan.branches;
  const withBranch = (change: object): object => ({ ...plan, branches: [{ ...branch, ...change }] });
  const refused: Array<[string, object]> = [
    ["version", { ...plan, version: 2 }],
    ["kind", { ...plan, kind: "retitle" }],
    ["project", { ...plan, project: "other" }],
    ["at", { ...plan, at: "yesterday" }],
    ["main", { ...plan, main: "--upload-pack=x" }],
    ["no branch", { ...plan, branches: [] }],
    ["a branch twice", { ...plan, branches: [branch, branch] }],
    ["a name the gate refuses", withBranch({ branch: "main" })],
    ["a tip", withBranch({ tip: "HEAD" })],
    ["a base", withBranch({ base: "--web" })],
    ["a title", withBranch({ title: "two\nlines" })],
    ["a description", withBranch({ description: null })],
    ["a description over GitHub's limit", withBranch({ description: "x".repeat(65_001) })],
    ["a pull request", withBranch({ pullRequest: { number: "5", url: null, head: null } })],
    ["a base's pull request", withBranch({ basePullRequest: { number: 5, url: null, head: "x" } })],
    ["checks", withBranch({ checks: { state: "fine", at: null } })],
    ["work", withBranch({ vmWork: [3] })],
    ["no conflicts", JSON.parse(JSON.stringify(withBranch({ conflicts: undefined })))],
    ["a conflict with no branch's name", withBranch({ conflicts: [{ with: "--web", files: [], more: 0 }] })],
    ["a conflict's files", withBranch({ conflicts: [{ with: "main", files: [3], more: 0 }] })],
    ["a conflict's count", withBranch({ conflicts: [{ with: null, files: [], more: -1 }] })],
  ];
  for (const [what, value] of refused) {
    const read = reading(value);
    assert.ok("error" in read && /nothing was sent/.test(read.error), what);
  }
});

test("SND-R13, SND-R7: a plan's conflicts are read back, and aren't compared: the same tips on the same main conflict the same way", () => {
  const plan = sendPlan(BOTH, { ...stateOf(BOTH), main: MAIN, project: "shop", at: AT, unmergeable: new Map([["feat/a", conflictIn("main", ["a"])], ["feat/b", conflictIn(null, ["b"])]]) });
  assert.deepEqual(reading(plan), { plan });
  assert.deepEqual(planDifferences(plan, stateOf(BOTH)), []);
});
