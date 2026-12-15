// FLW-S5 (FLW-R7, FLW-D19, FLW-D20): nbs correct's command line, its text's checks, the file's name, what it says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CORRECTION_MAX, correctionFileName, correctionTextProblem, correctionWritten, isTaskId, writeCorrectionScript } from "./correct-plan.mjs";
import { USAGE, parseCommandLine } from "./nbs-plan.mjs";

test("FLW-R7: nbs correct <project> <task id> [--file <path>], dry run and host as every command", () => {
  assert.deepEqual(parseCommandLine(["correct", "shop", "login"]), { ok: true, help: false, command: "correct", target: "shop", taskId: "login", file: null, host: undefined, dryRun: false });
  const full = parseCommandLine(["correct", "shop", "sign-in-2", "--file", "remark.md", "--dry-run", "--host", "h"]);
  assert.deepEqual([full.taskId, full.file, full.dryRun, full.host], ["sign-in-2", "remark.md", true, "h"]);
  assert.equal(parseCommandLine(["correct", "shop", "a", "--file", "-"]).file, "-");
  assert.match(USAGE, /^ {2}correct <project> <task id> \[--file <path>\] +a review remark/m);
});

test("FLW-R7: nbs correct refuses a missing or malformed task id, extra arguments, and --file elsewhere", () => {
  assert.match(parseCommandLine(["correct", "shop"]).error, /nbs correct expects a task id/);
  assert.match(parseCommandLine(["correct"]).error, /nbs correct expects a project name/);
  for (const id of ["Login", "a--b", "-a", "a-", "a_b", "a".repeat(64), "../x"]) assert.match(parseCommandLine(["correct", "shop", id]).error, /task id/, id);
  assert.match(parseCommandLine(["correct", "shop", "a", "b"]).error, /unexpected argument: b/);
  assert.match(parseCommandLine(["start", "shop", "--file", "x"]).error, /--file is only for nbs correct/);
  assert.equal(isTaskId("a".repeat(63)), true);
  assert.equal(isTaskId("a-1-b"), true);
});

test("FLW-D19: the file's name is the host's UTC time to the second, then the task id", () => {
  assert.equal(correctionFileName(new Date("2026-12-15T10:02:03.987Z"), "login"), "20261215T100203Z-login.md");
});

test("FLW-R7: a remark is refused empty, past 64 KiB, or not UTF-8; kept otherwise", () => {
  assert.equal(CORRECTION_MAX, 64 * 1024);
  assert.match(correctionTextProblem(Buffer.from("")), /empty/);
  assert.match(correctionTextProblem(Buffer.from(" \n\t\n")), /empty/);
  assert.match(correctionTextProblem(Buffer.alloc(CORRECTION_MAX + 1, "a")), /64 KiB/);
  assert.match(correctionTextProblem(Buffer.from([0x52, 0xff, 0x0a])), /UTF-8/);
  assert.equal(correctionTextProblem(Buffer.alloc(CORRECTION_MAX, "a")), null);
  assert.equal(correctionTextProblem(Buffer.from("Renomme le bouton « Enregistrer ».\n")), null);
});

test("FLW-R13, D20: the script reads no checkout and runs nothing of the project: it checks the task's file, writes a dot file, links it", () => {
  const script = writeCorrectionScript("shop", { id: "login", name: "20261215T100203Z-login.md", bytes: Buffer.from("x\n") });
  assert.match(script, /\/home\/agent\/director\/shop\/tasks\/login\.json/);
  assert.match(script, /umask 077/);
  assert.match(script, /mktemp \/home\/agent\/director\/shop\/corrections\/\.correction\.XXXXXX/);
  assert.match(script, /ln -T "\$t" \/home\/agent\/director\/shop\/corrections\/20261215T100203Z-login\.md/);
  assert.doesNotMatch(script, /x\n/, "the text only as base64");
  assert.doesNotMatch(script, /\bgit\b|checkout|\/home\/agent\/shop\b/);
});

test("FLW-R7: once written it says the file, the task's state, a blocked task's question, a merged task's new branch", () => {
  const name = "20261215T100203Z-login.md";
  assert.equal(correctionWritten(name, "login", JSON.stringify({ id: "login", branch: "feat/login", state: "done" })), "correction written: corrections/20261215T100203Z-login.md for login (done): the director runs it at its next step");
  assert.match(correctionWritten(name, "login", JSON.stringify({ id: "login", branch: "feat/login", state: "blocked", question: "Which API?" })), /\(blocked\): it answers: Which API\?/);
  assert.match(correctionWritten(name, "login", JSON.stringify({ id: "login", branch: "feat/login", state: "done", merged: "2026-12-15T09:00:00Z" })), /login is merged: the correction is new work on a new branch/);
  assert.match(correctionWritten(name, "login", "not json"), /for login \(state unknown\)/);
  assert.match(correctionWritten(name, "login", JSON.stringify({ id: "login", branch: "feat/login", state: "blocked", question: "line\nbreak \u001b[31m" })), /line\\nbreak \\u001b\[31m/, "the VM's text shown as one printable line");
});
