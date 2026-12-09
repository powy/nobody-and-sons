import { test } from "node:test";
import assert from "node:assert/strict";
import { GUARD_CHECK_COMMAND, GUARD_SAMPLE_COMMAND } from "./vm-claude-settings.mjs";

test("IMG-R15, VM-R11: the commands run in the build's and provision-vm's shells: no single quote, the factory's Node by its path", () => {
  assert.doesNotMatch(GUARD_CHECK_COMMAND, /'/);
  assert.match(GUARD_CHECK_COMMAND, /\/opt\/nbs\/node\/bin\/node/);
});

test("IMG-R15, VM-R11: env-guard's check asks about one command that needs approval, unattended; it prints one decision word", () => {
  assert.equal(GUARD_SAMPLE_COMMAND, "npm config set registry https://registry.invalid");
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
