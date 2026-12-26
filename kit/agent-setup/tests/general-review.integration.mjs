// Integration test of the general review's script (spec docs/specs/CUT-cut-and-review-once.md, CUT-R7): run for real in a
// scratch checkout, with a stand-in for Codex that prints what Codex 0.174.0 printed in each case (recorded 2026-12-26).
// Prerequisite: Linux with bash, git and coreutils' timeout; writes only under a temporary folder, removed afterwards.
// Run: node --test kit/agent-setup/tests/general-review.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "core", "bin", "general-review.sh");
const scratch = mkdtempSync(join(tmpdir(), "nbs-general-review-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const FINDINGS = "One bug.\n\nReview comment:\n\n- [P1] The quota is read twice — app.js:1-1";
const TOOL_TEXT = "tool-text-never-in-the-line";
const [LOGIN_TEXT, REVIEW_TEXT, COMMAND_TEXT, FAILURE_TEXT] = ["login", "review", "command", "failure"].map((source) => `${TOOL_TEXT}-of-the-${source}`);
const ran = (exitCode, output = "") =>
  JSON.stringify({ type: "item.completed", item: { id: "item_0", type: "command_execution", command: "/bin/bash -lc 'git diff main'", aggregated_output: output, exit_code: exitCode, status: exitCode === 0 ? "completed" : "failed" } });
const COMPLETED = JSON.stringify({ type: "turn.completed", usage: { input_tokens: 0 } });
const failed = (message) => JSON.stringify({ type: "turn.failed", error: { message: `${message} ${FAILURE_TEXT}` } });

// What the stand-in does in each case: the events it prints, the review it writes, its exit code.
const CASES = {
  good: { events: [ran(1), ran(0, "+const quota = 1"), COMPLETED], review: FINDINGS, exit: 0 },
  "out of credit": { events: [failed("You’ve hit your usage limit.")], review: "", exit: 1 },
  "over its quota": { events: [failed("Quota exceeded. Check your plan and billing details.")], review: "", exit: 1 },
  "a sign-in that expired": { events: [failed("unexpected status 401 Unauthorized: Unauthorized")], review: "", exit: 1 },
  "an error": { events: [failed("bad model")], review: "", exit: 1 },
  // A command of the review printed a limit's words: the failure is still an ordinary error.
  "an error after reading code about limits": { events: [ran(0, "usage limit, quota exceeded, 401 Unauthorized"), failed("bad model")], review: "", exit: 1 },
  "an empty answer": { events: [ran(0), COMPLETED], review: "", exit: 0 },
  "an answer without a command": { events: [COMPLETED], review: FINDINGS, exit: 0 },
  // No sandbox: every command fails, one of them quoting a success.
  "an answer whose commands all failed": { events: [ran(101, `${COMMAND_TEXT} "exit_code":0,"status":"completed"}}`), COMPLETED], review: FINDINGS, exit: 0 },
};

const git = (cwd, ...args) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

const standIn = ({ calls, scenario, signedIn, late }) => `#!${process.execPath}
const { appendFileSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const keys = Object.keys(process.env).filter((name) => name.endsWith("_API_KEY"));
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args, keys }) + "\\n");
console.error(args[0] === "login" ? ${JSON.stringify(LOGIN_TEXT)} : ${JSON.stringify(REVIEW_TEXT)});
if (args[0] === "login") process.exit(${signedIn ? 0 : 1});
const { events, review, exit } = ${JSON.stringify(CASES[scenario])};
const answer = () => {
  for (const line of args.includes("--json") ? events : [review]) console.log(line);
  writeFileSync(args[args.indexOf("--output-last-message") + 1], review);
  process.exit(exit);
};
if (${late === "ignores the request to end"}) process.on("SIGTERM", () => {});
setTimeout(answer, ${late ? 60000 : 0});
`;

/** A home with the stand-in where Codex is installed, and a checkout one commit ahead of `main`. */
const setUp = (name, { installed = true, scenario = "good", signedIn = true, late = null } = {}) => {
  const root = join(scratch, name.replaceAll(" ", "-"));
  const [home, repo, temporary, calls] = ["home", "repo", "tmp", "calls.jsonl"].map((part) => join(root, part));
  for (const folder of [join(home, ".local", "bin"), repo, temporary]) mkdirSync(folder, { recursive: true });
  if (installed) writeFileSync(join(home, ".local", "bin", "codex"), standIn({ calls, scenario, signedIn, late }), { mode: 0o755 });
  const commit = (message) => git(repo, "-c", "user.name=t", "-c", "user.email=t@nbs.invalid", "commit", "-q", "--allow-empty", "-m", message);
  git(repo, "init", "-q", "-b", "main");
  commit("base");
  git(repo, "checkout", "-q", "-b", "feat/x");
  writeFileSync(join(repo, "app.js"), "const quota = 1;\n");
  git(repo, "add", ".");
  commit("change");
  const run = (args = ["main"], env = {}) => {
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GENERAL_REVIEW_")));
    return spawnSync("bash", [SCRIPT, ...args], { cwd: repo, encoding: "utf8", timeout: 50000, env: { ...inherited, HOME: home, TMPDIR: temporary, ...env } });
  };
  const called = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  const reviews = () => called().filter(({ args }) => args[0] !== "login");
  return { repo, temporary, run, called, reviews, output: join(root, "review.md") };
};
const lastLine = (result) => result.stdout.trimEnd().split("\n").at(-1);
/** It ended 0, with the line as its last one and, when an output file was given, as that file's only text. */
const assertNotRun = (result, reason, output) => {
  const line = `General review: not run (${reason})`;
  assert.equal(result.status, 0, result.stderr);
  assert.equal(lastLine(result), line, result.stderr);
  assert.ok(!result.stdout.includes(TOOL_TEXT), "the tool's own text is not on the standard output");
  if (output) assert.equal(readFileSync(output, "utf8"), `${line}\n`);
};

test("CUT-R7: without Codex, the script ends 0 with its line", () => {
  const { run, output } = setUp("missing", { installed: false });
  assertNotRun(run(["main", output]), "Codex is not installed", output);
});

test("CUT-R7: without a base branch, or with one that doesn't exist, it ends 0 with its line and asks for no review", () => {
  const { run, reviews, repo, output } = setUp("no base");
  assertNotRun(run([]), "no base branch given");
  assert.equal(git(repo, "status", "--porcelain", "--ignored"), "");
  assertNotRun(run(["", output]), "no base branch given", output);
  assertNotRun(run(["origin/gone", output]), "the base branch does not exist", output);
  assertNotRun(run(["--all", output]), "the base branch does not exist", output);
  assert.deepEqual(reviews(), []);
});

test("CUT-R7: with Codex not signed in, it ends 0 with its line and asks for no review", () => {
  const { run, reviews, output } = setUp("signed out", { signedIn: false });
  assertNotRun(run(["main", output]), "Codex is not signed in", output);
  assert.deepEqual(reviews(), []);
});

for (const [scenario, reason, message] of [
  ["out of credit", "no credit left", FAILURE_TEXT],
  ["over its quota", "no credit left", FAILURE_TEXT],
  ["a sign-in that expired", "Codex is not signed in", FAILURE_TEXT],
  ["an error", "Codex ended with an error", FAILURE_TEXT],
  ["an error after reading code about limits", "Codex ended with an error", FAILURE_TEXT],
  ["an empty answer", "Codex ended with an error", REVIEW_TEXT],
  ["an answer without a command", "Codex answered without having read the code", REVIEW_TEXT],
  ["an answer whose commands all failed", "Codex answered without having read the code", COMMAND_TEXT],
])
  test(`CUT-R7: ${scenario}: one try, then the line with a reason of the script's own, in place of an older run's findings`, () => {
    const { run, reviews, output } = setUp(scenario, { scenario });
    writeFileSync(output, "an older run's findings\n");
    const result = run(["main", output]);
    assertNotRun(result, reason, output);
    assert.ok(result.stderr.includes(message), "the tool's message is in the session's output");
    assert.equal(reviews().length, 1);
  });

for (const late of ["ends when asked", "ignores the request to end"])
  test(`CUT-R7: a late Codex that ${late} is ended for good, and the line says so`, () => {
    const { run, reviews, output } = setUp(late, { late });
    const started = Date.now();
    assertNotRun(run(["main", output], { GENERAL_REVIEW_TIMEOUT: "1s" }), "no answer in time", output);
    assert.ok(Date.now() - started < 30000);
    assert.equal(reviews().length, 1);
  });

test("CUT-R7: a review's findings are in the output file, its folder made if needed, and the last line names it", () => {
  const { run, reviews, repo } = setUp("good");
  const result = run(["main", ".agent-review/general-review.md"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(lastLine(result), "General review: done, findings in .agent-review/general-review.md");
  assert.equal(readFileSync(join(repo, ".agent-review", "general-review.md"), "utf8").trimEnd(), FINDINGS);
  assert.equal(reviews().length, 1);
});

test("CUT-R7, CUT-Q17: Codex reviews the branch against its base, read-only and never asking, whatever its configuration and its rules", () => {
  const { run, reviews } = setUp("read only");
  run();
  const [{ args }] = reviews();
  assert.equal(args[0], "exec");
  assert.ok(args.includes("review"));
  assert.equal(args[args.indexOf("--base") + 1], "main");
  // Codex runs a command its rules allow outside the sandbox, even a read-only one, and starts the MCP servers of its
  // configuration outside it too: both are left out, and the two settings alone wouldn't be enough.
  for (const flag of ["--ignore-rules", "--ignore-user-config"]) assert.ok(args.includes(flag), flag);
  for (const setting of ['sandbox_mode="read-only"', 'approval_policy="never"']) assert.equal(args[args.indexOf(setting) - 1], "-c", setting);
  assert.ok(!args.some((arg) => /bypass|--trust|full-access/.test(arg)));
});

test("CUT-R7: the model and the effort come from the environment, else from the defaults; no API key reaches Codex", () => {
  const { run, called, reviews } = setUp("settings");
  run(["main"], { OPENAI_API_KEY: "x", CODEX_API_KEY: "x" });
  run(["main"], { GENERAL_REVIEW_MODEL: "other-model", GENERAL_REVIEW_EFFORT: "low" });
  const settings = reviews().map(({ args }) => args.filter((arg) => arg.startsWith("model")).sort());
  assert.deepEqual(settings, [['model="gpt-6.2-sol"', 'model_reasoning_effort="high"'], ['model="other-model"', 'model_reasoning_effort="low"']]);
  assert.ok(called().every(({ keys }) => !keys.includes("OPENAI_API_KEY") && !keys.includes("CODEX_API_KEY")));
});

test("CUT-R7: the time limit is 25 minutes by default", () => {
  const { run, temporary } = setUp("default limit");
  // A stand-in for `timeout` that notes what it is asked: the limit can't be waited for here.
  writeFileSync(join(temporary, "timeout"), `#!/bin/sh\necho "$*" > ${join(temporary, "asked")}\nexit 124\n`, { mode: 0o755 });
  assertNotRun(run(["main"], { PATH: `${temporary}:${process.env.PATH}` }), "no answer in time");
  assert.match(readFileSync(join(temporary, "asked"), "utf8"), / 25m /);
});

test("CUT-R7: without an output file, the findings go to a temporary file and the checkout is unchanged", () => {
  const { run, repo, temporary } = setUp("no output");
  const [, path] = lastLine(run()).match(/^General review: done, findings in (.+)$/);
  assert.equal(dirname(path), temporary);
  assert.equal(readFileSync(path, "utf8").trimEnd(), FINDINGS);
  assert.deepEqual(readdirSync(temporary), [basename(path)], "nothing else is left behind");
  assert.equal(git(repo, "status", "--porcelain", "--ignored"), "");
});

test("CUT-R7: when it can't write its files, it still ends 0 with its line", () => {
  const { run, reviews, repo, output } = setUp("unwritable");
  assertNotRun(run(["main", join(repo, "app.js", "review.md")]), "the output file can't be written");
  assertNotRun(run(["main"], { TMPDIR: join(repo, "absent") }), "no temporary file can be made");
  assertNotRun(run(["main", output], { TMPDIR: join(repo, "absent") }), "no temporary file can be made", output);
  assert.deepEqual(reviews(), []);
});
