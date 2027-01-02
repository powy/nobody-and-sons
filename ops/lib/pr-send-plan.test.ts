import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { OpenPullRequest } from "./pr-check-plan.ts";
import type { BranchChecks } from "./pr-checks-plan.ts";
import { conflictIn } from "./pr-conflicts-plan.ts";
import type { VmWork } from "./pr-vm-work-plan.ts";
import type { SendPlan } from "./pr-send-plan.ts";
import { canonicalJson, outdatedPlanFiles, planDigest, sendPlan, unfinishedPlanName } from "./pr-send-plan.ts";

// SND-R6: what nbs pr --prepare writes, and the digest that names it.

const [MAIN, TIP_A, TIP_B, HEAD] = ["a", "b", "c", "d"].map((digit) => digit.repeat(40)) as [string, string, string, string];
const AT = "2026-12-24T10:00:00.000Z";
const NOTHING = { pullRequests: new Map<string, OpenPullRequest>(), checks: new Map<string, BranchChecks>(), vmWork: new Map<string, VmWork[]>() };
const ENTRY_A = { name: "feat/a", base: "main", title: "feat(send): list", body: "Why.\n\nReport: docs/reports/a.md\n", commit: TIP_A };
const ENTRY_B = { name: "feat/b", base: "feat/a", title: "fix(send): keep", body: "- fix(send): keep\n", commit: TIP_B };
const planOf = (entries = [ENTRY_A], facts: Partial<typeof NOTHING> = {}): SendPlan => sendPlan(entries, { project: "shop", at: AT, main: MAIN, ...NOTHING, ...facts });

test("SND-R6: the plan holds main's commit, and each branch in order with its tip, base, title and whole description", () => {
  const long = `${"a long line ".repeat(40)}\n`.repeat(30);
  assert.deepEqual(planOf([{ ...ENTRY_A, body: long }, ENTRY_B]), {
    version: 1,
    kind: "send",
    project: "shop",
    at: AT,
    main: MAIN,
    branches: [
      { branch: "feat/a", tip: TIP_A, base: "main", title: "feat(send): list", description: long, pullRequest: null, basePullRequest: null, checks: { state: "none", at: null }, vmWork: [], conflicts: [] },
      { branch: "feat/b", tip: TIP_B, base: "feat/a", title: "fix(send): keep", description: "- fix(send): keep\n", pullRequest: null, basePullRequest: null, checks: { state: "none", at: null }, vmWork: [], conflicts: [] },
    ],
  });
});

test("SND-R6: a branch also has its open pull request, its checks and the work in its VM, as the approval shows them", () => {
  const [branch] = planOf([ENTRY_A], {
    pullRequests: new Map([["feat/a", { number: 5, url: "https://example.invalid/5", head: HEAD, place: "behind" }]]),
    checks: new Map([["feat/a", { state: "older-tip", at: "2026-12-24T08:00:00Z", age: 7200 }]]),
    vmWork: new Map([["feat/a", [{ text: "its tip will move: a correction is waiting", moves: true }, { text: "it can't follow main: x", moves: false }]]]),
  }).branches;
  assert.deepEqual(branch?.pullRequest, { number: 5, url: "https://example.invalid/5", head: HEAD });
  assert.deepEqual(branch?.checks, { state: "older-tip", at: "2026-12-24T08:00:00Z" });
  assert.deepEqual(branch?.vmWork, ["its tip will move: a correction is waiting", "it can't follow main: x"]);
});

test("SND-R6: a base's open pull request is given only for a base outside the plan", () => {
  const pullRequests = new Map<string, OpenPullRequest>([["feat/a", { number: 5, url: null, head: "not a commit", place: "unknown" }]]);
  assert.deepEqual(planOf([ENTRY_B], { pullRequests }).branches[0]?.basePullRequest, { number: 5, url: null, head: null });
  assert.deepEqual(planOf([ENTRY_A, ENTRY_B], { pullRequests }).branches.map(({ basePullRequest }) => basePullRequest), [null, null]);
});

