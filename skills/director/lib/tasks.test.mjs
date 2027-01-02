import { test } from "node:test";
import assert from "node:assert/strict";
import { areasOverlap, endAttempt, judgeAttempt, startAttempt } from "./tasks.mjs";

const item = (id, extra = {}) => ({ id, title: id, branch: `feat/${id}`, after: [], areas: [], ...extra });
const task = (id, state, attempts = []) => ({ id, branch: `feat/${id}`, state, attempts });
const at = (iso) => new Date(iso);

test("DIR-R11: an attempt starts a task, or adds to its attempts, and marks it running", () => {
  const first = startAttempt(undefined, item("a"), { now: at("2026-12-07T10:00:00Z"), session: "s1.jsonl", pid: 42 });
  assert.deepEqual(first, { id: "a", branch: "feat/a", state: "running", attempts: [{ startedAt: "2026-12-07T10:00:00.000Z", session: "s1.jsonl", pid: 42 }] });
  const failed = { ...first, state: "waiting", attempts: [{ ...first.attempts[0], endedAt: "2026-12-07T11:00:00.000Z", result: "failed", reason: "x" }] };
  const second = startAttempt(failed, item("a"), { now: at("2026-12-07T12:00:00Z"), session: "s2.jsonl", pid: 43 });
  assert.equal(second.state, "running");
  assert.equal(second.attempts.length, 2);
  assert.equal(failed.attempts.length, 1, "the input is never changed");
});

const running = { id: "a", branch: "feat/a", state: "running", attempts: [{ startedAt: "2026-12-07T10:00:00.000Z", session: "s1.jsonl", pid: 42 }] };
const judge = (fields) => judgeAttempt({ task: running, now: at("2026-12-07T11:00:00Z"), alive: false, taskHours: 3, quotaRefused: false, stopRequested: false, outcomeText: undefined, ...fields });

test("DIR-R11: a live session within its time is left running", () => {
  assert.equal(judge({ alive: true }), null);
});

test("DIR-R11: past the time limit, the attempt fails and says so", () => {
  const result = judge({ alive: true, now: at("2026-12-07T13:00:01Z") });
  assert.equal(result.result, "failed");
  assert.match(result.reason, /3 hours/);
});

test("DIR-R11: the session's answer decides: done, blocked with its question; none or a bad one fails, saying what was wrong", () => {
  assert.deepEqual(judge({ outcomeText: JSON.stringify({ outcome: "done", summary: "built" }) }), { result: "done", reason: "built" });
  assert.deepEqual(judge({ outcomeText: JSON.stringify({ outcome: "blocked", summary: "s", question: "Which API?" }) }), { result: "blocked", reason: "s", question: "Which API?" });
  assert.match(judge({}).reason, /ended without its answer/);
  assert.match(judge({ outcomeText: "{ not json" }).reason, /answer.*not JSON/);
  assert.match(judge({ outcomeText: JSON.stringify({ outcome: "maybe" }) }).reason, /answer.*outcome/);
  assert.match(judge({ outcomeText: JSON.stringify({ outcome: "blocked" }) }).reason, /question/);
  assert.equal(judge({}).result, "failed");
});

test("DIR-R8, DIR-D23: a done answer may give the review time, kept trimmed; one that isn't text is left out, never a failure", () => {
  assert.deepEqual(judge({ outcomeText: JSON.stringify({ outcome: "done", summary: "built", reviewTime: " about 20 minutes; the session code most " }) }), {
    result: "done",
    reason: "built",
    reviewTime: "about 20 minutes; the session code most",
  });
  assert.deepEqual(judge({ outcomeText: JSON.stringify({ outcome: "done", summary: "built", reviewTime: "  " }) }), { result: "done", reason: "built" });
  assert.deepEqual(judge({ outcomeText: JSON.stringify({ outcome: "done", summary: "built", reviewTime: 20 }) }), { result: "done", reason: "built" });
  // Only a done answer carries it.
  assert.deepEqual(judge({ outcomeText: JSON.stringify({ outcome: "blocked", summary: "s", question: "Which API?", reviewTime: "5 min" }) }), { result: "blocked", reason: "s", question: "Which API?" });
});

