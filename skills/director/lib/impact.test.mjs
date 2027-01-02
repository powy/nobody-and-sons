// FLW-S6 (FLW-R11, R12, FLW-D21): the impact sessions: which tasks get one, which starts next, its state, judgment,
// result check, end and record, and its prompt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { impactAnswerName, impactEnded, impactProblem, impactPrompt, impactStarted, impactsDue, judgeImpact, nextImpact, propagationRecorded } from "./impact.mjs";

const A0 = "a".repeat(40);
const A1 = "1".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const P = "e".repeat(40);
const N = "f".repeat(40);
const T0 = new Date("2026-12-16T10:00:00Z");
const T1 = new Date("2026-12-16T10:30:00Z");
const FILE = "20261216T090000Z-a.md";
const task = (id, base, extra = {}) => ({ id, branch: `feat/${id}`, state: "done", tip: "0".repeat(40), workTip: "0".repeat(40), base, attempts: [{ startedAt: "2026-12-16T08:00:00Z", session: `${id}.jsonl` }], ...extra });
// a ← b ← c (stacked), d on main, e on c but merged.
const stack = () => ({
  a: task("a", "main", { tip: A1 }),
  b: task("b", "feat/a", { tip: B }),
  c: task("c", "feat/b", { tip: C }),
  d: task("d", "main"),
  e: task("e", "feat/c"),
});
const correction = { task: "a", file: FILE, from: A0, to: A1, now: T0 };
const ENTRY = { task: "a", file: FILE, from: A0, to: A1 };

test("FLW-R11: a correction pushed makes an impact due on every done, unmerged branch built on it, however high; none elsewhere", () => {
  const changed = impactsDue(stack(), correction, new Set(["e"]));
  assert.deepEqual(changed.map((each) => each.id).sort(), ["b", "c"]);
  for (const each of changed) assert.deepEqual(each.impact, { state: "due", corrections: [ENTRY], at: "2026-12-16T10:00:00.000Z" });
  const b = changed.find((each) => each.id === "b");
  assert.deepEqual([b.state, b.tip], ["done", B], "still done, its tip unchanged");
  const blocked = { ...stack(), b: task("b", "feat/a", { state: "blocked" }) };
  assert.deepEqual(impactsDue(blocked, correction, new Set()).map((each) => each.id), [], "a branch above a task not done is not reached");
  assert.deepEqual(impactsDue(stack(), { ...correction, task: "d" }, new Set()), [], "nothing built on it");
});

test("FLW-D21: an impact already due gets the new correction added (one session reads them all), its first time kept", () => {
  const tasks = stack();
  const [b] = impactsDue(tasks, correction, new Set()).filter((each) => each.id === "b");
  const again = impactsDue({ ...tasks, b }, { task: "a", file: "20261216T091500Z-a.md", from: A1, to: P, now: T1 }, new Set()).find((each) => each.id === "b");
  assert.deepEqual(again.impact.corrections, [ENTRY, { task: "a", file: "20261216T091500Z-a.md", from: A1, to: P }]);
  assert.equal(again.impact.at, "2026-12-16T10:00:00.000Z");
});

test("ROL-R7: the same correction made due again takes its earlier entry's place, and is no more due where a session read it", () => {
  const tasks = stack();
  const [b] = impactsDue(tasks, correction, new Set()).filter((each) => each.id === "b");
  const dueAgain = (changed) => impactsDue({ ...tasks, b: changed }, { ...correction, to: "f".repeat(40) }, new Set()).find((each) => each.id === "b");
  assert.deepEqual(dueAgain(b).impact.corrections, [{ ...ENTRY, to: "f".repeat(40) }]);
  const { impact, ...rest } = b;
  assert.equal(dueAgain({ ...rest, impacts: [{ corrections: impact.corrections, result: "unchanged" }] }), undefined);
});

test("FLW-R11, FLW-D21: the next impact: bases first, only once ready (following, holding the correction), never above a base still due or under an upkeep; a merged one never", () => {
  const tasks = Object.fromEntries(Object.values(stack()).map((each) => [each.id, ["b", "c"].includes(each.id) ? { ...each, impact: { state: "due", corrections: [ENTRY], at: T0.toISOString() } } : each]));
  const order = ["a", "b", "c", "d"];
  const next = (extra = {}, ready = () => true, merged = new Set()) => nextImpact({ ...tasks, ...extra }, { order, merged, ready })?.id;
  assert.equal(next(), "b");
  assert.equal(next({}, (each) => each.id !== "b"), undefined, "c waits while b, below it, isn't ready");
  assert.equal(next({ b: { ...tasks.b, impact: undefined } }), "c");
  assert.equal(next({ b: { ...tasks.b, impact: undefined, upkeep: { state: "due" } } }), undefined, "an upkeep due below holds it");
  assert.equal(next({ b: { ...tasks.b, impact: { ...tasks.b.impact, state: "running" } } }), undefined);
  assert.equal(next({}, () => true, new Set(["b"])), "c", "a merged base's impact is never started and holds nothing");
  assert.equal(next({ c: { ...tasks.c, state: "running" } , b: { ...tasks.b, impact: undefined } }), undefined, "only done tasks");
});

