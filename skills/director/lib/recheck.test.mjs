// ROL-R7 (ROL-S5): which blocked branch is checked again when its base moved, and what its re-check leaves on its task.
import { test } from "node:test";
import assert from "node:assert/strict";
import { flakyLine, flakyNote, reviewCopyLine, throughNote } from "./full-check.mjs";
import { nextRecheck, recheckEnded, recheckedNote } from "./recheck.mjs";
import { correctionRechecked } from "./corrections.mjs";

const STARTED = "2026-12-27T08:00:00.000Z";
const CHECK = { command: "npm run full", log: "/s/a.check.log", tail: "boom" };
/** A task blocked by its full check at the commit `<id>1`, its base then at `main1`. */
const blocked = (id, { base = "main", attempt = {}, ...extra } = {}) => ({
  id,
  branch: `feat/${id}`,
  state: "blocked",
  base,
  question: "1 attempts failed. What should change?",
  attempts: [{ startedAt: STARTED, endedAt: STARTED, session: `${id}.jsonl`, result: "failed", reason: "the full check failed (exit 1)", check: CHECK, failedOn: "check", checked: { tip: `${id}1`, baseTip: "main1" }, ...attempt }],
  ...extra,
});
const done = (id, base = "main") => ({ id, branch: `feat/${id}`, state: "done", tip: `${id}1`, base, attempts: [{ startedAt: STARTED, session: "s.jsonl", result: "done" }] });
/** The next re-check among these tasks: `tips` by branch in the mailbox; `held`: the commits each commit holds; `local`: the local branches' tips. */
const next = (tasks, tips, { held = {}, local = {}, names = [], inMain = [], merged = [] } = {}) =>
  nextRecheck({
    tasks: Object.fromEntries(tasks.map((task) => [task.id, task])),
    merged: new Set(merged),
    names,
    tips: new Map(Object.entries(tips)),
    contains: (lower, upper) => lower === upper || (held[upper] ?? []).includes(lower),
    localTip: (branch) => local[branch] ?? `${branch.replace("feat/", "")}1`,
    isInMain: (task) => inMain.includes(task.id),
  });

test("ROL-R7: a task blocked by its check is checked again once its base's tip is another than the one it was checked with", () => {
  assert.equal(next([blocked("a")], { main: "main1" }), null);
  assert.deepEqual(next([blocked("a")], { main: "main2" }), { id: "a", base: "main", baseTip: "main2" });
});

test("ROL-R7: a base's tip the checked commit already holds is no move; a base the mailbox doesn't show is none either", () => {
  assert.equal(next([blocked("a")], { main: "main2" }, { held: { a1: ["main2"] } }), null);
  assert.equal(next([blocked("b", { base: "feat/a" }), done("a")], {}), null);
});

test("ROL-R7: never a task blocked on a question, nor one that isn't blocked", () => {
  const onQuestion = blocked("a", { attempt: { result: "blocked", failedOn: "question", checked: undefined } });
  assert.equal(next([onQuestion], { main: "main2" }), null);
  for (const state of ["done", "waiting", "running"]) assert.equal(next([{ ...blocked("a"), state }], { main: "main2" }), null, state);
  // Blocked by a loop that recorded nothing of it.
  assert.equal(next([blocked("a", { attempt: { failedOn: undefined, checked: undefined } })], { main: "main2" }), null);
});

test("ROL-R7: a stacked branch is checked again when the branch it is built on moved, or main once that one is merged", () => {
  const upper = blocked("b", { base: "feat/a", attempt: { checked: { tip: "b1", baseTip: "a1" } } });
  assert.equal(next([done("a"), upper], { main: "main2", "feat/a": "a1" }), null, "main moved, not its base");
  assert.deepEqual(next([done("a"), upper], { main: "main1", "feat/a": "a2" }), { id: "b", base: "feat/a", baseTip: "a2" });
  assert.deepEqual(next([done("a"), upper], { main: "main2", "feat/a": "a1" }, { merged: ["a"] }), { id: "b", base: "main", baseTip: "main2" });
});

test("ROL-R7: of several due, one built on no other due goes first", () => {
  const lower = blocked("z", { tip: "z0", attempt: { checked: { tip: "z1", baseTip: "main1" } } });
  const upper = blocked("b", { base: "feat/z", attempt: { checked: { tip: "b1", baseTip: "z00" } } });
  assert.equal(next([upper, lower], { main: "main2", "feat/z": "z0" }).id, "z");
});

test("ROL-R7: not while the user's answer waits for it, nor once its local branch left the commit checked, nor when main holds its work", () => {
  const tips = { main: "main2" };
  assert.equal(next([blocked("a")], tips, { names: ["20261227T090000Z-a.md"] }), null);
  assert.notEqual(next([blocked("a")], tips, { names: ["20261227T090000Z-other.md"] }), null);
  assert.equal(next([blocked("a")], tips, { local: { "feat/a": "a2" } }), null);
  assert.equal(next([blocked("a")], tips, { inMain: ["a"] }), null);
});

