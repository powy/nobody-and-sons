import assert from "node:assert/strict";
import { test } from "node:test";
import { foldAdvice, wipCommits, wipMessage, wipSubject } from "./work-in-progress.mjs";

/** The title the loop gave these commits before: branches made then still hold it. */
const oldSubject = (taskId, result) => `chore(director): work in progress of ${taskId}, ${result}`;

test("DSK-Q4: the work-in-progress commit has a Conventional title, a body, and the attempt's result on the body's second line", () => {
  assert.equal(wipSubject("login"), "chore: keep the unfinished work of login");
  assert.equal(
    wipMessage("login", "failed"),
    "chore: keep the unfinished work of login\n\nThe work as it stood when the session ended; the next attempt goes on from here.\nResult: failed",
  );
});

test("DSK-Q4: without a result, the body is its first line alone", () => {
  assert.equal(wipMessage("login"), "chore: keep the unfinished work of login\n\nThe work as it stood when the session ended; the next attempt goes on from here.");
});

test("DSK-Q4: no word of the message names the director, an agent or a tool", () => {
  for (const result of ["done", "failed", "blocked", "stopped", "quota", undefined]) assert.doesNotMatch(wipMessage("login", result), /director|agent|claude|\bloop\b|\bAI\b/i);
});

test("DSK-Q4: the work-in-progress commits of a task are found by their title, old form and new, not another task's", () => {
  const mine = [wipSubject("login"), oldSubject("login", "failed"), oldSubject("login", "blocked")];
  const others = ["feat: login form", wipSubject("other"), wipSubject("login-page"), oldSubject("other", "done"), oldSubject("login-page", "failed")];
  assert.deepEqual(wipCommits([...others, ...mine], "login"), mine);
});

test("DSK-Q4: no work-in-progress commit, no advice", () => {
  assert.equal(foldAdvice([]), "");
});

test("DSK-Q4: the advice names the commits, old form and new, and asks to fold them before done, never rewriting pushed ones", () => {
  for (const subject of [wipSubject("login"), oldSubject("login", "failed")]) {
    const text = foldAdvice([subject]);
    assert.match(text, /a work-in-progress commit/);
    assert.ok(text.includes(`"${subject}"`));
    assert.match(text, /fold it into proper commits/);
    assert.match(text, /Never rewrite a commit already pushed/);
  }
  const both = foldAdvice([wipSubject("a"), oldSubject("a", "failed")]);
  assert.match(both, /2 work-in-progress commits/);
  assert.ok(both.includes(`"${wipSubject("a")}", "${oldSubject("a", "failed")}"`));
});
