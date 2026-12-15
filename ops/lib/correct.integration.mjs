// Integration (FLW-S5: FLW-R7, R13, FLW-D20): nbs correct's write script, run by bash on a scratch director folder.
// Prerequisite: bash, base64. Run: node --test ops/lib/correct.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NAME_TAKEN, NO_TASK, writeCorrectionScript } from "./correct-plan.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-correct-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
// As nbs runs a VM script: a login shell (bash -lic) of the agent's home.
const run = (script) => spawnSync("bash", ["-lic", script], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: scratch } });
const TASK = JSON.stringify({ id: "login", branch: "feat/login", state: "done", attempts: [] });
const NAME = "20261215T100203Z-login.md";
const REMARK = "Rename the button to « Save ».\nAnd keep the old label in the tooltip.\n";
const director = (name, { task = TASK } = {}) => {
  const folder = join(scratch, name, "director", "shop");
  mkdirSync(join(folder, "tasks"), { recursive: true });
  if (task !== null) writeFileSync(join(folder, "tasks", "login.json"), task);
  return folder;
};
const write = (folder, name = NAME, text = REMARK) => run(writeCorrectionScript("shop", { id: "login", name, bytes: Buffer.from(text) }, folder));

test("FLW-R7: the remark is written whole, private, under its name; the task's file printed; no dot file left", () => {
  const folder = director("written");
  const result = write(folder);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(folder, "corrections", NAME), "utf8"), REMARK);
  assert.equal(statSync(join(folder, "corrections", NAME)).mode & 0o777, 0o600);
  assert.equal(statSync(join(folder, "corrections")).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(join(folder, "corrections")), [NAME]);
  assert.equal(result.stdout.trim(), TASK);
});

test("FLW-R7: a task never started is refused, nothing written", () => {
  const folder = director("no-task", { task: null });
  const result = write(folder);
  assert.equal(result.status, NO_TASK);
  assert.deepEqual(readdirSync(folder), ["tasks"]);
});

test("FLW-D19: a name already there (a file or a link) is never written over", () => {
  const folder = director("taken");
  assert.equal(write(folder).status, 0);
  const again = write(folder, NAME, "another\n");
  assert.equal(again.status, NAME_TAKEN);
  assert.equal(readFileSync(join(folder, "corrections", NAME), "utf8"), REMARK);
  const linked = "20261215T100204Z-login.md";
  symlinkSync(join(scratch, "elsewhere"), join(folder, "corrections", linked));
  assert.equal(write(folder, linked, "x\n").status, NAME_TAKEN);
  assert.throws(() => readFileSync(join(scratch, "elsewhere")), "the link never followed");
  assert.deepEqual(readdirSync(join(folder, "corrections")).sort(), [NAME, linked].sort(), "no dot file left");
});

test("FLW-D20: the largest remark (64 KiB, any bytes of UTF-8 text) arrives as it was", () => {
  const folder = director("big");
  const text = "é".repeat(32 * 1024);
  assert.equal(write(folder, NAME, text).status, 0);
  assert.equal(readFileSync(join(folder, "corrections", NAME), "utf8"), text);
});