test("DIR-D23 (review): the review time kept is one line, cut at 300 characters", () => {
  const kept = (reviewTime) => judge({ outcomeText: JSON.stringify({ outcome: "done", summary: "built", reviewTime }) }).reviewTime;
  assert.equal(kept("about 20 minutes\nthe totals most\n"), "about 20 minutes");
  assert.equal(kept("x".repeat(5000)).length, 300);
});

test("DIR-R8, DIR-D23: a done task keeps its answer's review time for the host's review report; a done without one has none", () => {
  const end = (fields) => endAttempt(running, { now: at("2026-12-07T11:00:00Z"), ...fields }, 2);
  assert.equal(end({ result: "done", reason: "built", reviewTime: "about 20 minutes" }).reviewTime, "about 20 minutes");
  assert.equal(Object.hasOwn(end({ result: "done", reason: "built" }), "reviewTime"), false);
  const redone = endAttempt({ ...running, reviewTime: "old" }, { now: at("2026-12-07T11:00:00Z"), result: "done", reason: "built" }, 2);
  assert.equal(Object.hasOwn(redone, "reviewTime"), false, "an earlier attempt's review time never stays");
});

test("DIR-R11: a session ended by the subscription's limit, or stopped on request, doesn't count as a failure", () => {
  assert.equal(judge({ quotaRefused: true }).result, "quota");
  assert.equal(judge({ quotaRefused: true, outcomeText: JSON.stringify({ outcome: "done", summary: "built" }) }).result, "done", "a valid answer wins");
  assert.equal(judge({ alive: true, stopRequested: true }).result, "stopped");
});

test("DIR-R11: an ended attempt: done is done; failed is retried until maxAttempts, then blocked with what failed and a question", () => {
  const end = (task, fields) => endAttempt(task, { now: at("2026-12-07T11:00:00Z"), ...fields }, 2);
  assert.equal(end(running, { result: "done", reason: "built" }).state, "done");
  const once = end(running, { result: "failed", reason: "tests fail" });
  assert.equal(once.state, "waiting");
  assert.deepEqual(once.attempts[0], { ...running.attempts[0], endedAt: "2026-12-07T11:00:00.000Z", result: "failed", reason: "tests fail" });
  const again = startAttempt(once, item("a"), { now: at("2026-12-07T12:00:00Z"), session: "s2.jsonl", pid: 43 });
  const twice = end(again, { result: "failed", reason: "still failing" });
  assert.equal(twice.state, "blocked");
  assert.match(twice.question, /tests fail/);
  assert.match(twice.question, /still failing/);
  assert.match(twice.question, /\?/);
  assert.equal(running.state, "running", "the input is never changed");
});

test("DIR-R11: quota and stop wait without counting; blocked keeps the session's question", () => {
  const end = (task, fields) => endAttempt(task, { now: at("2026-12-07T11:00:00Z"), ...fields }, 1);
  assert.equal(end(running, { result: "quota", reason: "limit" }).state, "waiting");
  const stopped = end(running, { result: "stopped", reason: "stop requested" });
  assert.equal(stopped.state, "waiting");
  const retried = end(startAttempt(stopped, item("a"), { now: at("2026-12-07T12:00:00Z"), session: "s2.jsonl", pid: 43 }), { result: "failed", reason: "x" });
  assert.equal(retried.state, "blocked", "maxAttempts 1: the stopped attempt didn't count, the failed one did");
  assert.deepEqual(
    { state: end(running, { result: "blocked", reason: "s", question: "Which API?" }).state, question: end(running, { result: "blocked", reason: "s", question: "Which API?" }).question },
    { state: "blocked", question: "Which API?" },
  );
});

