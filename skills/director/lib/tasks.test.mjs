import { test } from "node:test";
import assert from "node:assert/strict";
import { areasOverlap, endAttempt, judgeAttempt, nextItem, startAttempt } from "./tasks.mjs";

const item = (id, extra = {}) => ({ id, title: id, branch: `feat/${id}`, after: [], areas: [], ...extra });
const task = (id, state, attempts = []) => ({ id, branch: `feat/${id}`, state, attempts });
const at = (iso) => new Date(iso);

test("DIR-R4: the first item neither done nor blocked comes next", () => {
  const items = [item("a"), item("b"), item("c")];
  assert.deepEqual(nextItem(items, {}, new Set()), { kind: "item", item: items[0] });
  assert.deepEqual(nextItem(items, { a: task("a", "done") }, new Set()), { kind: "item", item: items[1] });
  assert.deepEqual(nextItem(items, { a: task("a", "done"), b: task("b", "blocked") }, new Set()), { kind: "item", item: items[2] });
});

test("DIR-R11: a waiting task (a failed attempt to retry, a quota or a stop) comes next again in its place", () => {
  const items = [item("a"), item("b")];
  assert.deepEqual(nextItem(items, { a: task("a", "waiting") }, new Set()), { kind: "item", item: items[0] });
});

test("DIR-R4, DIR-R14: an item waiting for an unmerged one is skipped, the next goes on; merged, it comes in its place", () => {
  const items = [item("a"), item("b", { after: ["a"] }), item("c")];
  const tasks = { a: task("a", "done") };
  assert.deepEqual(nextItem(items, tasks, new Set()), { kind: "item", item: items[2] }, "a done but not merged");
  assert.deepEqual(nextItem(items, tasks, new Set(["a"])), { kind: "item", item: items[1] });
  assert.deepEqual(nextItem(items, { a: task("a", "blocked") }, new Set()), { kind: "item", item: items[2] }, "a blocked: b waits, c goes on");
});

test("DIR-R15: a stop item halts the director when it is next; work before it goes first; removed, the work resumes", () => {
  const stop = { stop: true, reason: "meeting" };
  assert.deepEqual(nextItem([stop, item("a")], {}, new Set()), { kind: "stop", reason: "meeting" });
  assert.deepEqual(nextItem([item("a"), stop, item("b")], {}, new Set()), { kind: "item", item: item("a") });
  assert.deepEqual(nextItem([item("a"), stop, item("b")], { a: task("a", "done") }, new Set()), { kind: "stop", reason: "meeting" });
  assert.deepEqual(nextItem([item("a"), item("b")], { a: task("a", "done") }, new Set()), { kind: "item", item: item("b") });
});

test("DIR-R15: an item skipped for an unmerged dependency doesn't hide a stop item after it", () => {
  const items = [item("b", { after: ["a"] }), { stop: true, reason: "" }, item("c")];
  assert.deepEqual(nextItem(items, {}, new Set()), { kind: "stop", reason: "" });
});

test("DIR-R4: nothing left: says why (done, blocked, waiting for a merge)", () => {
  const result = nextItem([item("a"), item("b"), item("c", { after: ["b"] })], { a: task("a", "done"), b: task("b", "blocked") }, new Set());
  assert.equal(result.kind, "none");
  assert.match(result.why, /1 done/);
  assert.match(result.why, /1 blocked/);
  assert.match(result.why, /1 waiting for a merge/);
});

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

test("DIR-R6: running items are skipped; the first whose areas overlap no running task's comes next", () => {
  const items = [item("a", { areas: ["src"] }), item("b", { areas: ["src/api"] }), item("c", { areas: ["docs"] })];
  const result = nextItem(items, { a: task("a", "running") }, new Set(), [["src"]]);
  assert.equal(result.kind, "item");
  assert.equal(result.item.id, "c");
});

test("DIR-R6: nothing can start beside the running ones: says how many run and how many they hold", () => {
  const items = [item("a", { areas: ["src"] }), item("b", { areas: ["src/api"] }), item("c"), item("d", { areas: ["web"] })];
  const result = nextItem(items, { a: task("a", "running"), d: task("d", "done") }, new Set(), [["src"]]);
  assert.equal(result.kind, "none");
  assert.match(result.why, /1 done/);
  assert.match(result.why, /1 running/);
  assert.match(result.why, /2 waiting for a running task's areas/);
});

test("DIR-R6: without running tasks, areas change nothing (the maximum at 1 is as before)", () => {
  const items = [item("a", { areas: ["src"] }), item("b")];
  assert.equal(nextItem(items, {}, new Set()).item.id, "a");
  assert.equal(nextItem(items, {}, new Set(), []).item.id, "a");
});

test("DIR-S6: an attempt records the worktree it runs in, when it has one", () => {
  const started = startAttempt(undefined, item("a"), { now: at("2026-12-08T02:00:00Z"), session: "s.jsonl", pid: 7, identity: {}, checkout: "/home/agent/shop-tasks/a" });
  assert.equal(started.attempts[0].checkout, "/home/agent/shop-tasks/a");
  const inCheckout = startAttempt(undefined, item("a"), { now: at("2026-12-08T02:00:00Z"), session: "s.jsonl", pid: 7, identity: {} });
  assert.equal("checkout" in inCheckout.attempts[0], false);
});

test("DIR-R6: a running item is never next, even when its areas aren't among the busy ones", () => {
  const items = [item("a", { areas: ["src"] }), item("b", { areas: ["docs"] })];
  assert.equal(nextItem(items, { a: task("a", "running") }, new Set(), []).item.id, "b");
});
