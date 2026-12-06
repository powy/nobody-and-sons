// Integration (IMG-R15, VM-R11): the settings key's removal and env-guard's check, run by bash on scratch homes.
// Prerequisite: /opt/nbs/node (the factory's Node), bash, base64. Run: node --test ops/lib/vm-claude-settings.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GUARD_CHECK_COMMAND, removeBlockReadsCommand } from "./vm-claude-settings.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-claude-settings-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const KIT_GUARD = fileURLToPath(new URL("../../kit/agent-setup/core/bin/env-guard.mjs", import.meta.url));
const bash = (command, home) => spawnSync("bash", ["-c", command], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home } });
const homeWith = (name) => {
  const home = join(scratch, name);
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(join(home, ".agent-workflow", "bin"), { recursive: true });
  return home;
};

test("IMG-R15: the key is removed, the rest kept as it was (2 spaces), the file replaced whole; a second run changes nothing", () => {
  const home = homeWith("settings");
  const file = join(home, ".claude", "settings.json");
  const settings = { permissions: { allow: ["Read"], blockReadsOutsideWorkingDirectories: true }, hooks: { PreToolUse: [] } };
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  const first = bash(removeBlockReadsCommand(file), home);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(readFileSync(file, "utf8"), `${JSON.stringify({ permissions: { allow: ["Read"] }, hooks: { PreToolUse: [] } }, null, 2)}\n`);
  const again = bash(removeBlockReadsCommand(file), home);
  assert.equal(again.status, 0, again.stderr);
  assert.doesNotMatch(readFileSync(file, "utf8"), /blockReads/);
});

test("IMG-R15: a temporary file left by an interrupted run is never written through; the key's name left as a value fails", () => {
  const home = homeWith("leftover");
  const file = join(home, ".claude", "settings.json");
  writeFileSync(file, `${JSON.stringify({ permissions: { blockReadsOutsideWorkingDirectories: true } }, null, 2)}\n`);
  const elsewhere = join(home, "elsewhere.json");
  symlinkSync(elsewhere, `${file}.nbs-tmp`);
  assert.equal(bash(removeBlockReadsCommand(file), home).status, 0);
  assert.equal(existsSync(elsewhere), false);
  assert.equal(lstatSync(file).isSymbolicLink(), false);
  assert.doesNotMatch(readFileSync(file, "utf8"), /blockReads/);
  writeFileSync(file, `${JSON.stringify({ note: "blockReadsOutsideWorkingDirectories" })}\n`);
  assert.notEqual(bash(removeBlockReadsCommand(file), home).status, 0);
});

test("IMG-R15: no settings file: nothing made, no error; a file that isn't JSON: an error, left as it is", () => {
  const home = homeWith("none");
  const file = join(home, ".claude", "settings.json");
  assert.equal(bash(removeBlockReadsCommand(file), home).status, 0);
  assert.equal(existsSync(file), false);
  writeFileSync(file, "{ not json");
  assert.notEqual(bash(removeBlockReadsCommand(file), home).status, 0);
  assert.equal(readFileSync(file, "utf8"), "{ not json");
});

test("VM-R11: env-guard's check prints deny for the kit's env-guard, ask for one that asks, error for a broken one, missing without one", () => {
  const patched = homeWith("patched");
  copyFileSync(KIT_GUARD, join(patched, ".agent-workflow", "bin", "env-guard.mjs"));
  // Whatever the answer, the check itself succeeds: it never fails the build (IMG-R15).
  const answer = (home) => {
    const result = bash(GUARD_CHECK_COMMAND, home);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  assert.equal(answer(patched), "deny");
  const asks = homeWith("asks");
  writeFileSync(join(asks, ".agent-workflow", "bin", "env-guard.mjs"), 'console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: "x" } }));\n');
  assert.equal(answer(asks), "ask");
  const broken = homeWith("broken");
  writeFileSync(join(broken, ".agent-workflow", "bin", "env-guard.mjs"), "throw new Error('no');\n");
  assert.equal(answer(broken), "error");
  assert.equal(answer(homeWith("missing")), "missing");
});