test("FLW-R11: a started impact records its session, process and where the checkout goes back to; its corrections kept", () => {
  const [b] = impactsDue(stack(), correction, new Set());
  const started = impactStarted(b, { now: T0, session: "s-b-impact.jsonl", pid: 42, identity: { startTicks: 7, bootId: "boot" }, returnTo: { branch: "feat/z", sha: N } });
  assert.deepEqual(started.impact, { state: "running", corrections: [ENTRY], at: "2026-12-16T10:00:00.000Z", session: "s-b-impact.jsonl", pid: 42, startTicks: 7, bootId: "boot", startedAt: "2026-12-16T10:00:00.000Z", returnTo: { branch: "feat/z", sha: N } });
});

test("FLW-R11: the session judged as an attempt: running, its answer, a stop, the time limit, the quota", () => {
  const [b] = impactsDue(stack(), correction, new Set());
  const impact = impactStarted(b, { now: T0, session: "s", pid: 1, returnTo: { branch: "", sha: N } }).impact;
  const judge = (extra) => judgeImpact({ impact, now: T1, alive: false, taskHours: 3, quotaRefused: false, stopRequested: false, outcomeText: undefined, ...extra });
  assert.equal(judge({ alive: true }), null);
  assert.equal(judge({ alive: true, stopRequested: true }).result, "stopped");
  assert.equal(judge({ alive: true, now: new Date("2026-12-16T13:00:01Z") }).result, "failed");
  assert.equal(judge({ quotaRefused: true }).result, "quota");
  assert.deepEqual(judge({ outcomeText: '{"outcome":"done","summary":"nothing to change"}' }), { result: "done", reason: "nothing to change" });
  assert.deepEqual(judge({ outcomeText: '{"outcome":"blocked","summary":"two ways","question":"Rename here too?"}' }), { result: "blocked", reason: "two ways", question: "Rename here too?" });
  assert.equal(impactAnswerName("b"), "b.impact.outcome.json");
});

test("FLW-R11: what an impact session left is pushed only when committed, no merge in progress, its branch's tip kept", () => {
  assert.equal(impactProblem({ mergeInProgress: false, dirty: false, hasTip: true }), null);
  assert.match(impactProblem({ mergeInProgress: true, dirty: false, hasTip: true }), /merge/);
  assert.match(impactProblem({ mergeInProgress: false, dirty: true, hasTip: true }), /not committed/);
  assert.match(impactProblem({ mergeInProgress: false, dirty: false, hasTip: false }), /tip/);
});

test("FLW-R11, R12: an impact ended is recorded in impacts and gone; changed moves tip and workTip; stopped and quota leave it due", () => {
  const [b] = impactsDue(stack(), correction, new Set());
  const started = impactStarted(b, { now: T0, session: "s-b-impact.jsonl", pid: 42, returnTo: { branch: "", sha: N } });
  const changed = impactEnded(started, { now: T1, result: "changed", summary: "renamed here too", pushed: P });
  assert.equal(changed.impact, undefined);
  assert.deepEqual([changed.tip, changed.workTip, changed.state], [P, P, "done"]);
  assert.deepEqual(changed.impacts, [{ corrections: [ENTRY], session: "s-b-impact.jsonl", startedAt: "2026-12-16T10:00:00.000Z", endedAt: "2026-12-16T10:30:00.000Z", result: "changed", summary: "renamed here too", pushed: P }]);
  const unchanged = impactEnded(started, { now: T1, result: "unchanged", summary: "nothing here" });
  assert.deepEqual([unchanged.tip, unchanged.workTip, unchanged.impact], [b.tip, b.workTip, undefined]);
  const blocked = impactEnded(started, { now: T1, result: "blocked", summary: "two ways", question: "Rename here too?" });
  assert.equal(blocked.impacts.at(-1).question, "Rename here too?");
  assert.equal(blocked.notFollowing, undefined, "never marked: it goes on following");
  for (const result of ["stopped", "quota"]) {
    const again = impactEnded(started, { now: T1, result, summary: "x" });
    assert.deepEqual(again.impact, { state: "due", corrections: [ENTRY], at: "2026-12-16T10:00:00.000Z" }, result);
    assert.equal(again.impacts, undefined);
  }
});

