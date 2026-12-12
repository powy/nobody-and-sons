// Unit tests of the review document a task's branch carries (spec docs/specs/DIR-director.md, DIR-R8, DIR-D23,
// Contracts, "The review document"): the kit's report, in the kit's place and form.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  OPTIONAL_SECTIONS,
  REPORT_HEADER_FIELDS,
  REVIEW_SECTIONS,
  reportableId,
  reportTaskId,
  reviewCopyPath,
  reviewDocumentOf,
  reviewDocumentProblems,
  withStackLine,
} from "./review.mjs";

const PATH = "docs/reports/2026-12-12-1015Z_none_login.md";
const TASK_ID = "2026-12-12-1015Z_none_login";

const header = (taskId = TASK_ID) =>
  [`- **Task ID:** ${taskId}`, "- **Spec / slice:** none", "- **Ticket:** none", "- **PR:** base: main", "- **Feature flag:** none"].join("\n");
const doc = (sections) => sections.map(([heading, text]) => `## ${heading}\n${text}\n`).join("\n");
const body = doc([
  ["Context", "Adds the login page."],
  ["Decisions made during the work", "- To confirm: sessions last 8 hours."],
  ["How to check", "npm test"],
  ["Verification", "12 passed; arbiter approved the red tests; review clean."],
]);
const full = `# feat(auth): add the login page\n\n${header()}\n\n${body}`;

test("DIR-R8, DIR-D23: the kit's header fields and the required sections, in the contract's words", () => {
  assert.deepEqual(REPORT_HEADER_FIELDS, ["Task ID", "Spec / slice", "Ticket", "PR", "Feature flag"]);
  assert.deepEqual(REVIEW_SECTIONS, ["Context", "Decisions made during the work", "How to check", "Verification"]);
  assert.deepEqual(OPTIONAL_SECTIONS, ["What was tried", "Findings", "Open points"]);
});

test("DIR-D23 (review): a roadmap id the kit's summary rule refuses can name no report", () => {
  for (const id of ["login", "a-b", "s2", "a1-b2-c3"]) assert.equal(reportableId(id), true, id);
  for (const id of ["a--b", "fix-", "-a", "Login"]) assert.equal(reportableId(id), false, id);
});

test("DIR-D23: a report's task ID is read from its kit path: <task ID>.md, or <CODE>/S<n>_<task ID>.md", () => {
  assert.equal(reportTaskId(PATH), TASK_ID);
  assert.equal(reportTaskId("docs/reports/AUTH/S2_2026-12-12-1015Z_none_login.md"), TASK_ID);
  assert.equal(reportTaskId("docs/reports/2026-12-12-1015Z_12_login-form.md"), "2026-12-12-1015Z_12_login-form");
  for (const path of [
    "docs/reports/2026-12-12-1015Z_login.md", // the old form, no ticket part
    "docs/reports/2026-12-12-1015_none_login.md", // no Z
    "docs/reports/2026-13-12-1015Z_none_login.md", // no 13th month
    "docs/reports/2026-12-12-2460Z_none_login.md", // no such minute
    "docs/reports/2026-12-12-1015Z_none_Login.md",
    "docs/reports/2026-12-12-1015Z_none_login-.md",
    "docs/reports/auth/S2_2026-12-12-1015Z_none_login.md",
    "docs/reports/AUTH/S0_2026-12-12-1015Z_none_login.md",
    "docs/reports/README.md",
    "docs/reports/_report-template.md",
    "reports/2026-12-12-1015Z_none_login.md",
  ]) assert.equal(reportTaskId(path), null, path);
});

test("DIR-R8, DIR-D23: the task's document among the files a branch adds: a kit report whose task ID ends with _<id>", () => {
  assert.equal(reviewDocumentOf(["src/a.js", PATH], "login"), PATH);
  assert.equal(reviewDocumentOf(["docs/reports/AUTH/S2_2026-12-12-1015Z_none_login.md"], "login"), "docs/reports/AUTH/S2_2026-12-12-1015Z_none_login.md");
  assert.equal(reviewDocumentOf(["docs/reports/2026-12-12-1015Z_none_xlogin.md", "docs/reports/2026-12-12-1015Z_login.md", "docs/login.md"], "login"), null);
  assert.equal(reviewDocumentOf([], "login"), null);
  // Several: the newest task ID (a retried task's last), wherever the file sits.
  assert.equal(
    reviewDocumentOf(["docs/reports/2026-12-13-0900Z_none_login.md", "docs/reports/AUTH/S2_2026-12-12-1015Z_none_login.md"], "login"),
    "docs/reports/2026-12-13-0900Z_none_login.md",
  );
  assert.equal(
    reviewDocumentOf(["docs/reports/2026-12-12-1015Z_none_login.md", "docs/reports/AUTH/S2_2026-12-13-0900Z_none_login.md"], "login"),
    "docs/reports/AUTH/S2_2026-12-13-0900Z_none_login.md",
  );
});

