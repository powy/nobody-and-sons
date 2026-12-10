// Integration test of the nbs entry point and its runner (spec docs/specs/CMD-user-commands.md), with real child
// processes in a scratch folder. Prerequisite: node on the PATH. Changes nothing outside the scratch folder; reads
// this repo's config/hosts/nbs-nobody-and-sons.json (the host copy's file).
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

test("CMD-R5, CMD-R2: a step given as a function is prepared only when its turn comes, after the steps before it ran", async () => {
  const marker = join(scratch, "first-ran");
  let seenMarker = null;
  const steps = [
    nodeStep("first", `require("fs").writeFileSync(${JSON.stringify(marker)}, "")`),
    () => {
      seenMarker = existsSync(marker);
      return nodeStep("second", "process.exit(0)");
    },
  ];
  const result = await runSteps(steps, { dryRun: false, say: () => {}, rerun: "nbs" });
  assert.equal(result.ok, true);
  assert.equal(seenMarker, true);
});

test("CMD-R2: a step prepared as a stop ends a real run there, with its reason and the rerun line", async () => {
  const marker = join(scratch, "after-stop-ran");
  const lines = [];
  const steps = [{ name: "image", stop: "the pool could not be read" }, nodeStep("after", `require("fs").writeFileSync(${JSON.stringify(marker)}, "")`)];
  const result = await runSteps(steps, { dryRun: false, say: (line) => lines.push(line), rerun: "node ops/nbs.mjs factory init" });
  assert.equal(result.ok, false);
  assert.equal(result.failed, "image");
  assert.equal(existsSync(marker), false);
  assert.match(lines.join("\n"), /the pool could not be read/);
  assert.match(lines.join("\n"), /node ops\/nbs\.mjs factory init/);
});

test("CMD-R2: the closing line of a run with a skipped step says so", async () => {
  const lines = [];
  await runSteps([{ ...nodeStep("image", "process.exit(0)"), skip: "a base image exists" }], { dryRun: false, say: (line) => lines.push(line), rerun: "nbs" });
  assert.match(lines.at(-1), /skipped/);
});

test("CMD-R6: an undeclared GitHub address stops before any step, printing the JSON for the host file", () => {
  // nbs-nobody-and-sons: the host copy's file in this repo (config/README.md), read only.
  const result = nbs("project", "init", "https://github.com/nbs--placeholder/brand-new.git", "--host", "nbs-nobody-and-sons", "--dry-run");
  assert.equal(result.status, 1);
  const output = result.stdout + result.stderr;
  assert.match(output, /config\/hosts\/nbs-nobody-and-sons\.json/);
  assert.match(output, /"brand-new"/);
  assert.match(output, /"github":\s*"nbs--placeholder\/brand-new"/);
  assert.doesNotMatch(output, /^\+ /m);
});

// REV-S5: nbs meeting is now nbs review; the old name runs the same, after one line saying so (on stderr, first).
test("REV-S5: nbs meeting runs as nbs review, after one line naming the new command", () => {
  const old = nbs("meeting", "prepare", "no-such-project", "--dry-run");
  const now = nbs("review", "prepare", "no-such-project", "--dry-run");
  assert.equal(old.status, now.status);
  assert.equal(old.stdout, now.stdout);
  const [first, ...rest] = old.stderr.split("\n");
  assert.match(first, /nbs meeting is now nbs review/);
  assert.equal(rest.join("\n"), now.stderr);
  assert.doesNotMatch(now.stderr, /nbs meeting/);
});

// REV-S5 (gate): the heading each run prints names nbs review, by either name (stdout only: meeting-io's own
// "nbs meeting needs workspaces.root" on stderr is left for after REV-S2). `sample` is the host copy's project.
test("REV-S5: nbs review prepare <project> prints its heading as nbs review, and the old name prints the same", () => {
  const now = nbs("review", "prepare", "sample", "--dry-run");
  const old = nbs("meeting", "prepare", "sample", "--dry-run");
  assert.match(now.stdout, /^nbs review prepare sample/m);
  assert.doesNotMatch(now.stdout, /nbs meeting/);
  assert.equal(old.stdout, now.stdout);
  assert.equal(old.status, now.status);
});

test("REV-S5: nbs review prepare --new prints its heading as nbs review, and the old name prints the same", () => {
  const now = nbs("review", "prepare", "--new", "--dry-run");
  const old = nbs("meeting", "prepare", "--new", "--dry-run");
  assert.match(now.stdout, /^nbs review prepare --new/m);
  assert.doesNotMatch(now.stdout, /nbs meeting/);
  assert.equal(old.stdout, now.stdout);
  assert.equal(old.status, now.status);
});

// Review of REV-S5: a command line refused under the old name prints the note first, then the error and the usage.
test("REV-S5: nbs meeting with a wrong argument says the new name first, then refuses as nbs review does", () => {
  const old = nbs("meeting", "shop");
  const now = nbs("review", "shop");
  assert.equal(old.status, 2);
  assert.equal(old.status, now.status);
  const [first, ...rest] = old.stderr.split("\n");
  assert.match(first, /nbs meeting is now nbs review/);
  assert.equal(rest.join("\n"), now.stderr);
});
