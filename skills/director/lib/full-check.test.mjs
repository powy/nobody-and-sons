import assert from "node:assert/strict";
import { test } from "node:test";
import { checksHold, escapeControl, flakyLine, flakyNote, fullCheckAdvice, fullCheckVerdict, lastCheckText, logTail, runsAgain, unsetVerdict, throughNote } from "./full-check.mjs";
import { upkeepPrompt } from "./upkeep.mjs";
import { impactPrompt } from "./impact.mjs";
import { endAttempt } from "./tasks.mjs";

test("CHK-R3: an unset fullCheckCommand holds the gate; any command, \"true\" included, doesn't", () => {
  assert.equal(checksHold({ fullCheckCommand: null }).limit, "checks");
  assert.match(checksHold({ fullCheckCommand: null }).reason, /fullCheckCommand is not set/);
  assert.equal(checksHold({ fullCheckCommand: "true" }), null);
  assert.equal(checksHold({ fullCheckCommand: "npm run check:full" }), null);
});

test("CHK-R5: the tail keeps the last lines, bounded, with control characters escaped", () => {
  const log = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
  assert.equal(logTail(log, { lines: 3 }), "line 97\nline 98\nline 99");
  assert.equal(logTail("a".repeat(50), { chars: 10 }), "a".repeat(10));
  assert.equal(escapeControl("red \u001b[31mtext\u0007\tok\n"), "red \\x1b[31mtext\\x07\tok\n");
  assert.equal(logTail("x\r\ny\r\n"), "x\ny");
  assert.ok(logTail("\u001b".repeat(2000), { chars: 100 }).length <= 100, "the limit counts the escaped text");
});

test("CHK-R1: a passing check has no verdict; a failure fails the attempt, keeping command, log and tail", () => {
  const base = { command: "npm run full", log: "/s/a.check.log", tail: "boom" };
  assert.equal(fullCheckVerdict({ ...base, result: { status: 0 } }), null);
  const failed = fullCheckVerdict({ ...base, result: { status: 1 } });
  assert.equal(failed.result, "failed");
  assert.match(failed.reason, /full check failed \(exit 1\): npm run full/);
  assert.deepEqual(failed.check, { command: "npm run full", log: "/s/a.check.log", tail: "boom" });
  assert.match(fullCheckVerdict({ ...base, result: { status: null, signal: null, error: { code: "ETIMEDOUT" } } }).reason, /timed out/);
  assert.match(fullCheckVerdict({ ...base, result: { status: null, signal: "SIGKILL" } }).reason, /killed, SIGKILL/);
});

test("CHK-R5: exit 75 blocks at once, the tail in the question", () => {
  const verdict = fullCheckVerdict({ command: "npm run full", log: "/s/a.check.log", tail: "docker: cannot connect", result: { status: 75 } });
  assert.equal(verdict.result, "blocked");
  assert.match(verdict.question, /exited with 75/);
  assert.match(verdict.question, /docker: cannot connect/);
  assert.match(verdict.question, /\/s\/a\.check\.log/);
});

test("CHK-R5, CHK-D13: the light check that stands for the full one is called by its name, in the reason, the question and the retry's prompt", () => {
  const light = { name: "light check", command: "npm run lint", log: "/s/a.check.log", tail: "boom" };
  const failed = fullCheckVerdict({ ...light, result: { status: 1 } });
  assert.match(failed.reason, /^the light check failed \(exit 1\): npm run lint/);
  const environment = fullCheckVerdict({ ...light, result: { status: 75 } });
  assert.match(environment.question, /The light check `npm run lint` exited with 75/);
  const prompt = lastCheckText({ attempts: [{ result: "failed", check: failed.check }] });
  assert.match(prompt, /The last light check failed/);
  for (const text of [failed.reason, environment.reason, environment.question, prompt]) assert.doesNotMatch(text, /full check/);
});

test("CHK-R3: a done task with no full command is blocked, never pushed", () => {
  assert.equal(unsetVerdict().result, "blocked");
  assert.match(unsetVerdict().question, /fullCheckCommand/);
});

test("CHK-R5: the retry's prompt names the failing command, the log and the tail of the last failed check", () => {
  const task = { attempts: [{ check: { command: "old", log: "/l/1", tail: "older" } }, { result: "failed", check: { command: "npm run full", log: "/l/2", tail: "expected 1, got 2" } }] };
  const text = lastCheckText(task);
  assert.match(text, /`npm run full`/);
  assert.match(text, /\/l\/2/);
  assert.match(text, /expected 1, got 2/);
  assert.doesNotMatch(text, /older/);
  assert.equal(lastCheckText({ attempts: [{ check: { command: "old", log: "/l/1", tail: "older" } }, { result: "failed" }] }), "", "an older failure is not the last one");
  assert.equal(lastCheckText({ attempts: [{ result: "failed" }] }), "");
  assert.equal(lastCheckText(undefined), "");
});

test("CHK-R5, ROL-R16: an interruption between a failed check and its retry keeps the check's log and tail for it", () => {
  const check = { command: "npm run full", log: "/l/1", tail: "expected 1, got 2" };
  const now = new Date("2027-01-02T10:00:00Z");
  const end = (task, ended) => endAttempt({ ...task, attempts: [...task.attempts, { session: "s" }] }, { now, reason: "r", ...ended }, 9);
  const failed = end({ attempts: [] }, { result: "failed", check });
  const notResumed = end(end(failed, { result: "interrupted", sessionId: "x" }), { result: "interrupted", notResumed: true });
  assert.match(lastCheckText(notResumed), /\/l\/1[^]*expected 1, got 2/);
  const failedOtherwise = end(notResumed, { result: "failed" });
  assert.equal(lastCheckText(failedOtherwise), "");
  assert.ok(failedOtherwise.attempts.every((attempt) => attempt.check === undefined));
});

