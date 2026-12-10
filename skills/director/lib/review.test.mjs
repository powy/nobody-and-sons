// Unit tests of the review document a task's branch carries (spec docs/specs/DIR-director.md, DIR-R8, DIR-D18,
// Contracts, "The review document").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { REVIEW_HEADINGS, reviewCopyPath, reviewDocumentOf, reviewDocumentProblems, withStackLine } from "./review.mjs";

const doc = (sections) => sections.map(([heading, text]) => `## ${heading}\n${text}\n`).join("\n");
const full = doc([
  ["What and why", "Adds the login page."],
  ["Decisions to confirm", "none"],
  ["How to check", "npm test"],
  ["Test results", "12 passed"],
  ["Review time", "about 15 minutes"],
]);

test("DIR-R8: the five headings, in the contract's words", () => {
  assert.deepEqual(REVIEW_HEADINGS, ["What and why", "Decisions to confirm", "How to check", "Test results", "Review time"]);
});

test("DIR-R8: a document with every heading and its text has no problem", () => {
  assert.deepEqual(reviewDocumentProblems(`# Login\n\n${full}`), []);
});

test("DIR-R8: a missing heading, or one without text before the next, is a problem named by its heading", () => {
  assert.deepEqual(reviewDocumentProblems(doc([["What and why", "x"], ["How to check", "y"], ["Test results", "z"], ["Review time", "5 min"]])), ["missing: Decisions to confirm"]);
  assert.deepEqual(reviewDocumentProblems(full.replace("12 passed", "   ")), ["empty: Test results"]);
  assert.deepEqual(reviewDocumentProblems(""), REVIEW_HEADINGS.map((heading) => `missing: ${heading}`));
});

test("DIR-R8: a heading counts only as a level-2 heading at the start of a line, its case as written", () => {
  assert.deepEqual(reviewDocumentProblems(full.replace("## Review time", "### Review time")), ["missing: Review time"]);
  assert.deepEqual(reviewDocumentProblems(full.replace("## Review time", "Text ## Review time")), ["missing: Review time"]);
  assert.deepEqual(reviewDocumentProblems(full.replace("## Review time", "## review time")), ["missing: Review time"]);
});

test("DIR-R8: the task's document among the files a branch adds: under docs/reports/, named _<id>.md", () => {
  assert.equal(reviewDocumentOf(["src/a.js", "docs/reports/2026-12-07-2300Z_login.md"], "login"), "docs/reports/2026-12-07-2300Z_login.md");
  assert.equal(reviewDocumentOf(["docs/reports/AUTH/S2_login.md"], "login"), "docs/reports/AUTH/S2_login.md");
  assert.equal(reviewDocumentOf(["docs/reports/2026-12-07-2300Z_xlogin.md", "docs/login.md", "reports/x_login.md"], "login"), null);
  assert.equal(reviewDocumentOf([], "login"), null);
  // Several: the last in name order (the newest of a retried task).
  assert.equal(reviewDocumentOf(["docs/reports/2026-12-08-0900Z_login.md", "docs/reports/2026-12-07-2300Z_login.md"], "login"), "docs/reports/2026-12-08-0900Z_login.md");
});

test("DIR-R7, DIR-R8: the task's rules ask for the same five headings the loop checks, and for its answer file", () => {
  const rules = readFileSync(new URL("../TASK.md", import.meta.url), "utf8");
  for (const heading of REVIEW_HEADINGS) assert.ok(rules.includes(`## ${heading}`), heading);
  for (const word of ["DIRECTOR_OUTCOME", "arbiter", "blocked", "docs/reports/", "never push"]) assert.ok(rules.includes(word), word);
});

test("REV-R2: a pushed branch's review document is copied to reviews/<id>.md in the director's folder", () => {
  assert.equal(reviewCopyPath("login"), "reviews/login.md");
});

test("REV-D5, REV-D11 (review): the stack line is the copy's third line, its own paragraph; one already there is replaced, never doubled", () => {
  const line = "Stack: 2 of 3 on feat/x1, base main";
  assert.equal(withStackLine("# x2\n\n## What and why\nwork\n", line), `# x2\n\n${line}\n\n## What and why\nwork\n`);
  assert.equal(withStackLine("# x2\n\nStack: 2 of 3 on feat/x1, base feat/x1\n\n## What and why\nwork\n", line), `# x2\n\n${line}\n\n## What and why\nwork\n`);
  assert.equal(withStackLine("# x2", line), `# x2\n\n${line}\n`);
  assert.equal(withStackLine("# x2\n", line), `# x2\n\n${line}\n`);
});
