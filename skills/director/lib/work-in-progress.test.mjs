import assert from "node:assert/strict";
import { test } from "node:test";
import { foldAdvice, wipCommits, wipSubject } from "./work-in-progress.mjs";

test("DSK-Q4: the rescue commits of a task are found by their subject, not another task's", () => {
  const subjects = [wipSubject("login", "failed"), "feat: login form", wipSubject("other", "done"), wipSubject("login", "blocked")];
  assert.deepEqual(wipCommits(subjects, "login"), [wipSubject("login", "failed"), wipSubject("login", "blocked")]);
});

test("DSK-Q4: no rescue commit, no advice", () => {
  assert.equal(foldAdvice([]), "");
});

test("DSK-Q4: the advice names the commits and asks to fold them before done, never rewriting pushed ones", () => {
  const text = foldAdvice([wipSubject("login", "failed")]);
  assert.match(text, /a work-in-progress commit/);
  assert.ok(text.includes(wipSubject("login", "failed")));
  assert.match(text, /fold it into proper commits/);
  assert.match(text, /Never rewrite a commit already pushed/);
  assert.match(foldAdvice([wipSubject("a", "x"), wipSubject("a", "y")]), /2 work-in-progress commits/);
});