test("ROL-R7: a blocked attempt records what it failed on: its check, with the commit and the base's tip checked, or a question", () => {
  const checked = { tip: "t1", baseTip: "m1", reviewTime: "5 min" };
  const check = { command: "npm run full", log: "/s/a.check.log", tail: "boom" };
  const last = (fields, maxAttempts = 1) => endAttempt(running, { now: at("2026-12-07T11:00:00Z"), reason: "r", ...fields }, maxAttempts).attempts.at(-1);
  const onCheck = last({ result: "failed", check, checked });
  assert.deepEqual([onCheck.failedOn, onCheck.checked], ["check", checked]);
  for (const fields of [{ result: "blocked", question: "Which API?" }, { result: "blocked", question: "Docker?", check, checked }, { result: "failed" }]) {
    const onQuestion = last(fields);
    assert.deepEqual([onQuestion.failedOn, onQuestion.checked], ["question", undefined], JSON.stringify(fields));
  }
  // To be tried again, or done: nothing blocked.
  for (const attempt of [last({ result: "failed", check, checked }, 2), last({ result: "done" })]) assert.deepEqual([attempt.failedOn, attempt.checked], [undefined, undefined]);
});

test("ROL-R16: a live session a correction interrupts ends interrupted, naming the correction; a stop, its time limit and its own answer win", () => {
  const interruptedFor = "20261227T080000Z-a.md";
  const result = judge({ alive: true, interruptedFor });
  assert.equal(result.result, "interrupted");
  assert.match(result.reason, /20261227T080000Z-a\.md/);
  assert.equal(judge({ alive: true, stopRequested: true, interruptedFor }).result, "stopped");
  assert.equal(judge({ alive: true, now: at("2026-12-07T13:00:01Z"), interruptedFor }).result, "failed");
  assert.equal(judge({ outcomeText: JSON.stringify({ outcome: "done", summary: "built" }), interruptedFor }).result, "done");
});

test("ROL-R16: an interrupted attempt waits without counting, and keeps the session id it is resumed by", () => {
  const end = (task, fields) => endAttempt(task, { now: at("2026-12-07T11:00:00Z"), ...fields }, 1);
  const interrupted = end(running, { result: "interrupted", reason: "for a correction", sessionId: "id-1" });
  assert.equal(interrupted.state, "waiting");
  assert.equal(interrupted.attempts[0].sessionId, "id-1");
  const resumed = startAttempt(interrupted, item("a"), { now: at("2026-12-07T12:00:00Z"), session: "s2.jsonl", pid: 43, continues: "id-1" });
  assert.equal(resumed.attempts[1].continues, "id-1");
  const notResumed = end(resumed, { result: "interrupted", reason: "no conversation found", notResumed: true });
  assert.deepEqual([notResumed.state, notResumed.attempts[1].notResumed], ["waiting", true]);
  const failed = end(startAttempt(notResumed, item("a"), { now: at("2026-12-07T13:00:00Z"), session: "s3.jsonl", pid: 44 }), { result: "failed", reason: "x" });
  assert.equal(failed.state, "blocked", "maxAttempts 1: only the failed attempt counts");
  assert.match(failed.question, /^1 attempts? failed/);
});

test("DIR-R11 (review): a branch changed in the roadmap while the task waited is the one the next attempt uses", () => {
  const waiting = { id: "a", branch: "feat/a", state: "waiting", question: "q", attempts: [{ startedAt: "2026-12-07T10:00:00.000Z", session: "s1", pid: 1, endedAt: "2026-12-07T11:00:00.000Z", result: "failed", reason: "x" }] };
  const next = startAttempt(waiting, item("a", { branch: "fix/a" }), { now: at("2026-12-07T12:00:00Z"), session: "s2", pid: 2, identity: { startTicks: "9", bootId: "b" } });
  assert.equal(next.branch, "fix/a");
  assert.equal(next.question, "q");
  assert.deepEqual(next.attempts[1], { startedAt: "2026-12-07T12:00:00.000Z", session: "s2", pid: 2, startTicks: "9", bootId: "b" });
});

