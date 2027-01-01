// ROL-R16 (ROL-S24): a correction interrupts the running task: how often, by which session it goes on, which logs are
// judged together, and what the resumed session is told.
import { test } from "node:test";
import assert from "node:assert/strict";
import { interruptedItems, isInterrupted, judgeResumed, logsJudgedTogether, mustFinishFirst, resumableSession, resumeProblem, resumePrompt, sessionIdOf } from "./interruptions.mjs";

const ID = "9f971e07-76fc-42b9-8266-2eab9c359406";
const OTHER_ID = "11111111-2222-4333-8444-555555555555";
const attempt = (result, extra = {}) => ({ startedAt: "2026-12-27T08:00:00.000Z", session: "s.jsonl", ...(result ? { result } : {}), ...extra });
const interrupted = (extra = {}) => attempt("interrupted", { sessionId: ID, ...extra });
const notResumed = (extra = {}) => attempt("interrupted", { continues: ID, notResumed: true, ...extra });
const task = (state, ...attempts) => ({ id: "b", branch: "feat/b", state, attempts });
const line = (value) => JSON.stringify(value);

test("ROL-R16: a task is interrupted while it waits after an interrupted attempt, no longer once it runs or ended otherwise", () => {
  assert.equal(isInterrupted(task("waiting", interrupted())), true);
  assert.equal(isInterrupted(task("running", interrupted(), attempt())), false);
  assert.equal(isInterrupted(task("waiting", interrupted(), attempt("failed"))), false);
  assert.equal(isInterrupted(undefined), false);
});

test("ROL-R16: interrupted twice in a row, an item finishes first; an attempt that ended by itself starts the count again", () => {
  assert.equal(mustFinishFirst([attempt()]), false);
  assert.equal(mustFinishFirst([interrupted(), attempt()]), false);
  assert.equal(mustFinishFirst([interrupted(), interrupted(), attempt()]), true);
  assert.equal(mustFinishFirst([interrupted(), interrupted(), attempt("failed"), attempt()]), false);
  assert.equal(mustFinishFirst([interrupted(), attempt("failed"), interrupted(), attempt()]), false);
});

test("ROL-R16: a stop, the quota or a session that couldn't be resumed neither adds to the interruptions in a row nor ends them", () => {
  assert.equal(mustFinishFirst([interrupted(), notResumed(), attempt()]), false, "one interruption");
  for (const between of ["stopped", "quota"]) assert.equal(mustFinishFirst([interrupted(), attempt(between), interrupted(), attempt()]), true, between);
});

test("ROL-R16: the session id is the log's own, whatever a killed session left at its end", () => {
  assert.equal(sessionIdOf(`${line({ type: "system", subtype: "init", session_id: ID })}\n${line({ type: "assistant", session_id: ID })}\n{"type":"resu`), ID);
  assert.equal(sessionIdOf("Error: not logged in\n"), undefined);
  assert.equal(sessionIdOf(line({ type: "system", session_id: "--not-an-id" })), undefined, "never an option on the command line");
  assert.equal(sessionIdOf(""), undefined);
});

test("ROL-R16: an interrupted task goes on in its session; one whose session couldn't be resumed, or has no id, in a new one", () => {
  assert.equal(resumableSession(task("waiting", interrupted())), ID);
  assert.equal(resumableSession(task("waiting", interrupted(), notResumed())), undefined);
  assert.equal(resumableSession(task("waiting", attempt("interrupted"))), undefined);
  assert.equal(resumableSession(task("waiting", attempt("failed"))), undefined);
  assert.equal(resumableSession(undefined), undefined);
});

test("ROL-R16: a session that had no turn was not resumed, its own error said; one that had a turn was", () => {
  // What the CLI (2.1.358) prints for an id it doesn't know.
  const refused = `No conversation found with session ID: ${ID}\n${line({ type: "result", subtype: "error_during_execution", num_turns: 0, errors: [`No conversation found with session ID: ${ID}`] })}\n`;
  assert.match(resumeProblem(refused), /No conversation found/);
  assert.match(resumeProblem(""), /without a turn/);
  assert.equal(resumeProblem(line({ type: "assistant", message: { content: [] } })), null);
});

test("ROL-R16: the interrupted tasks that go on are those the roadmap still has, in its order", () => {
  const tasks = { a: task("waiting", interrupted()), b: task("waiting", interrupted()), c: task("waiting", attempt("failed")), gone: task("waiting", interrupted()) };
  const items = [{ stop: true }, { id: "b" }, { id: "c" }, { id: "a" }, { id: "new" }];
  assert.deepEqual(interruptedItems(items, tasks).map((item) => item.id), ["b", "a"]);
});

test("ROL-R16: only a failed attempt that was to go on in a session, ended without a turn, becomes one not resumed", () => {
  const failed = { result: "failed", reason: "no answer" };
  const ended = { attempt: attempt(undefined, { continues: ID }), alive: false, logText: "" };
  const { reason, ...judged } = judgeResumed(failed, ended);
  assert.deepEqual(judged, { result: "interrupted", notResumed: true });
  assert.match(reason, /could not be resumed/);
  for (const other of [{ attempt: attempt() }, { alive: true }, { logText: line({ type: "assistant" }) }]) assert.equal(judgeResumed(failed, { ...ended, ...other }), failed);
  for (const result of ["done", "blocked", "quota", "stopped"]) assert.deepEqual(judgeResumed({ result }, ended), { result });
  assert.equal(judgeResumed(null, ended), null, "still running");
});

test("ROL-R16, CHK-R9: the logs of one session's attempts are judged together, in order; a new attempt alone", () => {
  const first = interrupted({ session: "1.jsonl" });
  const second = interrupted({ session: "2.jsonl", continues: ID });
  assert.deepEqual(logsJudgedTogether([first, second, attempt(undefined, { session: "3.jsonl", continues: ID })]), ["1.jsonl", "2.jsonl", "3.jsonl"]);
  assert.deepEqual(logsJudgedTogether([first, notResumed({ session: "2.jsonl" }), attempt(undefined, { session: "3.jsonl" })]), ["3.jsonl"]);
  const other = interrupted({ session: "0.jsonl", sessionId: OTHER_ID });
  assert.deepEqual(logsJudgedTogether([other, first, attempt(undefined, { session: "3.jsonl", continues: ID })]), ["1.jsonl", "3.jsonl"]);
});

test("ROL-R16: the resumed session is told why it was interrupted, where its work is, what it lost, what still counts and how to answer", () => {
  const told = { item: { id: "b", branch: "feat/b" }, outcomePath: "/h/tasks/b.outcome.json" };
  const text = resumePrompt(told);
  for (const part of [/interrupted/, /correction/, /feat\/b/, /nobody refused/i, /reviews?.*count/i, /\/h\/tasks\/b\.outcome\.json/, /"done"/, /"blocked"/]) assert.match(text, part);
  assert.doesNotMatch(text, /merge origin/);
  assert.doesNotMatch(text, /the user asked/, "ROL-S29: whoever or whatever caused it");
  assert.match(resumePrompt({ ...told, merged: "main" }), /main.*merged/);
  assert.match(resumePrompt({ ...told, conflict: { base: "main", files: ["x.txt"] } }), /x\.txt[^]*merge origin\/main/);
  assert.match(resumePrompt({ ...told, fold: "Fold the commit." }), /Fold the commit\./);
});
