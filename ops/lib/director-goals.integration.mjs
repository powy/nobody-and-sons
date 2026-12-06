// Integration (VM-R12): provision-vm's default goals.md step, run by bash on a scratch home.
// Prerequisite: bash, base64. Run: node --test ops/lib/director-goals.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultGoals, writeDefaultGoalsScript } from "./director-goals.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-goals-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const run = (script) => spawnSync("bash", ["-c", script], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });

test("VM-R12: written when missing, folder made; run again, the user's text stays", () => {
  const folder = join(scratch, "fresh", "director", "shop");
  const goals = join(folder, "goals.md");
  assert.equal(run(writeDefaultGoalsScript("shop", folder)).status, 0);
  assert.equal(readFileSync(goals, "utf8"), defaultGoals("shop"));
  writeFileSync(goals, "# mine\n");
  run(writeDefaultGoalsScript("shop", folder));
  assert.equal(readFileSync(goals, "utf8"), "# mine\n");
});

test("VM-R12: never written through a link, even one to nothing", () => {
  const folder = join(scratch, "linked", "director", "shop");
  mkdirSync(folder, { recursive: true });
  const target = join(scratch, "linked", "elsewhere.md");
  symlinkSync(target, join(folder, "goals.md"));
  run(writeDefaultGoalsScript("shop", folder));
  assert.equal(existsSync(target), false);
});