test("DIR-R11 (review): a stop requested after the session ended: judged by its answer, not stopped", () => {
  assert.equal(judge({ stopRequested: true, outcomeText: JSON.stringify({ outcome: "done", summary: "built" }) }).result, "done");
});

test("DIR-S2b (from S2a's review): why a check failed: its exit, its signal, its time limit, or sh that couldn't start", async () => {
  const { checkFailure } = await import("./tasks.mjs");
  assert.equal(checkFailure({ status: 0 }, "make test"), null);
  assert.equal(checkFailure({ status: 3, signal: null }, "make test"), "the check command failed (exit 3): make test");
  assert.equal(checkFailure({ status: null, signal: "SIGTERM" }, "make test"), "the check command failed (killed, SIGTERM): make test");
  assert.equal(checkFailure({ status: null, signal: "SIGTERM", error: { code: "ETIMEDOUT" } }, "make test"), "the check command failed (timed out): make test");
  assert.equal(checkFailure({ status: null, signal: null, error: { code: "ENOENT", message: "spawnSync sh ENOENT" } }, "make test"), "the check command couldn't start (spawnSync sh ENOENT): make test");
});

// DIR-S6: concurrent tasks (DIR-R6, DIR-D21).

test("DIR-R6: two areas overlap when one is the other or a folder inside it", () => {
  assert.equal(areasOverlap(["src"], ["src/api"]), true);
  assert.equal(areasOverlap(["src/api"], ["src"]), true);
  assert.equal(areasOverlap(["src/api"], ["src/api"]), true);
  assert.equal(areasOverlap(["src"], ["srcs"]), false, "a common text prefix is not a common folder");
  assert.equal(areasOverlap(["src/api", "docs"], ["web", "docs/adr"]), true, "any pair");
  assert.equal(areasOverlap(["src/api"], ["src/web"]), false);
  assert.equal(areasOverlap(["./src/"], ["src/api"]), true, "./ and a trailing / are ignored");
});

test("DIR-D21: an item without areas overlaps every item", () => {
  assert.equal(areasOverlap([], ["src"]), true);
  assert.equal(areasOverlap(["src"], []), true);
  assert.equal(areasOverlap([], []), true);
});

test("DIR-S6: an attempt records the worktree it runs in, when it has one", () => {
  const started = startAttempt(undefined, item("a"), { now: at("2026-12-08T02:00:00Z"), session: "s.jsonl", pid: 7, identity: {}, checkout: "/home/agent/shop-tasks/a" });
  assert.equal(started.attempts[0].checkout, "/home/agent/shop-tasks/a");
  const inCheckout = startAttempt(undefined, item("a"), { now: at("2026-12-08T02:00:00Z"), session: "s.jsonl", pid: 7, identity: {} });
  assert.equal("checkout" in inCheckout.attempts[0], false);
});

test("FLW-R9: a correction's attempt names its file; failures are counted among that correction's attempts only", () => {
  const failed = (extra = {}) => ({ startedAt: "2026-12-08T01:00:00.000Z", result: "failed", reason: "x", ...extra });
  const done = task("a", "done", [failed(), { startedAt: "2026-12-08T01:30:00.000Z", result: "done" }]);
  const started = startAttempt(done, item("a"), { now: at("2026-12-08T02:00:00Z"), session: "c1.jsonl", pid: 7, correction: "20261208T015000Z-a.md" });
  assert.equal(started.attempts.at(-1).correction, "20261208T015000Z-a.md");
  assert.equal("correction" in startAttempt(undefined, item("a"), { now: at("2026-12-08T02:00:00Z"), session: "s.jsonl", pid: 7 }).attempts[0], false);
  const once = endAttempt(started, { now: at("2026-12-08T02:30:00Z"), result: "failed", reason: "y" }, 2);
  assert.equal(once.state, "waiting", "the task's earlier failure doesn't count against the correction");
  const again = startAttempt(once, item("a"), { now: at("2026-12-08T03:00:00Z"), session: "c2.jsonl", pid: 8, correction: "20261208T015000Z-a.md" });
  const twice = endAttempt(again, { now: at("2026-12-08T03:30:00Z"), result: "failed", reason: "z" }, 2);
  assert.equal(twice.state, "blocked");
  assert.match(twice.question, /2 attempts failed .*y.*z/);
});

