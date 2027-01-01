// FLW-S3 (FLW-R5, R6, FLW-D18): the upkeep session's state in the task, its judgment, its result's check and its prompt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { branchChanges, judgeUpkeep, nextUpkeep, resultProblem, upkeepAnswerName, upkeepDue, upkeepEnded, upkeepPrompt, upkeepStarted, upkeepStatus, wasShortTried } from "./upkeep.mjs";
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

// upkeep-result-strict: the result is the merge that was asked, and the local branches are where they were.
const T = "e".repeat(40);
const X = "f".repeat(40);
// The six resolutions this project's sessions had pushed by 2026-12-26 all kept git's "# Conflicts:" lines, a message
// the host's follow never sends (FLW-D16).
test("FLW-D16: the prompt's command concludes the merge without the conflicts git lists in the message", () => {
  const text = upkeepPrompt({ project: "shop", task: done(), upkeep: running().upkeep, outcomePath: "/o.json", checkCommand: "npm test", checkLog: "/c.log" });
  assert.match(text, /git commit --no-edit --cleanup=strip\b/);
});

const judged = (commits, extra = {}) => resultProblem({ mergeInProgress: false, dirty: false, hasTip: true, hasBaseTip: true, tip: A, baseTip: M, commits, ...extra });

test("FLW-R5: a result is the merge of the base's tip into the branch's tip, in that order, with only plain commits on top", () => {
  assert.equal(judged([{ sha: B, parents: [A, M] }]), null);
  assert.equal(judged([{ sha: N, parents: [B] }, { sha: B, parents: [A, M] }]), null, "a fix on top");
  assert.equal(judged([{ sha: N, parents: [M] }]), null, "a base that already holds the branch's tip: nothing to merge, a fix on top");
});

test("FLW-R5: a result whose merge has other parents is refused, with the parents found and the ones asked", () => {
  for (const [what, parents] of [["swapped", [M, A]], ["a commit before the merge", [X, M]], ["another base", [A, X]], ["three at once", [A, M, T]]]) {
    const problem = judged([{ sha: B, parents }]);
    assert.ok(problem, what);
    for (const sha of [B, ...parents, A, M]) assert.ok(problem.includes(sha.slice(0, 12)), `${what}: names ${sha.slice(0, 12)}`);
    assert.equal(problem.includes("\n"), false, "one line");
  }
});

test("FLW-R5: a result with a third branch merged in is refused, before or after the merge asked, naming that merge", () => {
  const after = judged([{ sha: N, parents: [B, T] }, { sha: T, parents: [X] }, { sha: B, parents: [A, M] }]);
  assert.match(after, /another|other|also/);
  assert.ok(after.includes(N.slice(0, 12)) && after.includes(T.slice(0, 12)));
  const before = judged([{ sha: N, parents: [B, M] }, { sha: B, parents: [A, T] }, { sha: T, parents: [X] }]);
  assert.ok(before.includes(B.slice(0, 12)) && before.includes(T.slice(0, 12)));
});

test("FLW-R5: the local branches a session changed: moved, deleted, made; none when the record is missing (a session started before it was kept)", () => {
  const before = { "feat/a": A, "feat/b": B, "feat/c": M };
  assert.deepEqual(branchChanges(before, before), []);
  assert.deepEqual(branchChanges(before, { "feat/a": A, "feat/b": N, extra: T }), [
    { branch: "feat/b", from: B, to: N },
    { branch: "feat/c", from: M, to: null },
    { branch: "extra", from: null, to: T },
  ]);
  assert.deepEqual(branchChanges(undefined, before), []);
});

test("FLW-R5: a result is refused when the session changed a local branch, each one named with where it was and what was found", () => {
  const changed = [{ branch: "feat/b", from: B, to: N }, { branch: "feat/c", from: M, to: null }, { branch: "extra", from: null, to: T }];
  const problem = judged([{ sha: B, parents: [A, M] }], { changed });
  for (const part of ["feat/b", B.slice(0, 12), N.slice(0, 12), "feat/c", M.slice(0, 12), "extra", T.slice(0, 12)]) assert.ok(problem.includes(part), part);
  assert.equal(problem.includes("\n"), false, "one line");
});

test("FLW-R5: a started upkeep records the local branches; its history doesn't keep them", () => {
  const started = upkeepStarted(due(), { now: T0, session: "s.jsonl", pid: 42, returnTo: { branch: "feat/z", sha: N }, localBranches: { "feat/a": A } });
  assert.deepEqual(started.upkeep.localBranches, { "feat/a": A });
  assert.equal(upkeepEnded(started, { now: T1, result: "failed", reason: "x" }).upkeeps[0].localBranches, undefined);
});

test("FLW-R5: the prompt says what gets a result refused: another branch merged in, a local branch made, moved or deleted", () => {
  const text = upkeepPrompt({ project: "shop", task: done(), upkeep: running().upkeep, outcomePath: "/o.json", checkCommand: "npm test", checkLog: "/c.log" });
  assert.match(text, /no other branch/i);
  assert.match(text, /local branch/);
});

// FLW-D25: a small conflict's short session.
const SIZE = { files: 1, lines: 4 };
const short = (task = due()) => upkeepStarted(task, { now: T0, session: "s-short.jsonl", pid: 42, returnTo: { branch: "feat/z", sha: N }, kind: "short", size: SIZE, minutes: 5 });

test("FLW-D25: a short session is judged by the minutes it was given, a long one by taskHours", () => {
  const at = (seconds) => new Date(T0.getTime() + seconds * 1000);
  const judge = (upkeep, now) => judgeUpkeep({ upkeep, now, alive: true, taskHours: 3, quotaRefused: false, stopRequested: false, outcomeText: undefined });
  assert.equal(judge(short().upkeep, at(299)), null);
  assert.deepEqual(judge(short().upkeep, at(301)), { result: "failed", reason: "the session ran past 5 minutes" });
  assert.equal(judge(running().upkeep, at(301)), null);
});