test("SND-R6: canonical JSON sorts the keys at every level, keeps the lists' order and has no optional space", () => {
  assert.equal(canonicalJson({ b: [{ z: null, a: "x y" }, 2], a: { d: true, c: 'é\n"' } }), '{"a":{"c":"é\\n\\"","d":true},"b":[{"a":"x y","z":null},2]}');
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
});

test("SND-R6: the digest is the SHA-256 of the canonical JSON: key order and spacing don't change it", () => {
  const plan = planOf([ENTRY_A, ENTRY_B]);
  assert.equal(planDigest(plan), createHash("sha256").update(canonicalJson(plan), "utf8").digest("hex"));
  assert.match(planDigest(plan), /^[0-9a-f]{64}$/);
  const shuffled = Object.fromEntries(Object.entries(plan).reverse()) as SendPlan;
  assert.equal(planDigest(shuffled), planDigest(plan));
  assert.equal(planDigest(JSON.parse(JSON.stringify(plan, null, 4))), planDigest(plan));
});

test("SND-R6: any fact of the plan that changes gives another digest", () => {
  const plan = planOf([ENTRY_A, ENTRY_B]);
  const others = [
    planOf([{ ...ENTRY_A, commit: HEAD }, ENTRY_B]),
    planOf([ENTRY_A, { ...ENTRY_B, base: "main" }]),
    planOf([{ ...ENTRY_A, title: "feat(send): lists" }, ENTRY_B]),
    planOf([ENTRY_A, { ...ENTRY_B, body: "- fix(send): keep it\n" }]),
    planOf([ENTRY_B, ENTRY_A]),
    { ...plan, main: HEAD },
    { ...plan, project: "other" },
    { ...plan, at: "2026-12-24T10:00:01.000Z" },
  ];
  assert.equal(new Set([plan, ...others].map(planDigest)).size, others.length + 1);
});

test("SND-R6: outdated are the plans, and the unfinished files of a killed run, older than a day; nothing else", () => {
  const digest = "0".repeat(64);
  const now = Date.parse(AT);
  const hoursBefore = (count: number): number => now - count * 3_600_000;
  const files = [
    { name: `${digest}.json`, modifiedAt: hoursBefore(24) - 1 },
    { name: `${"1".repeat(64)}.json`, modifiedAt: hoursBefore(24) },
    { name: `${"2".repeat(64)}.json`, modifiedAt: now },
    { name: `${"3".repeat(64)}.json`, modifiedAt: now + 60_000 },
    { name: unfinishedPlanName(digest, 4242), modifiedAt: hoursBefore(25) },
    { name: unfinishedPlanName(digest, 4243), modifiedAt: hoursBefore(1) },
    { name: "notes.json", modifiedAt: hoursBefore(100) },
    { name: `${digest}.json.bak`, modifiedAt: hoursBefore(100) },
  ];
  assert.deepEqual(outdatedPlanFiles(files, now), [`${digest}.json`, unfinishedPlanName(digest, 4242)]);
});

test("SND-R13: a branch of the plan has its conflict, as the document gives it", () => {
  const plan = sendPlan([ENTRY_A, ENTRY_B], { project: "shop", at: AT, main: MAIN, ...NOTHING, unmergeable: new Map([["feat/b", conflictIn("feat/a", ["a.ts"])]]) });
  assert.deepEqual(plan.branches.map(({ conflicts }) => conflicts), [[], [{ with: "feat/a", files: ["a.ts"], more: 0 }]]);
});

test("SND-R13: a merge git couldn't make is no conflict of the plan", () => {
  const [branch] = sendPlan([ENTRY_A], { project: "shop", at: AT, main: MAIN, ...NOTHING, unmergeable: new Map([["feat/a", { error: "fatal: x" }]]) }).branches;
  assert.deepEqual(branch?.conflicts, []);
});
