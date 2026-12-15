// FLW-S3 (FLW-R5, R6, FLW-D18): the upkeep session's state in the task, its judgment, its result's check and its prompt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeUpkeep, nextUpkeep, resultProblem, upkeepAnswerName, upkeepDue, upkeepEnded, upkeepPrompt, upkeepStarted } from "./upkeep.mjs";
import { retired } from "./retire.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);
const M = "c".repeat(40);
const N = "d".repeat(40);
const T0 = new Date("2026-12-15T10:00:00Z");
const T1 = new Date("2026-12-15T10:30:00Z");
const done = (extra = {}) => ({ id: "a", branch: "feat/a", state: "done", tip: A, workTip: A, base: "main", attempts: [{ startedAt: "2026-12-15T08:00:00Z", session: "s1.jsonl" }], ...extra });
const CONFLICT = { kind: "conflict", files: ["work-a.txt"] };
const due = (failure = CONFLICT) => upkeepDue(done(), { base: "main", tip: A, baseTip: M, failure, now: T0 });
const running = (failure) => upkeepStarted(due(failure), { now: T0, session: "20261215T100000.000Z-1-a-upkeep.jsonl", pid: 42, identity: { startTicks: 7, bootId: "boot" }, returnTo: { branch: "feat/z", sha: N } });

test("FLW-R5: a refresh needing judgment makes the upkeep due: the pair tried, the failure, when; the task still done, its tips unchanged", () => {
  const task = due();
  assert.equal(task.state, "done");
  assert.equal(task.tip, A);
  assert.deepEqual(task.upkeep, { state: "due", base: "main", tip: A, baseTip: M, failure: CONFLICT, at: "2026-12-15T10:00:00.000Z" });
});

test("FLW-R5: a started upkeep records its session, process and where the checkout goes back to", () => {
  const task = running();
  assert.equal(task.upkeep.state, "running");
  assert.equal(task.upkeep.session, "20261215T100000.000Z-1-a-upkeep.jsonl");
  assert.deepEqual([task.upkeep.pid, task.upkeep.startTicks, task.upkeep.bootId, task.upkeep.startedAt], [42, 7, "boot", "2026-12-15T10:00:00.000Z"]);
  assert.deepEqual(task.upkeep.returnTo, { branch: "feat/z", sha: N });
  assert.deepEqual([task.upkeep.base, task.upkeep.tip, task.upkeep.baseTip], ["main", A, M], "the pair kept");
});

test("FLW-R5: the session judged as an attempt: running within taskHours, then its answer, a stop, the time limit or the quota", () => {
  const upkeep = running().upkeep;
  const judge = (extra) => judgeUpkeep({ upkeep, now: T1, alive: false, taskHours: 3, quotaRefused: false, stopRequested: false, outcomeText: undefined, ...extra });
  assert.equal(judge({ alive: true }), null);
  assert.equal(judge({ alive: true, stopRequested: true }).result, "stopped");
  assert.equal(judge({ alive: true, now: new Date("2026-12-15T13:00:01Z") }).result, "failed");
  assert.deepEqual(judge({ outcomeText: '{"outcome":"done","summary":"kept both"}' }), { result: "done", reason: "kept both" });
  assert.deepEqual(judge({ outcomeText: '{"outcome":"blocked","summary":"two designs","question":"Whose version?"}' }), { result: "blocked", reason: "two designs", question: "Whose version?" });
  assert.equal(judge({}).result, "failed", "no answer");
  assert.equal(judge({ quotaRefused: true }).result, "quota");
});

