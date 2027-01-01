// Unit tests of the review document a task's branch carries (spec docs/specs/DIR-director.md, DIR-R8, DIR-D23,
// Contracts, "The review document"): the kit's report, in the kit's place and form.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { REQUIRED_AGENTS } from "./review-ran.mjs";
import { wipSubject } from "./work-in-progress.mjs";
import {
  lastCommitProblem,
  OPTIONAL_SECTIONS,
  REPORT_HEADER_FIELDS,
  REVIEW_SECTIONS,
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

test("DIR-R8 (review): a heading line of 60 000 spaces is read at once (no regex backtracking)", () => {
  const started = performance.now();
  reviewDocumentProblems(`## a${" ".repeat(60_000)}x\n`, PATH);
  assert.ok(performance.now() - started < 200, "reading took too long");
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

// ROL-R2: the last commit of the branch of task login, judged.
const lastCommit = (changedPaths, subject = "docs(auth): report of login") => lastCommitProblem({ subject, changedPaths, reportPath: PATH, branch: "feat/login", id: "login" });

test("ROL-R2: the last commit changes the task's report, and nothing outside docs/", () => {
  assert.equal(lastCommit([PATH]), null);
  assert.equal(lastCommit(["docs/specs/AUTH-login.md", PATH]), null);
  assert.equal(lastCommit([PATH], "feat: any title"), null, "its title is asked for, not judged");
});

test("ROL-R2: any other last commit is refused, saying what it holds and what to do", () => {
  const advice = `: commit the report (${PATH}) again as the last commit, titled \`docs(<scope>): report of login\`, its Verification as run on the final code, with nothing outside docs/, then answer done`;
  const refused = (why) => `the last commit of feat/login is not its report: ${why}${advice}`;
  assert.equal(lastCommit(["src/a.js"]), refused("it changes src/a.js, outside docs/"));
  assert.equal(lastCommit([PATH, "src/a.js", "docs.md"]), refused("it changes src/a.js, docs.md, outside docs/"));
  assert.equal(lastCommit(["docs/specs/AUTH-login.md"]), refused("it doesn't change the report"));
  assert.equal(lastCommit(["docs/reports/2026-12-11-0900Z_none_login.md"]), refused("it doesn't change the report"), "an earlier report of the task");
  assert.equal(lastCommit([]), refused("it doesn't change the report"));
  assert.equal(lastCommit([PATH], wipSubject("login")), refused("it holds what the session left uncommitted"));
});

test("ROL-R2: a refusal stays short and on one line, whatever the paths", () => {
  const problem = lastCommit(["a\nb\u001b.js", ...Array.from({ length: 50 }, (_, index) => `src/${"x".repeat(100)}${index}.js`)]);
  assert.doesNotMatch(problem, /[\n\u001b]/);
  assert.ok(problem.length < 700, `${problem.length}`);
  assert.match(problem, /x…, outside docs\//, "said cut");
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

test("ROL-R2: the task's rules say that the report is the last commit, with nothing outside docs/, and give its title", () => {
  const rules = readFileSync(new URL("../TASK.md", import.meta.url), "utf8");
  const beforeDone = rules.split("## Before you answer `done`\n")[1].split("\n## ")[0];
  const line = beforeDone.split("\n").find((each) => each.includes("Commit it on the branch")) ?? "";
  for (const word of ["as its last commit", "`docs(<scope>): report of <task id>`", "nothing outside `docs/`"]) assert.ok(line.includes(word), word);
  const failed = beforeDone.split("\n").find((each) => each.includes("**When it fails,**")) ?? "";
  assert.match(failed, /commit the report again/, "a fix after the report");
});

test("CUT-R4: the task's rules name every agent the loop requires, where they say what it refuses", () => {
  const rules = readFileSync(new URL("../TASK.md", import.meta.url), "utf8");
  const line = rules.split("\n").find((each) => each.includes("it refuses a `done` whose log shows no launch of")) ?? "";
  assert.ok(REQUIRED_AGENTS.includes("reviewer-risk"));
  for (const agent of REQUIRED_AGENTS) assert.ok(line.includes(`\`${agent}\``), agent);
});

test("DIR-R7: the task's rules say how to wait for a long command, where they speak of the checks", () => {
  const rules = readFileSync(new URL("../TASK.md", import.meta.url), "utf8");
  const beforeDone = rules.split("## Before you answer `done`\n")[1].split("\n## ")[0];
  for (const word of ["in the foreground", "`wait <pid>`", "Never loop on `pgrep -f <name>` or `ps | grep <name>`"]) assert.ok(beforeDone.includes(word), word);
});

test("CHK-D6: the task's rules ask for the full check through the helper, once, on the final commit, after the document's commit", () => {
  const rules = readFileSync(new URL("../TASK.md", import.meta.url), "utf8");
  const beforeDone = rules.split("## Before you answer `done`\n")[1].split("\n## ")[0];
  const line = beforeDone.split("\n").find((each) => each.includes("`nbs-director full-check`")) ?? "";
  assert.match(line, /\bonce\b/);
  assert.match(line, /final commit/);
  const committed = beforeDone.indexOf("Commit it on the branch");
  assert.ok(committed >= 0 && committed < beforeDone.indexOf("`nbs-director full-check`"), "after the document's commit");
  assert.doesNotMatch(beforeDone, /with the full check command your prompt names/, "no earlier step runs it too");
  const scope = rules.split("## Your scope\n")[1].split("\n## ")[0];
  assert.match(scope, /check-passes/, "the helper's folder is never the session's to write");
});

test("REV-R6: the task's rules say that a spec at draft may be approved: no reason to answer blocked", () => {
  const rules = readFileSync(new URL("../TASK.md", import.meta.url), "utf8");
  const gates = rules.split("## The skills, at their gates\n")[1].split("\n## ")[0];
  for (const word of ["`Status: draft`", "no reason to answer `blocked`"]) assert.ok(gates.includes(word), word);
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
  assert.equal(withStackLine("# x2\n\n## Context\nwork\n", line), `# x2\n\n${line}\n\n## Context\nwork\n`);
  assert.equal(withStackLine("# x2\n\nStack: 2 of 3 on feat/x1, base feat/x1\n\n## Context\nwork\n", line), `# x2\n\n${line}\n\n## Context\nwork\n`);
  assert.equal(withStackLine("# x2", line), `# x2\n\n${line}\n`);
  assert.equal(withStackLine("# x2\n", line), `# x2\n\n${line}\n`);
});