test("FLW-R12: the corrected task's record of that correction gets the propagation, in order; other records untouched", () => {
  const corrected = { ...stack().a, corrections: [{ file: "old.md", result: "done" }, { file: FILE, result: "done", tip: A1 }] };
  const once = propagationRecorded(corrected, { file: FILE, task: "b", result: "unchanged", summary: "nothing here" });
  const twice = propagationRecorded(once, { file: FILE, task: "c", result: "changed", summary: "renamed", tip: P });
  const blocked = propagationRecorded(twice, { file: FILE, task: "d", result: "blocked", summary: "two ways", question: "Which?" });
  assert.deepEqual(blocked.corrections[1].propagated, [
    { task: "b", result: "unchanged", summary: "nothing here" },
    { task: "c", result: "changed", summary: "renamed", tip: P },
    { task: "d", result: "blocked", summary: "two ways", question: "Which?" },
  ]);
  assert.equal(blocked.corrections[0].propagated, undefined);
});

test("FLW-R11: the prompt names each remark's path (never its text) and its diff's command, asks for the same change only, no push, and the answer", () => {
  const [c] = impactsDue(stack(), correction, new Set()).filter((each) => each.id === "c");
  const text = impactPrompt({ project: "shop", task: c, impact: c.impact, outcomePath: "/d/tasks/c.impact.outcome.json", checkCommand: "npm test", correctionsFolder: "/d/corrections", rules: "~/.claude/skills/director/SKILL.md" });
  assert.match(text, /impact session of the director of shop/);
  assert.ok(text.includes(`/d/corrections/done/${FILE}`), "the remark's path");
  assert.ok(text.includes(`git diff ${A0} ${A1}`), "the correction's diff");
  assert.match(text, /feat\/c/);
  assert.match(text, /same change/);
  assert.match(text, /npm test/);
  assert.match(text, /never a rebase/i);
  assert.match(text, /don't push/);
  assert.ok(text.includes("/d/tasks/c.impact.outcome.json"));
  assert.match(text, /"outcome": "blocked"/);
});

test("FLW-R11: an impact result is refused when the session changed a local branch, or merged one in, with what was found", () => {
  const fine = { mergeInProgress: false, dirty: false, hasTip: true };
  const moved = impactProblem({ ...fine, changed: [{ branch: "feat/z", from: A0, to: A1 }] });
  for (const part of ["feat/z", A0.slice(0, 12), A1.slice(0, 12)]) assert.ok(moved.includes(part), part);
  const merged = impactProblem({ ...fine, hasMerges: true, merges: [{ sha: P, parents: [A0, N] }] });
  for (const sha of [P, A0, N]) assert.ok(merged.includes(sha.slice(0, 12)), sha.slice(0, 12));
});

test("FLW-R11: a started impact records the local branches; due again or ended, they are gone", () => {
  const [b] = impactsDue(stack(), correction, new Set());
  const started = impactStarted(b, { now: T0, session: "s", pid: 42, returnTo: { branch: "", sha: N }, localBranches: { "feat/a": A1 } });
  assert.deepEqual(started.impact.localBranches, { "feat/a": A1 });
  assert.equal(impactEnded(started, { now: T1, result: "stopped", summary: "x" }).impact.localBranches, undefined);
  assert.equal(impactEnded(started, { now: T1, result: "failed", summary: "x" }).impacts[0].localBranches, undefined);
});

test("FLW-R11: the prompt says what gets a result refused: a branch merged in, a local branch made, moved or deleted", () => {
  const [c] = impactsDue(stack(), correction, new Set()).filter((each) => each.id === "c");
  const text = impactPrompt({ project: "shop", task: c, impact: c.impact, outcomePath: "/o.json", checkCommand: "npm test", correctionsFolder: "/d/corrections" });
  assert.match(text, /no .*merge/i);
  assert.match(text, /local branch/);
});

test("ROL-R8: the prompt names the folder the session works in and its branch; a started impact records that folder; due again or ended, it is gone", () => {
  const [b] = impactsDue(stack(), correction, new Set());
  const text = impactPrompt({ project: "shop", task: b, impact: b.impact, outcomePath: "/o.json", checkCommand: "npm test", correctionsFolder: "/d/corrections", folder: "/h/shop-corrector" });
  assert.match(text, /\/h\/shop-corrector\b.*feat\/b/);
  const started = impactStarted(b, { now: T0, session: "s", pid: 42, returnTo: { branch: "", sha: N }, checkout: "/h/shop-corrector" });
  assert.equal(started.impact.checkout, "/h/shop-corrector");
  assert.equal(impactEnded(started, { now: T1, result: "stopped", summary: "x" }).impact.checkout, undefined);
  assert.equal(impactEnded(started, { now: T1, result: "failed", summary: "x" }).impacts[0].checkout, undefined);
});