test("DIR-R8, DIR-D23: a complete report has no problem; optional sections may be there or not", () => {
  assert.deepEqual(reviewDocumentProblems(full, PATH), []);
  assert.deepEqual(reviewDocumentProblems(`${full}\n## Findings\nThe API pages its results.\n`, PATH), []);
});

test("DIR-D23: the title line comes first: '# <PR title>', blank lines before it allowed", () => {
  assert.deepEqual(reviewDocumentProblems(`\n${full}`, PATH), []);
  assert.deepEqual(reviewDocumentProblems(full.replace("# feat(auth)", "## feat(auth)"), PATH), ["no title: the first line must be '# <PR title>'"]);
  assert.deepEqual(reviewDocumentProblems(`Intro\n${full}`, PATH), ["no title: the first line must be '# <PR title>'"]);
});

test("DIR-D23: every header line of the kit's template, and the Task ID of the file's name", () => {
  assert.deepEqual(reviewDocumentProblems(full.replace("- **Ticket:** none\n", ""), PATH), ["no header line: - **Ticket:**"]);
  assert.deepEqual(reviewDocumentProblems(full.replace(`- **Task ID:** ${TASK_ID}`, "- **Task ID:** login"), PATH), [`Task ID: login, not the file's ${TASK_ID}`]);
  assert.deepEqual(reviewDocumentProblems(`# t\n\n${body}`, PATH), REPORT_HEADER_FIELDS.map((field) => `no header line: - **${field}:**`));
});

test("DIR-R8, DIR-D23: a missing section, or one without text before the next, is named by its heading", () => {
  assert.deepEqual(reviewDocumentProblems(full.replace("## How to check\nnpm test\n", ""), PATH), ["missing: How to check"]);
  assert.deepEqual(reviewDocumentProblems(full.replace("12 passed; arbiter approved the red tests; review clean.", "   "), PATH), ["empty: Verification"]);
  assert.deepEqual(reviewDocumentProblems(full.replace("## Verification", "### Verification"), PATH), ["missing: Verification"]);
  assert.deepEqual(reviewDocumentProblems(full.replace("## Verification", "## verification"), PATH), ["missing: Verification"]);
  // "none" counts as text.
  assert.deepEqual(reviewDocumentProblems(full.replace("- To confirm: sessions last 8 hours.", "none"), PATH), []);
});

test("DIR-R7, DIR-D23: the task's rules ask for the kit's report as the loop checks it, and for the review time in the answer", () => {
  const rules = readFileSync(new URL("../TASK.md", import.meta.url), "utf8");
  for (const heading of [...REVIEW_SECTIONS, ...OPTIONAL_SECTIONS]) assert.ok(rules.includes(`## ${heading}`), heading);
  for (const field of REPORT_HEADER_FIELDS) assert.ok(rules.includes(`- **${field}:**`), field);
  for (const word of ["DIRECTOR_OUTCOME", "reviewTime", "To confirm:", "_none_", "arbiter", "blocked", "docs/reports/", "never push"]) assert.ok(rules.includes(word), word);
  for (const gone of ["## What and why", "## Decisions to confirm", "## Test results", "## Review time"]) assert.ok(!rules.includes(gone), gone);
});

test("DIR-D23: the kit's report templates carry the same required sections and the To confirm marking", () => {
  for (const template of ["../../../kit/project-kit/docs/reports/_report-template.md", "../../../kit/agent-setup/core/skills/slice/report-template.md"]) {
    const text = readFileSync(new URL(template, import.meta.url), "utf8");
    for (const heading of [...REVIEW_SECTIONS, ...OPTIONAL_SECTIONS]) assert.ok(text.includes(`## ${heading}`), `${template}: ${heading}`);
    for (const field of REPORT_HEADER_FIELDS) assert.ok(text.includes(`- **${field}:**`), `${template}: ${field}`);
    assert.ok(text.includes("To confirm:"), `${template}: To confirm`);
  }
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
