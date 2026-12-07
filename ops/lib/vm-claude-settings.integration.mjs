// Integration (IMG-R15, VM-R11, VM-R15): the settings key's removal, env-guard's check, and the folders' trust, run by bash on scratch homes.
// Prerequisite: /opt/nbs/node (the factory's Node), bash, base64. Run: node --test ops/lib/vm-claude-settings.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GUARD_CHECK_COMMAND, removeBlockReadsCommand, trustCheckCommand, trustFoldersCommand } from "./vm-claude-settings.mjs";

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

// VM-R15: the folders trusted in ~/.claude.json, and the probe's check.
const FOLDERS = ["/home/agent/shop", "/home/agent/director/shop"];
const statePath = (home) => join(home, ".claude.json");
const check = (home) => {
  const result = bash(trustCheckCommand(statePath(home), FOLDERS), home);
  assert.equal(result.status, 0, result.stderr);
  return result;
};

test("VM-R15: no ~/.claude.json: the check says no, the step makes it private (600) with both folders trusted, then the check says yes", () => {
  const home = homeWith("trust-new");
  assert.equal(check(home).stdout.trim(), "no");
  const run = bash(trustFoldersCommand(statePath(home), FOLDERS), home);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(lstatSync(statePath(home)).mode & 0o777, 0o600);
  const state = JSON.parse(readFileSync(statePath(home), "utf8"));
  assert.deepEqual(FOLDERS.map((folder) => state.projects[folder].hasTrustDialogAccepted), [true, true]);
  assert.equal(check(home).stdout.trim(), "yes");
});

test("VM-R15: an existing ~/.claude.json keeps its other keys and its mode; a second run leaves it byte for byte", () => {
  const home = homeWith("trust-existing");
  const before = { userID: "abc", projects: { "/home/agent/shop": { allowedTools: [], hasTrustDialogAccepted: false } } };
  writeFileSync(statePath(home), JSON.stringify(before, null, 2), { mode: 0o640 });
  assert.equal(check(home).stdout.trim(), "no", "one folder trusted is not enough");
  assert.equal(bash(trustFoldersCommand(statePath(home), FOLDERS), home).status, 0);
  const after = JSON.parse(readFileSync(statePath(home), "utf8"));
  assert.equal(after.userID, "abc");
  assert.deepEqual(after.projects["/home/agent/shop"].allowedTools, []);
  assert.equal(lstatSync(statePath(home)).mode & 0o777, 0o640);
  const text = readFileSync(statePath(home), "utf8");
  assert.equal(bash(trustFoldersCommand(statePath(home), FOLDERS), home).status, 0);
  assert.equal(readFileSync(statePath(home), "utf8"), text);
});

test("VM-R15: a ~/.claude.json that isn't JSON: the check says error-json, the step fails and leaves it as it was", () => {
  const home = homeWith("trust-broken");
  writeFileSync(statePath(home), "{ not json");
  assert.equal(check(home).stdout.trim(), "error-json");
  const run = bash(trustFoldersCommand(statePath(home), FOLDERS), home);
  assert.notEqual(run.status, 0);
  assert.equal(readFileSync(statePath(home), "utf8"), "{ not json");
});

test("VM-R15: a ~/.claude.json that is a link: the check says error-link (a note, not a step), and the step never writes through it", () => {
  const home = homeWith("trust-link");
  const target = join(home, "elsewhere.json");
  writeFileSync(target, "{}");
  symlinkSync(target, statePath(home));
  assert.equal(check(home).stdout.trim(), "error-link");
  const run = bash(trustFoldersCommand(statePath(home), FOLDERS), home);
  assert.notEqual(run.status, 0);
  assert.equal(readFileSync(target, "utf8"), "{}");
  assert.ok(lstatSync(statePath(home)).isSymbolicLink(), "the link is left as it was");
});

test("VM-R15: a leftover temporary file that is a link is removed, never written through", () => {
  const home = homeWith("trust-leftover");
  const target = join(home, "elsewhere.json");
  writeFileSync(target, "keep");
  symlinkSync(target, `${statePath(home)}.nbs-tmp`);
  const run = bash(trustFoldersCommand(statePath(home), FOLDERS), home);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(target, "utf8"), "keep");
  assert.equal(check(home).stdout.trim(), "yes");
});