test("FLW-R5: a session's result is pushed only as a finished merge, committed, holding both tips", () => {
  const fine = { mergeInProgress: false, dirty: false, hasTip: true, hasBaseTip: true };
  assert.equal(resultProblem(fine), null);
  assert.match(resultProblem({ ...fine, mergeInProgress: true }), /merge .*in progress|not concluded/);
  assert.match(resultProblem({ ...fine, dirty: true }), /not committed|uncommitted/);
  assert.match(resultProblem({ ...fine, hasTip: false }), /branch's tip|its own work/);
  assert.match(resultProblem({ ...fine, hasBaseTip: false }), /main|base/);
});

test("FLW-R5, FLW-D12: a done upkeep follows: the pushed tip becomes its tip and work tip, the session in its history", () => {
  const ended = upkeepEnded(running(), { now: T1, result: "done", reason: "kept both", pushed: B });
  assert.equal(ended.upkeep, undefined);
  assert.equal(ended.state, "done");
  assert.equal(ended.tip, B);
  assert.equal(ended.workTip, B, "a resolution carries content: it is work (FLW-D12's known limit)");
  assert.equal(ended.notFollowing, undefined);
  assert.equal(ended.followedAt, "2026-12-15T10:30:00.000Z");
  assert.equal(ended.upkeeps.length, 1);
  assert.deepEqual(ended.upkeeps[0], {
    base: "main",
    tip: A,
    baseTip: M,
    failure: CONFLICT,
    session: "20261215T100000.000Z-1-a-upkeep.jsonl",
    startedAt: "2026-12-15T10:00:00.000Z",
    endedAt: "2026-12-15T10:30:00.000Z",
    result: "done",
    reason: "kept both",
    pushed: B,
  });
  assert.equal(upkeepEnded({ ...running(), upkeeps: [{ result: "failed" }] }, { now: T1, result: "done", reason: "x", pushed: B }).upkeeps.length, 2, "added, never replaced");
});

test("FLW-R6, FLW-D18: a blocked upkeep marks the pair with the session's question; a failed one with the failure and its own", () => {
  const blocked = upkeepEnded(running(), { now: T1, result: "blocked", reason: "two designs", question: "Whose version of work-a.txt?" });
  assert.equal(blocked.upkeep, undefined);
  assert.equal(blocked.tip, A, "nothing pushed: the tip unchanged");
  assert.deepEqual([blocked.notFollowing.base, blocked.notFollowing.tip, blocked.notFollowing.baseTip], ["main", A, M]);
  assert.equal(blocked.notFollowing.question, "Whose version of work-a.txt?");
  assert.match(blocked.notFollowing.reason, /work-a\.txt/);
  const failed = upkeepEnded(running({ kind: "check", reason: "the check command failed (exit 1): npm test" }), { now: T1, result: "failed", reason: "the session ended without its answer" });
  assert.match(failed.notFollowing.reason, /check command failed.*npm test[^]*without its answer/);
  assert.match(failed.notFollowing.question, /\?$/);
  assert.equal(failed.upkeeps[0].result, "failed");
});

test("FLW-D18: a stopped or quota-ended upkeep leaves the branch unmarked: the pair is tried again later", () => {
  for (const result of ["stopped", "quota"]) {
    const ended = upkeepEnded(running(), { now: T1, result, reason: "x" });
    assert.equal(ended.upkeep, undefined, result);
    assert.equal(ended.notFollowing, undefined, result);
    assert.equal(ended.tip, A, result);
    assert.equal(ended.upkeeps[0].result, result);
  }
});

test("FLW-R5: the prompt says what was merged, what failed, to resolve that alone in a merge commit, not to push, and how to answer", () => {
  const conflict = upkeepPrompt({ project: "shop", task: done(), upkeep: running().upkeep, outcomePath: "/h/tasks/a.upkeep.json", checkCommand: "npm test", checkLog: "/h/sessions/s1.jsonl.check.log" });
  for (const part of [/shop/, /feat\/a/, /main/, new RegExp(M.slice(0, 12)), /work-a\.txt/, /nothing else/, /merge commit/, /never a rebase/, /don't push|do not push/, /\/h\/tasks\/a\.upkeep\.json/, /"done"/, /"blocked"/, /question/, /AGENTS\.md/]) {
    assert.match(conflict, part);
  }
  const check = upkeepPrompt({ project: "shop", task: done(), upkeep: running({ kind: "check", reason: "the check command failed (exit 1): npm test" }).upkeep, outcomePath: "/o.json", checkCommand: "npm test", checkLog: "/h/sessions/s1.jsonl.check.log" });
  for (const part of [/check command failed \(exit 1\): npm test/, /\/h\/sessions\/s1\.jsonl\.check\.log/, /npm test/, /nothing else/]) assert.match(check, part);
});

test("FLW-R5 (review): the next upkeep is the one due longest, unmerged, whose pair is still the mailbox's", () => {
  const at = (task, time) => ({ ...task, upkeep: { ...task.upkeep, at: time } });
  const a = at(due(), "2026-12-15T10:00:00.000Z");
  const b = at({ ...due(), id: "b", branch: "feat/b" }, "2026-12-15T09:00:00.000Z");
  const tips = new Map([["feat/a", A], ["feat/b", A], ["main", M]]);
  assert.equal(nextUpkeep({ a, b }, tips, new Set()).id, "b", "due longest first");
  assert.equal(nextUpkeep({ a, b }, tips, new Set(["b"])).id, "a", "a merged task's is skipped");
  assert.equal(nextUpkeep({ a, b }, new Map([["feat/a", A], ["feat/b", B], ["main", M]]), new Set()).id, "a", "a pair the mailbox no longer has is skipped");
  assert.equal(nextUpkeep({ a: running() }, tips, new Set()), undefined, "a running one isn't started again");
  assert.equal(nextUpkeep({}, tips, new Set()), undefined);
});

test("FLW-R5 (review): an upkeep ended by a merge meanwhile leaves the branch unmarked, its tips as they were", () => {
  const ended = upkeepEnded(running(), { now: T1, result: "merged", reason: "its branch was merged meanwhile: nothing pushed" });
  assert.equal(ended.upkeep, undefined);
  assert.equal(ended.notFollowing, undefined);
  assert.deepEqual([ended.tip, ended.workTip], [A, A]);
  assert.equal(ended.upkeeps[0].result, "merged");
});

test("FLW-R5 (review): the answer's file is an *.outcome.json, which the task readers skip; a retired task loses an upkeep left due", () => {
  assert.equal(upkeepAnswerName("a"), "a.upkeep.outcome.json");
  assert.equal(retired(due(), T1).upkeep, undefined);
  assert.equal(retired(running(), T1).upkeep.state, "running", "a running one is settled first");
});
