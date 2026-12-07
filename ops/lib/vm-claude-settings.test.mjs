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

// VM-R15: the folders trusted in Claude Code's per-user state (~/.claude.json).
test("VM-R15: withTrustedFolders marks each folder trusted and keeps everything else; the input is not changed", async () => {
  const { withTrustedFolders, trustsFolders } = await import("./vm-claude-settings.mjs");
  const state = { numStartups: 3, projects: { "/home/agent/shop": { allowedTools: ["Read"], hasTrustDialogAccepted: false }, "/home/agent/other": { x: 1 } } };
  const copy = structuredClone(state);
  const trusted = withTrustedFolders(state, ["/home/agent/shop", "/home/agent/director/shop"]);
  assert.deepEqual(state, copy, "input unchanged");
  assert.deepEqual(trusted, {
    numStartups: 3,
    projects: {
      "/home/agent/shop": { allowedTools: ["Read"], hasTrustDialogAccepted: true },
      "/home/agent/other": { x: 1 },
      "/home/agent/director/shop": { hasTrustDialogAccepted: true },
    },
  });
  assert.equal(trustsFolders(trusted, ["/home/agent/shop", "/home/agent/director/shop"]), true);
  assert.equal(trustsFolders(state, ["/home/agent/shop"]), false);
  assert.equal(trustsFolders({}, ["/home/agent/shop"]), false);
  assert.deepEqual(withTrustedFolders({}, ["/a"]), { projects: { "/a": { hasTrustDialogAccepted: true } } });
  assert.deepEqual(withTrustedFolders({ projects: null }, ["/a"]), { projects: { "/a": { hasTrustDialogAccepted: true } } });
  assert.equal(trustsFolders({ projects: null }, ["/a"]), false);
});

test("IMG-R19: the image's home trust runs inside the build's single-quoted bash -c: no quote in it, its answer the check's", async () => {
  const { trustHomeCommand, trustHomeCheckCommand } = await import("./vm-claude-settings.mjs");
  for (const command of [trustHomeCommand("/home/agent"), trustHomeCheckCommand("/home/agent")]) {
    assert.ok(!command.includes("'"), command);
    assert.ok(command.includes("/home/agent/.claude.json /home/agent"), command);
  }
  for (const odd of ["/home/a gent", "/home/agent'", "relative", "/home/$(x)"]) {
    assert.throws(() => trustHomeCommand(odd), /home/, odd);
    assert.throws(() => trustHomeCheckCommand(odd), /home/, odd);
  }
});
