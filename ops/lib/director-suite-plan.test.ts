// CHK-D12: nbs director suite's command line, the script run in the VM and what is said of its answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { USAGE, parseCommandLine as parseTyped } from "./nbs-plan.mjs";
import { directorSuiteReport, directorSuiteScript } from "./director-suite-plan.ts";

const parseCommandLine = (args: string[]) => parseTyped(args) as Record<string, any>;
const parse = (...args: string[]) => parseCommandLine(["director", "suite", ...args]);

test("CHK-D12: nbs director suite <project> [<branch>], dry run and host as every command", () => {
  const every = parse("shop", "--dry-run", "--host", "h");
  assert.deepEqual([every.ok, every.action, every.target, "branch" in every, every.dryRun, every.host], [true, "suite", "shop", false, true, "h"]);
  const one = parse("shop", "feat/cart");
  assert.deepEqual([one.ok, one.target, one.branch, one.dryRun], [true, "shop", "feat/cart", false]);
  assert.match(USAGE, /^ {2}director suite <project> \[<branch>\] /m);
});

test("CHK-D12: refused: no project, a name that is no branch (the VM's shell reads it), one argument too many, a schedule", () => {
  assert.match(parse().error, /expects a project name/);
  for (const branch of ["cart", "feat/cart;reboot", "feat/$(id)", "feat/a b", "main", "feat/../x", ""]) assert.match(parse("shop", branch).error, /not a branch the gate accepts/, branch);
  assert.match(parse("shop", "feat/a", "feat/b").error, /unexpected argument: feat\/b/);
  assert.match(parse("shop", "--cancel").error, /only for nbs director stop/);
  assert.match(parseCommandLine(["director", "pause", "shop", "feat/a"]).error, /unexpected argument: feat\/a/);
});

test("CHK-D12: the script runs the VM's launcher, for a branch or every stack, in its dry run when asked", () => {
  assert.equal(directorSuiteScript("shop", undefined, { dryRun: false }), "/usr/local/bin/nbs-director suite shop");
  assert.equal(directorSuiteScript("shop", "feat/cart", { dryRun: true }), "/usr/local/bin/nbs-director suite shop feat/cart --dry-run");
});

const context = { vm: "nbs-shop", project: "shop", dryRun: false };

test("CHK-D12: asked, the stacks are said and when the director takes them; planned in a dry run; nothing to run is no failure", () => {
  const asked = directorSuiteReport({ ok: true, stdout: "a greeting\nfeat/z\nbig tests asked\n", stderr: "" }, context);
  assert.equal(asked.ok, true);
  assert.ok(asked.lines.includes("feat/z"));
  assert.match(asked.lines.at(-1) ?? "", /before any new item/);
  assert.equal(asked.lines.includes("big tests asked"), false);
  const planned = directorSuiteReport({ ok: true, stdout: "feat/z\nbig tests planned\n", stderr: "" }, { ...context, dryRun: true });
  assert.equal(planned.ok, true);
  assert.match(planned.lines.at(-1) ?? "", /^\(dry run\) nothing asked/);
  for (const dryRun of [true, false]) {
    const none = directorSuiteReport({ ok: true, stdout: "no stack lacks a pass\nbig tests: nothing to run\n", stderr: "" }, { ...context, dryRun });
    assert.deepEqual([none.ok, none.lines[0]], [true, "no stack lacks a pass"]);
    assert.match(none.lines.at(-1) ?? "", /nothing asked/);
  }
});

test("CHK-D12: only the launcher's own last words count as asked; an older launcher and a refusal are said as such", () => {
  const failure = (answer: { ok: boolean; stdout: string; stderr: string; error?: string }) => {
    const { ok, lines } = directorSuiteReport(answer, context);
    assert.equal(ok, false);
    return lines.join("\n");
  };
  failure({ ok: true, stdout: "", stderr: "" });
  failure({ ok: true, stdout: "big tests planned\n", stderr: "" });
  assert.match(failure({ ok: false, stdout: "", stderr: "No repo at /home/agent/suite\n", error: "exit 1" }), /older than this command.*nbs project update shop/);
  assert.match(failure({ ok: false, stdout: "", stderr: 'suiteCommand is not set\n', error: "exit 2" }), /suiteCommand is not set/);
  assert.match(failure({ ok: false, stdout: "", stderr: "", error: "Connection closed" }), /Connection closed/);
});