test("FLW-D25: a short session that fails or asks leaves the upkeep due for the same pair, unmarked, the session in its history", () => {
  for (const result of ["failed", "blocked"]) {
    const ended = upkeepEnded(short(), { now: T1, result, reason: "x", question: "Which?" });
    assert.deepEqual(ended.upkeep, due().upkeep, `${result}: due as it was, the session's fields gone`);
    assert.equal(ended.notFollowing, undefined, result);
    assert.equal(ended.tip, A, result);
    assert.deepEqual([ended.upkeeps[0].kind, ended.upkeeps[0].size, ended.upkeeps[0].result], ["short", SIZE, result]);
  }
});

test("FLW-D25 (review): a short session recorded without a pid (the loop died as it started it) marks the branch: no second one beside it", () => {
  const { pid: _none, ...upkeep } = short().upkeep;
  const ended = upkeepEnded({ ...short(), upkeep }, { now: T1, result: "failed", reason: "x" });
  assert.equal(ended.upkeep, undefined);
  assert.match(ended.notFollowing.reason, /x/);
});

test("FLW-D25: once: after a short session that failed or asked on this pair, the next is a long one, whose failure marks the branch", () => {
  assert.equal(wasShortTried(due()), false);
  const again = upkeepEnded(short(), { now: T1, result: "failed", reason: "x" });
  assert.equal(wasShortTried(again), true);
  assert.equal(wasShortTried({ ...again, upkeep: { ...again.upkeep, baseTip: B } }), false, "another pair: a short one first");
  const long = upkeepStarted(again, { now: T1, session: "s-long.jsonl", pid: 43, returnTo: { branch: "", sha: N }, kind: "long", size: SIZE });
  const stopped = upkeepEnded(long, { now: T1, result: "stopped", reason: "x" });
  assert.equal(wasShortTried({ ...stopped, upkeep: due().upkeep }), true, "a stop of the long one doesn't bring the short one back");
  const ended = upkeepEnded(long, { now: T1, result: "failed", reason: "y" });
  assert.equal(ended.upkeep, undefined);
  assert.match(ended.notFollowing.reason, /y/);
  assert.deepEqual(ended.upkeeps.map(({ kind }) => kind), ["short", "long"]);
});

test("FLW-D25: a short session that is done, stopped, out of quota or merged meanwhile ends as a long one does", () => {
  const ended = (result, extra = {}) => upkeepEnded(short(), { now: T1, result, reason: "x", ...extra });
  const resolved = ended("done", { pushed: B });
  assert.deepEqual([resolved.upkeep, resolved.tip, resolved.workTip, resolved.upkeeps[0].kind], [undefined, B, B, "short"]);
  for (const result of ["stopped", "quota", "merged"]) {
    assert.deepEqual([ended(result).upkeep, ended(result).notFollowing], [undefined, undefined], result);
    assert.equal(wasShortTried({ ...ended(result), upkeep: due().upkeep }), false, `${result}: it says nothing of the conflict`);
  }
});

test("FLW-D25: the status says which kind of session runs, on what, then how it ended and how long it took", () => {
  assert.deepEqual(upkeepStatus(short()), { task: "a", branch: "feat/a", kind: "short", state: "running", startedAt: "2026-12-15T10:00:00.000Z" });
  const ended = upkeepEnded(short(), { now: new Date("2026-12-15T10:01:30.400Z"), result: "failed", reason: "x" });
  assert.deepEqual(upkeepStatus(ended), { task: "a", branch: "feat/a", kind: "short", state: "failed", startedAt: "2026-12-15T10:00:00.000Z", seconds: 90 });
});

test("FLW-R5 (review): a refusal names the local branches changed as well as the result's own problem, in one line", () => {
  const changed = [{ branch: "feat/b", from: B, to: N }];
  const problem = resultProblem({ mergeInProgress: false, dirty: true, hasTip: true, hasBaseTip: true, changed });
  assert.match(problem, /not committed/);
  assert.match(problem, /feat\/b/);
  assert.equal(problem.includes("\n"), false);
});

test("ROL-R8, R9: the prompt names the folder the session works in and its branch, and says that a conflict shows three texts", () => {
  const args = { project: "shop", task: done(), outcomePath: "/o.json", checkCommand: "npm test", checkLog: "/c.log", folder: "/h/shop-corrector" };
  const conflict = upkeepPrompt({ ...args, upkeep: running().upkeep });
  assert.match(conflict, /\/h\/shop-corrector\b.*feat\/a/);
  assert.match(conflict, /three texts/);
  const check = upkeepPrompt({ ...args, upkeep: running({ kind: "check", reason: "the check command failed" }).upkeep });
  assert.match(check, /\/h\/shop-corrector\b.*feat\/a/);
  assert.doesNotMatch(check, /three texts/, "no conflict to read");
});

test("ROL-R8: a started upkeep records the folder it runs in; due again or ended, it is gone", () => {
  const started = upkeepStarted(due(), { now: T0, session: "s.jsonl", pid: 42, returnTo: { branch: "", sha: A }, checkout: "/h/shop-corrector", kind: "short" });
  assert.equal(started.upkeep.checkout, "/h/shop-corrector");
  const ended = upkeepEnded(started, { now: T1, result: "failed", reason: "x" });
  assert.deepEqual([ended.upkeep.state, ended.upkeep.checkout, ended.upkeeps[0].checkout], ["due", undefined, undefined]);
});
