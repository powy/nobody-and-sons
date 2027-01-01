// DIR-R16: nbs director prove-builders' command line, the script run in the VM and what is said of its answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { USAGE, parseCommandLine as parseTyped } from "./nbs-plan.mjs";
import { proveBuildersReport, proveBuildersScript } from "./prove-builders-plan.ts";

const parseCommandLine = (args: string[]) => parseTyped(args) as Record<string, any>;
const parse = (...args: string[]) => parseCommandLine(["director", "prove-builders", ...args]);

test("DIR-R16: nbs director prove-builders <project> <n>, n from 2 to 8, dry run and host as every command", () => {
  for (const builders of [2, 8]) {
    const parsed = parse("shop", String(builders), "--dry-run", "--host", "h");
    assert.equal(parsed.ok, true, parsed.error);
    assert.deepEqual([parsed.action, parsed.target, parsed.builders, parsed.dryRun, parsed.host], ["prove-builders", "shop", builders, true, "h"]);
  }
  assert.match(USAGE, /^ {2}director prove-builders <project> <n> /m);
});

test("DIR-R16: refused: no project, no number, one out of 2 to 8, one argument too many, a schedule; the other actions take no number", () => {
  assert.match(parse().error, /expects a project name/);
  for (const args of [["shop"], ["shop", "1"], ["shop", "9"], ["shop", "2.5"], ["shop", "two"], ["shop", ""]])
    assert.equal(parse(...args).error, "nbs director prove-builders expects a number of builders from 2 to 8 after the project", args.join(" "));
  assert.match(parse("shop", "2", "3").error, /unexpected argument: 3/);
  assert.match(parse("shop", "2", "--cancel").error, /only for nbs director stop/);
  assert.match(parseCommandLine(["director", "start", "shop", "2"]).error, /unexpected argument: 2/);
  assert.equal("builders" in parseCommandLine(["director", "start", "shop"]), false);
});

test("DIR-R16: the script runs the VM's launcher, in its dry run when asked", () => {
  assert.equal(proveBuildersScript("shop", 3, { dryRun: false }), "/usr/local/bin/nbs-director prove-builders shop 3");
  assert.equal(proveBuildersScript("shop", 3, { dryRun: true }), "/usr/local/bin/nbs-director prove-builders shop 3 --dry-run");
});

const context = { vm: "nbs-shop", project: "shop", builders: 3, dryRun: false };

test("DIR-R16: asked, what will run is said, and when the director takes it", () => {
  const asked = proveBuildersReport({ ok: true, stdout: "a greeting\nwill run x\nbuilders proof asked: 3\n", stderr: "" }, context);
  assert.equal(asked.ok, true);
  assert.match(asked.lines.join("\n"), /will run x/);
  assert.match(asked.lines.join("\n"), /once no session runs/);
  assert.doesNotMatch(asked.lines.join("\n"), /builders proof asked/);
  assert.equal(proveBuildersReport({ ok: true, stdout: "builders proof planned: 3\n", stderr: "" }, { ...context, dryRun: true }).ok, true);
});

test("DIR-R16: only the launcher's own last words count as asked; an older launcher and a refusal are said as such", () => {
  const failure = (answer: { ok: boolean; stdout: string; stderr: string; error?: string }) => {
    const { ok, lines } = proveBuildersReport(answer, context);
    assert.equal(ok, false);
    return lines.join("\n");
  };
  failure({ ok: true, stdout: "", stderr: "" }); // A dotfile that ends the shell early.
  // It takes prove-builders for a project.
  assert.match(failure({ ok: false, stdout: "", stderr: "No repo at /home/agent/prove-builders\n", error: "exit 1" }), /older than this command/);
  assert.match(failure({ ok: false, stdout: "", stderr: "fullCheckCommand is not set in settings.json\n", error: "exit 2" }), /fullCheckCommand is not set/);
  assert.match(failure({ ok: false, stdout: "", stderr: "", error: "Connection closed" }), /Connection closed/);
});
