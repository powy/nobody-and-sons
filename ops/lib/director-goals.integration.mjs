// Integration (VM-R12): provision-vm's default goals.md step, run by bash on a scratch home.
// Prerequisite: bash, base64. Run: node --test ops/lib/director-goals.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultGoals, writeDefaultGoalsScript } from "./director-goals.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-goals-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
// As provision-vm runs it: a login shell (bash -lic) of a scratch home.
const run = (script) => spawnSync("bash", ["-lic", script], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: scratch } });

test("VM-R12: written when missing, folder made; run again, the user's text stays", () => {
  const folder = join(scratch, "fresh", "director", "shop");
  const goals = join(folder, "goals.md");
  assert.equal(run(writeDefaultGoalsScript("shop", folder)).status, 0);
  assert.equal(readFileSync(goals, "utf8"), defaultGoals("shop"));
  assert.equal(statSync(goals).mode & 0o777, 0o600);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  writeFileSync(goals, "# mine\n");
  const again = run(writeDefaultGoalsScript("shop", folder));
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /exists/);
  assert.equal(readFileSync(goals, "utf8"), "# mine\n");
  assert.deepEqual(readdirSync(folder), ["goals.md"], "no temporary file left");
});

test("VM-R12: never written through a link, even one to nothing", () => {
  const folder = join(scratch, "linked", "director", "shop");
  mkdirSync(folder, { recursive: true });
  const target = join(scratch, "linked", "elsewhere.md");
  symlinkSync(target, join(folder, "goals.md"));
  assert.notEqual(run(writeDefaultGoalsScript("shop", folder)).status, 0);
  assert.equal(existsSync(target), false);
  assert.ok(lstatSync(join(folder, "goals.md")).isSymbolicLink(), "the link left as it was");
  // A folder by that name: never written inside it.
  const other = join(scratch, "folder", "director", "shop");
  mkdirSync(join(other, "goals.md"), { recursive: true });
  assert.notEqual(run(writeDefaultGoalsScript("shop", other)).status, 0);
  assert.deepEqual(readdirSync(join(other, "goals.md")), []);
});