test("FLW-R10 (from S4's review): a correction's attempt keeps the question it answers; none when there is none", () => {
  const started = startAttempt(task("a", "blocked"), item("a"), { now: at("2026-12-08T02:00:00Z"), session: "c.jsonl", pid: 7, correction: "f.md", resumes: "Which API?" });
  assert.equal(started.attempts.at(-1).resumes, "Which API?");
  assert.equal("resumes" in startAttempt(task("a", "done"), item("a"), { now: at("2026-12-08T02:00:00Z"), session: "c.jsonl", pid: 7, correction: "f.md" }).attempts.at(-1), false);
});

test("CUT-R6: an attempt keeps the general review's command its prompt gave; none when it gave none", () => {
  const start = (fields) => startAttempt(undefined, item("a"), { now: at("2026-12-08T02:00:00Z"), session: "s.jsonl", pid: 7, ...fields }).attempts[0];
  assert.equal(start({ generalReviewCommand: "bash r.sh" }).generalReviewCommand, "bash r.sh");
  for (const fields of [{}, { generalReviewCommand: null }]) assert.equal("generalReviewCommand" in start(fields), false);
});

test("FLW-R10: a blocked task's correction starts a fresh count: its earlier failures don't block it again", () => {
  const blocked = { ...task("a", "blocked", [{ startedAt: "t1", result: "failed", reason: "x" }, { startedAt: "t2", result: "failed", reason: "x" }]), question: "2 attempts failed. What should change?" };
  const resumed = startAttempt(blocked, item("a"), { now: at("2026-12-08T02:00:00Z"), session: "c.jsonl", pid: 7, correction: "20261208T015000Z-a.md" });
  assert.equal(resumed.state, "running");
  assert.equal(endAttempt(resumed, { now: at("2026-12-08T02:30:00Z"), result: "failed", reason: "y" }, 2).state, "waiting");
  assert.equal(endAttempt(resumed, { now: at("2026-12-08T02:30:00Z"), result: "done", reason: "answered" }, 2).state, "done");
});


test("CHK-R5: a failed attempt keeps its check (command, log, tail) for the retry; an attempt without one has none", () => {
  const running = startAttempt(undefined, { id: "a", branch: "feat/a" }, { now: new Date("2026-12-07T10:00:00Z"), session: "s", pid: 1 });
  const check = { command: "npm run full", log: "/l", tail: "boom" };
  const failed = endAttempt(running, { now: new Date("2026-12-07T11:00:00Z"), result: "failed", reason: "r", check }, 2);
  assert.deepEqual(failed.attempts[0].check, check);
  const again = startAttempt(failed, { id: "a", branch: "feat/a" }, { now: new Date("2026-12-07T12:00:00Z"), session: "s2", pid: 2 });
  const newer = { command: "npm run full", log: "/l2", tail: "again" };
  const second = endAttempt(again, { now: new Date("2026-12-07T13:00:00Z"), result: "failed", reason: "r", check: newer }, 3);
  assert.equal("check" in second.attempts[0], false, "only the latest failure keeps its tail");
  assert.deepEqual(second.attempts[1].check, newer);
  const plain = endAttempt(running, { now: new Date("2026-12-07T11:00:00Z"), result: "failed", reason: "r" }, 2);
  assert.equal("check" in plain.attempts[0], false);
});