const AT = { startedAt: new Date("2026-12-28T10:00:00Z"), now: new Date("2026-12-28T10:20:00Z"), base: "main", baseTip: "0123456789abcdef" };
const FAILED_AGAIN = { result: "failed", reason: "the full check failed (exit 1): npm run full", check: CHECK };

test("ROL-R7: a re-check that fails leaves the task blocked, whatever maxAttempts is now, with the base's tip it was checked with; the next one replaces it", () => {
  const task = blocked("a");
  const once = recheckEnded(task, { ...AT, ...FAILED_AGAIN });
  assert.equal(once.state, "blocked");
  assert.equal(once.attempts.length, 2);
  const last = once.attempts.at(-1);
  assert.deepEqual([last.startedAt, last.endedAt, last.session, last.recheck], ["2026-12-28T10:00:00.000Z", "2026-12-28T10:20:00.000Z", "a.jsonl", true]);
  assert.deepEqual([last.result, last.failedOn, last.checked], ["failed", "check", { tip: "a1", baseTip: AT.baseTip }]);
  assert.deepEqual([once.attempts[0].check, last.check], [undefined, CHECK], "the last log alone");
  assert.match(last.reason, /^checked again after its base moved \(main at 0123456789ab\): the full check failed/);
  assert.match(once.question, /checked again after its base moved/, "the user is told");
  assert.equal(next([once], { main: AT.baseTip }), null, "never twice for one tip");
  const twice = recheckEnded(once, { ...AT, ...FAILED_AGAIN, baseTip: "main3" });
  assert.equal(twice.attempts.length, 2, "the task's file doesn't grow with each move");
  assert.equal(twice.attempts.at(-1).checked.baseTip, "main3");
  assert.equal(task.attempts.length, 1, "its input unchanged");
});

test("ROL-R7: a re-check that didn't judge the code (a conflict, a push that failed) counts for its base's tip, and a later move tries again", () => {
  const ended = recheckEnded(blocked("a"), { ...AT, result: "failed", reason: "main conflicts with feat/a (x.txt)" });
  assert.equal(ended.attempts.at(-1).failedOn, "check");
  assert.equal(next([ended], { main: AT.baseTip }), null);
  assert.notEqual(next([ended], { main: "main3" }), null);
});

test("ROL-R7, CHK-R5: a re-check that ends on a question (exit 75) asks it, and is the last one", () => {
  const ended = recheckEnded(blocked("a"), { ...AT, result: "blocked", reason: "its environment", question: "What should change in the VM?", check: CHECK });
  assert.deepEqual([ended.state, ended.question, ended.attempts.at(-1).failedOn], ["blocked", "What should change in the VM?", "question"]);
  assert.equal(next([ended], { main: "main3" }), null);
});

test("ROL-R7: a re-check that passes makes the task done, saying so, with what its session had answered", () => {
  const task = blocked("a", { attempt: { correction: "f.md", checked: { tip: "a1", baseTip: "main1", reviewTime: "5 min" } } });
  const ended = recheckEnded(task, { ...AT, result: "done" });
  assert.equal(ended.state, "done");
  assert.equal(ended.reviewTime, "5 min");
  const last = ended.attempts.at(-1);
  assert.deepEqual([last.result, last.reason, last.correction], ["done", "rechecked after its base moved (main at 0123456789ab)", "f.md"]);
  assert.equal(last.failedOn, undefined);
});

test("ROL-R7: a blocked correction's record says done once its re-check passed; the others stay", () => {
  const records = [{ file: "e.md", result: "done", tip: "t0" }, { file: "f.md", startedAt: STARTED, endedAt: STARTED, result: "blocked", summary: "the full check failed" }];
  const ended = correctionRechecked({ id: "a", corrections: records }, { file: "f.md", now: AT.now, summary: "rechecked", tip: "t1" });
  assert.deepEqual(ended.corrections, [records[0], { file: "f.md", startedAt: STARTED, endedAt: "2026-12-28T10:20:00.000Z", result: "done", summary: "rechecked", tip: "t1" }]);
});

test("ROL-R7, CHK-D7: the note of a re-check's pass is the review copy's line, a flaky pass's with it", () => {
  const plain = recheckedNote(AT);
  assert.equal(plain, "full check: passed, rechecked after its base moved (main at 0123456789ab)");
  assert.equal(reviewCopyLine(plain), plain);
  const flaky = recheckedNote(AT, flakyNote("/s/a.check.log"));
  assert.match(flaky, /rechecked after its base moved \(main at 0123456789ab\).*passed at its second run: flaky .*\/s\/a\.check\.log/);
  assert.equal(reviewCopyLine(flaky), flaky);
  assert.match(throughNote("feat/c", flaky), /^full check: passed through feat\/c at its second run: flaky/);
  assert.equal(flakyLine(throughNote("feat/c", plain)), undefined);
  assert.equal(reviewCopyLine("full check: reused the pass of 2026-12-26T10:00:00.000Z"), undefined);
  assert.equal(reviewCopyLine(undefined), undefined);
});