test("VM-R15 (review): a projects value or a folder's entry that isn't an object: the check names which, the step leaves the file", () => {
  for (const [name, state, answer] of [["projects-string", { projects: "x" }, "error-projects"], ["projects-array", { projects: [] }, "error-projects"], ["entry-true", { projects: { "/home/agent/shop": true } }, "error-entry"], ["not-object", [1], "error-json"]]) {
    const home = homeWith(`trust-${name}`);
    const text = JSON.stringify(state);
    writeFileSync(statePath(home), text);
    assert.equal(check(home).stdout.trim(), answer, name);
    assert.notEqual(bash(trustFoldersCommand(statePath(home), FOLDERS), home).status, 0, name);
    assert.equal(readFileSync(statePath(home), "utf8"), text, name);
  }
});

test("IMG-R19: the home trust writes only its folder's trust into a new ~/.claude.json (no identity), 600, and the check says yes", async () => {
  const { trustHomeCommand, trustHomeCheckCommand } = await import("./vm-claude-settings.mjs");
  const home = homeWith("trust-home");
  assert.equal(bash(trustHomeCheckCommand(home), home).stdout.trim(), "no");
  const run = bash(trustHomeCommand(home), home);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(readFileSync(statePath(home), "utf8")), { projects: { [home]: { hasTrustDialogAccepted: true } } });
  assert.equal(lstatSync(statePath(home)).mode & 0o777, 0o600);
  assert.equal(bash(trustHomeCheckCommand(home), home).stdout.trim(), "yes");
  const written = readFileSync(statePath(home), "utf8");
  assert.equal(bash(trustHomeCommand(home), home).status, 0);
  assert.equal(readFileSync(statePath(home), "utf8"), written, "a second run changes nothing");
});

test("IMG-R7: the identity Claude Code writes on install is removed, the rest kept, 600; without one the file is left as it is", async () => {
  const { stripIdentityCommand } = await import("./vm-claude-settings.mjs");
  const home = homeWith("strip-identity");
  const state = { numStartups: 1, userID: "u", machineID: "m", projects: { [home]: { hasTrustDialogAccepted: true } } };
  writeFileSync(statePath(home), JSON.stringify(state), { mode: 0o644 });
  const run = bash(stripIdentityCommand(home), home);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(readFileSync(statePath(home), "utf8")), { numStartups: 1, projects: { [home]: { hasTrustDialogAccepted: true } } });
  assert.equal(lstatSync(statePath(home)).mode & 0o777, 0o600);
  const written = readFileSync(statePath(home), "utf8");
  assert.equal(bash(stripIdentityCommand(home), home).status, 0);
  assert.equal(readFileSync(statePath(home), "utf8"), written, "nothing to remove: unchanged");
});

test("VM-R15: a ~/.claude.json agent can't read: the check says error-read", { skip: process.getuid?.() === 0 && "root reads any file" }, () => {
  const home = homeWith("trust-unreadable");
  writeFileSync(statePath(home), "{}", { mode: 0o000 });
  assert.equal(check(home).stdout.trim(), "error-read");
  assert.notEqual(bash(trustFoldersCommand(statePath(home), FOLDERS), home).status, 0, "the step refuses it too");
  chmodSync(statePath(home), 0o600);
  assert.equal(readFileSync(statePath(home), "utf8"), "{}");
});

test("VM-R15, VM-D20: the warning's fix for a link, run as written, leaves a plain private file the step can use", async () => {
  const { TRUST_FIXES } = await import("./provision-vm-plan.mjs");
  const home = homeWith("trust-link-fixed");
  const target = join(home, "elsewhere.json");
  writeFileSync(target, '{"numStartups":3}', { mode: 0o644 });
  symlinkSync(target, statePath(home));
  const fix = TRUST_FIXES["error-link"].fix.split(": ").slice(1).join(": ");
  assert.equal(bash(fix, home).status, 0, fix);
  assert.ok(lstatSync(statePath(home)).isFile());
  assert.equal(lstatSync(statePath(home)).mode & 0o777, 0o600);
  assert.equal(check(home).stdout.trim(), "no");
  assert.equal(bash(trustFoldersCommand(statePath(home), FOLDERS), home).status, 0);
  assert.equal(check(home).stdout.trim(), "yes");
  assert.equal(readFileSync(target, "utf8"), '{"numStartups":3}', "the link's target is left as it was");
});
