import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BLOCK_READS_KEY,
  GUARD_CHECK_COMMAND,
  GUARD_DECISIONS,
  GUARD_SAMPLE_COMMAND,
  removeBlockReadsCommand,
  withoutBlockReads,
} from "./vm-claude-settings.mjs";

test("IMG-R15: the key the dotfiles set and a VM must not have", () => {
  assert.equal(BLOCK_READS_KEY, "blockReadsOutsideWorkingDirectories");
});

test("IMG-R15: withoutBlockReads drops the key (in permissions or at the top), keeps the rest, never changes its input", () => {
  const settings = { model: "x", permissions: { deny: ["Bash(gh *)"], blockReadsOutsideWorkingDirectories: true }, blockReadsOutsideWorkingDirectories: false, hooks: {} };
  const copy = structuredClone(settings);
  assert.deepEqual(withoutBlockReads(settings), { model: "x", permissions: { deny: ["Bash(gh *)"] }, hooks: {} });
  assert.deepEqual(settings, copy);
  assert.deepEqual(withoutBlockReads({ permissions: { allow: [] } }), { permissions: { allow: [] } });
  assert.deepEqual(withoutBlockReads({}), {});
  // Deeper too: the checks look at the whole file (review round 1).
  assert.deepEqual(withoutBlockReads({ a: { b: [{ blockReadsOutsideWorkingDirectories: true, c: 1 }] } }), { a: { b: [{ c: 1 }] } });
});

test("IMG-R15, VM-R11: the commands run in the build's and provision-vm's shells: no single quote, the factory's Node by its path", () => {
  for (const command of [removeBlockReadsCommand("/home/agent/.claude/settings.json"), GUARD_CHECK_COMMAND]) {
    assert.doesNotMatch(command, /'/);
    assert.match(command, /\/opt\/nbs\/node\/bin\/node/);
  }
  assert.match(removeBlockReadsCommand("/home/agent/.claude/settings.json"), /\/home\/agent\/\.claude\/settings\.json$/);
});

test("IMG-R15, VM-R11: env-guard's check asks about one command that needs approval, unattended; it prints one decision word", () => {
  assert.equal(GUARD_SAMPLE_COMMAND, "npm config set registry https://registry.invalid");
  assert.deepEqual(GUARD_DECISIONS, ["deny", "ask", "allow", "missing", "error"]);
});