test("CHK-R8: the prompts name the full command, slow suites included", () => {
  assert.match(fullCheckAdvice("npm run full"), /`npm run full`/);
  assert.match(fullCheckAdvice("npm run full"), /slow suites/);
  assert.equal(fullCheckAdvice(null), "");
  const task = { id: "a", branch: "feat/a" };
  const upkeep = { base: "main", baseTip: "a".repeat(40), tip: "b".repeat(40), failure: { kind: "conflict", files: ["x"] } };
  // CHK-R7: the loop runs the full command on an upkeep's and an impact's result too, and the prompts say so.
  assert.match(upkeepPrompt({ project: "p", task, upkeep, outcomePath: "/o", checkCommand: "c", fullCheckCommand: "npm run full" }), /`npm run full`.*the loop runs the same command/);
  const impact = { corrections: [{ task: "t", file: "f", from: "1", to: "2" }] };
  assert.match(impactPrompt({ project: "p", task, impact, outcomePath: "/o", checkCommand: "c", fullCheckCommand: "npm run full", correctionsFolder: "/c" }), /`npm run full`.*the loop runs the same command/);
});

test("CHK-R5 (review): a check that blocked the task is not offered to the next prompt as something to fix", () => {
  const check = { command: "make check", log: "/tmp/x.log", tail: "no docker" };
  assert.equal(lastCheckText({ attempts: [{ result: "blocked", check }] }), "");
  assert.match(lastCheckText({ attempts: [{ result: "failed", check }] }), /The last full check failed/);
});

test("CHK-D6: when the loop reuses passes, the advice names the helper, once, on the final commit; else it doesn't", () => {
  const advice = fullCheckAdvice("npm run full", { reuse: true });
  for (const word of ["`npm run full`", "`nbs-director full-check`", "final commit", "once"]) assert.ok(advice.includes(word), word);
  assert.doesNotMatch(fullCheckAdvice("npm run full"), /nbs-director/);
  assert.equal(fullCheckAdvice(null, { reuse: true }), "");
});

test("CHK-D7: a check that failed runs again; one that passed, met a failing environment (75) or ran out of time doesn't", () => {
  for (const result of [{ status: 1 }, { status: 2 }, { status: 127 }, { status: null, signal: "SIGKILL" }]) assert.equal(runsAgain(result), true, JSON.stringify(result));
  const timedOut = { code: "ETIMEDOUT" };
  for (const result of [{ status: 0 }, { status: 75 }, { status: null, signal: "SIGTERM", error: timedOut }, { status: 143, signal: null, error: timedOut }]) assert.equal(runsAgain(result), false, JSON.stringify(result));
});

test("CHK-D7: the verdict of a second run is today's, with the first run's log named in it, its reason and the retry's prompt", () => {
  const second = { command: "npm run full", log: "/s/a.check.2.log", firstLog: "/s/a.check.log", tail: "boom" };
  assert.equal(fullCheckVerdict({ ...second, result: { status: 0 } }), null);
  const failed = fullCheckVerdict({ ...second, result: { status: 1 } });
  assert.equal(failed.result, "failed");
  assert.match(failed.reason, /^the full check failed \(exit 1\): npm run full/);
  assert.deepEqual(failed.check, { command: "npm run full", log: "/s/a.check.2.log", firstLog: "/s/a.check.log", tail: "boom" });
  const environment = fullCheckVerdict({ ...second, result: { status: 75 } });
  assert.equal(environment.result, "blocked");
  const prompt = lastCheckText({ attempts: [{ result: "failed", check: failed.check }] });
  for (const text of [failed.reason, environment.question, prompt]) for (const log of [second.log, second.firstLog]) assert.ok(text.includes(log), `${log} in: ${text}`);
});

test("CHK-D7: the review copy's line is a flaky pass's note, never a reused pass's or none", () => {
  const note = flakyNote("/s/a.check.log");
  assert.match(note, /passed at its second run: flaky/);
  assert.ok(note.includes("/s/a.check.log"), "the first run's log is named");
  assert.equal(flakyLine(note), note);
  assert.equal(flakyLine("full check: reused the pass of 2026-12-09T14:00:00.000Z"), undefined);
  assert.equal(flakyLine(undefined), undefined);
});

test("CHK-D8: a pass on a stack's top is said through it on the branches below, its flakiness with it", () => {
  assert.equal(throughNote("feat/c", undefined), "full check: passed through feat/c");
  assert.equal(throughNote("feat/c", "full check: reused the pass of 2026-12-26T10:00:00.000Z"), "full check: passed through feat/c");
  const flaky = throughNote("feat/c", flakyNote("/logs/s1.check.log"));
  assert.match(flaky, /^full check: passed through feat\/c at its second run: flaky .*\/logs\/s1\.check\.log/);
  assert.equal(flakyLine(flaky), flaky, "the review copy says it");
  assert.equal(flakyLine(throughNote("feat/c", undefined)), undefined);
});
