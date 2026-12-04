// Integration test of the nbs entry point and its runner (spec docs/specs/CMD-user-commands.md), with real child
// processes in a scratch folder. Prerequisite: node on the PATH. Changes nothing outside the scratch folder.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runSteps } from "./nbs-run.mjs";

const NBS = fileURLToPath(new URL("../nbs.mjs", import.meta.url));
let scratch;
before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-run-"));
});
after(() => rmSync(scratch, { recursive: true, force: true }));

const nbs = (...args) => spawnSync(process.execPath, [NBS, ...args], { encoding: "utf8" });
const nodeStep = (name, code) => ({ name, command: process.execPath, args: ["-e", code] });

test("CMD-R1: nbs without a command prints the usage and exits 2", () => {
  const result = nbs();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Usage/);
});

test("CMD-R1: an unknown command exits 2 before anything runs", () => {
  const result = nbs("bogus");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Usage/);
});

test("CMD-R1: --help prints the usage and exits 0", () => {
  const result = nbs("--help");
  assert.equal(result.status, 0);
  assert.match(result.stdout + result.stderr, /factory init/);
  assert.match(result.stdout + result.stderr, /alias nbs=/);
});

test("CMD-R2: the runner stops at the first failing step and names it", async () => {
  const marker = join(scratch, "third-ran");
  const steps = [nodeStep("first", "process.exit(0)"), nodeStep("second", "process.exit(3)"), nodeStep("third", `require("fs").writeFileSync(${JSON.stringify(marker)}, "")`)];
  const lines = [];
  const result = await runSteps(steps, { dryRun: false, say: (line) => lines.push(line), rerun: "node ops/nbs.mjs factory init" });
  assert.equal(result.ok, false);
  assert.equal(result.failed, "second");
  assert.equal(existsSync(marker), false);
  const output = lines.join("\n");
  assert.match(output, /second/);
  assert.match(output, /run .*again.*node ops\/nbs\.mjs factory init/is);
});

test("CMD-R2: every command is printed before it runs", async () => {
  const lines = [];
  await runSteps([nodeStep("only", "process.exit(0)")], { dryRun: false, say: (line) => lines.push(line), rerun: "nbs" });
  assert.ok(lines.some((line) => line.startsWith("+ ") && line.includes("process.exit(0)")), lines.join("\n"));
});

test("CMD-R4: with --dry-run the runner goes through every step even when one stops", async () => {
  const marker = join(scratch, "dry-third-ran");
  const steps = [nodeStep("first", "process.exit(1)"), nodeStep("second", `require("fs").writeFileSync(${JSON.stringify(marker)}, "")`)];
  const lines = [];
  const result = await runSteps(steps, { dryRun: true, say: (line) => lines.push(line), rerun: "node ops/nbs.mjs factory init --dry-run" });
  assert.equal(existsSync(marker), true);
  assert.match(lines.join("\n"), /later step.*earlier/i);
  assert.equal(result.ok, false);
  assert.equal(result.failed, "first");
});

test("CMD-R5: a skipped step is not run, and its reason is printed", async () => {
  const marker = join(scratch, "skipped-ran");
  const lines = [];
  const steps = [{ ...nodeStep("image", `require("fs").writeFileSync(${JSON.stringify(marker)}, "")`), skip: "a base image exists" }];
  const result = await runSteps(steps, { dryRun: false, say: (line) => lines.push(line), rerun: "nbs" });
  assert.equal(result.ok, true);
  assert.equal(existsSync(marker), false);
  assert.ok(lines.some((line) => line.includes("a base image exists")));
});
