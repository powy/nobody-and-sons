import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { correctionPrompt } from "./corrections.mjs";
import { generalReviewText, generalReviewVerdict, isGeneralReviewMissing, isRefusedForGeneralReview, NEITHER_RUN_NOR_SAID, ranGeneralReview, saysNotRun } from "./general-review.mjs";
import { endAttempt } from "./tasks.mjs";

const COMMAND = "bash ~/bin/other-review.sh";
const line = (value) => JSON.stringify(value);
const bash = (command, extra = {}) => line({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command } }] }, ...extra });
const answered = (fields = {}) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b1", content: "x", ...fields }] } });
const ran = (command, setting = COMMAND) => ranGeneralReview(`${bash(command)}\n${answered()}`, setting);

test("CUT-R6: a call of the command counts as a run, answered well, with an error, or started in the background", () => {
  const call = bash(`${COMMAND} origin/main`);
  assert.equal(ranGeneralReview(`${call}\n${answered()}`, COMMAND), true);
  assert.equal(ranGeneralReview(`${call}\n${answered({ is_error: true, content: "Exit code 127: not found" })}`, COMMAND), true);
  assert.equal(ranGeneralReview(`${call}\n${answered({ content: "Command running in background with ID: x" })}`, COMMAND), true);
});

test("CUT-R6: the ways a session writes the call are runs", () => {
  for (const command of [
    `${COMMAND} origin/main > .agent-review/general-review.md 2>&1`,
    `cd ~/shop && ${COMMAND} origin/main; tail -1 out`,
    `mkdir -p x\n${COMMAND} origin/main`,
    `timeout -k 30 1800 ${COMMAND} origin/main`,
    `REVIEW_EFFORT=high nohup ${COMMAND} origin/main &`,
    `echo "$(${COMMAND} origin/main)"`,
    `# don't wait\n${COMMAND} origin/main`,
    "bash /home/agent/bin/other-review.sh origin/main",
    "bash $HOME/bin/other-review.sh origin/main",
    `cat > notes.md <<END\nnotes\nEND\n${COMMAND} origin/main`,
    `cd ~/shop && \\\n  ${COMMAND} origin/main`,
    `timeout 1800 \\\n  ${COMMAND} origin/main`,
    `# a note \\\n${COMMAND} origin/main`,
    `{ ${COMMAND} origin/main; echo "exit $?"; } > out 2>&1`,
    `if ! ${COMMAND} origin/main; then echo no; fi`,
    `if false; then :; elif ${COMMAND} origin/main; then :; fi`,
    `while ${COMMAND} origin/main; do break; done`,
    `until ${COMMAND} origin/main; do break; done`,
  ]) {
    assert.equal(ran(command), true, command);
  }
});

test("CUT-R6: a setting that starts with a variable or a time limit is found too", () => {
  for (const setting of ["REVIEW_EFFORT=high bash r.sh", "timeout 1800 bash r.sh"]) assert.equal(ran(`${setting} origin/main`, setting), true, setting);
});

test("CUT-R6: a command only quoted, read or named is no run", () => {
  for (const command of [
    `echo "${COMMAND} origin/main"`,
    `echo ${COMMAND}`,
    `echo if ${COMMAND}`,
    "cat ~/bin/other-review.sh",
    `git commit -m "docs: how to review\n\n${COMMAND} origin/main"`,
    `cat > report.md <<'END'\n${COMMAND} origin/main\nEND`,
    `# ${COMMAND} origin/main`,
    `${COMMAND}.bak origin/main`,
  ]) {
    assert.equal(ran(command), false, command);
  }
});

test("CUT-R6: a subagent's call, another tool's, or what the session says, is no run", () => {
  const command = `${COMMAND} origin/main`;
  assert.equal(ranGeneralReview(bash(command, { parent_tool_use_id: "toolu_x" }), COMMAND), false);
  assert.equal(ranGeneralReview(line({ type: "assistant", message: { content: [{ type: "tool_use", id: "1", name: "Write", input: { command } }] } }), COMMAND), false);
  assert.equal(ranGeneralReview(line({ type: "assistant", message: { content: [{ type: "text", text: command }] } }), COMMAND), false);
  assert.equal(ranGeneralReview("", COMMAND), false);
});

test("CUT-R6: the review document's line says that it was not run, with its reason", () => {
  for (const text of ["## Verification\nGeneral review: not run (no credit left)\n", "- General review: not run (not signed in).", "x\r\nGeneral review: not run (an error)\r\n"]) {
    assert.equal(saysNotRun(text), true, text);
  }
  for (const text of ["", "General review: done", "General review: not run", "General review: not run ( )", "The line `General review: not run (<reason>)` is asked for."]) {
    assert.equal(saysNotRun(text), false, text);
  }
});

test("CUT-R6: the line counts in backticks or in bold, and not with its reason left to fill", () => {
  for (const text of ["- `General review: not run (not signed in)`", "**General review: not run (not signed in)**", "* **General review:** not run (not signed in)", "- **General review**: not run (not signed in)"]) assert.equal(saysNotRun(text), true, text);
  for (const text of ["General review: not run (<reason>)", "- `General review: not run (<reason>)`"]) assert.equal(saysNotRun(text), false, text);
});

test("CUT-R6: a long line or a long command never stalls the loop", () => {
  const started = Date.now();
  assert.equal(saysNotRun(`General review: not run (${"x".repeat(60_000)}`), false);
  assert.equal(ran(`timeout ${"-k ".repeat(36)}x`), false);
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});

test("CUT-R6, CUT-Q13: the verdict: nothing missing, refused alone, refused with another failure, recorded once refused, a document that can't be read not judged", () => {
  const missing = { command: COMMAND, logText: "", documentText: "", attempts: [{ session: "s" }], failure: null };
  const failure = { result: "failed", reason: "no review document" };
  assert.deepEqual(generalReviewVerdict({ ...missing, command: null }), { refusal: null });
  assert.deepEqual(generalReviewVerdict({ ...missing, command: null, failure }), { refusal: failure });
  assert.deepEqual(generalReviewVerdict(missing), { refusal: { result: "incomplete", reason: NEITHER_RUN_NOR_SAID } });
  assert.deepEqual(generalReviewVerdict({ ...missing, failure }), { refusal: { result: "failed", reason: `no review document; ${NEITHER_RUN_NOR_SAID}` } });
  const attempts = [{ result: "incomplete", reason: NEITHER_RUN_NOR_SAID }, { session: "s" }];
  assert.deepEqual(generalReviewVerdict({ ...missing, attempts }), { refusal: null, generalReview: "not attempted" });
  assert.deepEqual(generalReviewVerdict({ ...missing, attempts, failure }), { refusal: failure, generalReview: "not attempted" });
  assert.deepEqual(generalReviewVerdict({ ...missing, documentText: null, failure }), { refusal: failure });
});

test("CUT-R6: missing only with the setting, and with neither a run nor the line", () => {
  const nothing = { command: COMMAND, logText: "", documentText: "" };
  assert.equal(isGeneralReviewMissing(nothing), true);
  assert.equal(isGeneralReviewMissing({ ...nothing, command: null }), false);
  assert.equal(isGeneralReviewMissing({ ...nothing, logText: bash(`${COMMAND} origin/main`) }), false);
  assert.equal(isGeneralReviewMissing({ ...nothing, documentText: "General review: not run (no credit left)" }), false);
});

test("CUT-R6, CUT-Q13: refused once for a task, and once for each of its corrections", () => {
  const refused = { result: "incomplete", reason: NEITHER_RUN_NOR_SAID };
  assert.equal(isRefusedForGeneralReview([{ session: "s" }]), false);
  assert.equal(isRefusedForGeneralReview([refused, { result: "failed", reason: "tests fail" }, { session: "s" }]), true);
  assert.equal(isRefusedForGeneralReview([{ result: "failed", reason: "tests fail" }, { session: "s" }]), false, "another failure is not the refusal");
  assert.equal(isRefusedForGeneralReview([{ result: "failed", reason: `the session's log shows no run of the reviewer-risk agent: launch it; ${NEITHER_RUN_NOR_SAID}` }, { session: "s" }]), true, "named with a missing agent: the one refusal");
  assert.equal(isRefusedForGeneralReview([refused, { session: "s", correction: "f.md" }]), false);
  assert.equal(isRefusedForGeneralReview([refused, { ...refused, correction: "f.md" }, { session: "s", correction: "f.md" }]), true);
});

test("CUT-Q13: an incomplete attempt waits for the next one and isn't counted", () => {
  const running = { id: "a", branch: "feat/a", state: "running", attempts: [{ startedAt: "2026-12-07T10:00:00.000Z" }] };
  const end = (task, result) => endAttempt(task, { now: new Date("2026-12-07T11:00:00Z"), result, reason: "r" }, 2);
  const incomplete = end(running, "incomplete");
  assert.deepEqual([incomplete.state, incomplete.attempts[0].result], ["waiting", "incomplete"]);
  assert.equal(end({ ...incomplete, attempts: [...incomplete.attempts, { startedAt: "x" }] }, "failed").state, "waiting", "one failure of two");
});

test("CUT-R6, CUT-D22: the prompt's text gives the command with the branch's base, how to run it, and the line; nothing without the setting", () => {
  assert.equal(generalReviewText(null, "main"), "");
  const text = generalReviewText(COMMAND, "feat/below");
  assert.ok(text.includes(`\`${COMMAND} origin/feat/below\``), text);
  for (const part of [/\bonce\b/, /final code/, /with the other reviews/, /in the background/, /General review: not run \(<reason>\)/, /never blocks/]) assert.match(text, part);
  assert.ok(Number(/(\d+) ms/.exec(text)?.[1]) > 25 * 60_000, "a limit above the script's own 25 minutes");
});

test("CUT-R6: a correction's prompt gives the command too, and says nothing of it without the setting", () => {
  const base = { project: "shop", task: { id: "a", branch: "feat/a", state: "done", attempts: [] }, file: "f.md", filePath: "/c/f.md", outcomePath: "/t/o.json", rules: "CORRECTION.md" };
  assert.doesNotMatch(correctionPrompt(base), /general review/i);
  const generalReview = generalReviewText(COMMAND, "main");
  assert.ok(correctionPrompt({ ...base, generalReview }).includes(generalReview));
});

test("CUT-R6: the task's rules speak of the general review only on condition that the prompt gives its command", () => {
  const rules = readFileSync(new URL("../TASK.md", import.meta.url), "utf8");
  const lines = rules.split("\n").filter((each) => /general review/i.test(each));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /only when your prompt gives its command/);
  assert.match(lines[0], /`General review: not run \(<reason>\)`/);
  assert.doesNotMatch(readFileSync(new URL("../CORRECTION.md", import.meta.url), "utf8"), /general review/i);
});
