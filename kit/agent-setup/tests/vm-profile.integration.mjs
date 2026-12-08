// Integration test of install.mjs --vm in a scratch HOME (spec docs/specs/AGC-vm-agent-config.md, AGC-R6, slice AGC-S2).
// Prerequisite: Linux or macOS (it makes symbolic links); Node only; writes only under a temporary folder, removed afterwards.
// Run: node --test kit/agent-setup/tests/vm-profile.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = mkdtempSync(join(tmpdir(), "nbs-kit-vm-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const freshHome = (name) => {
  const home = join(scratch, name);
  mkdirSync(home, { recursive: true });
  return home;
};
const install = (home, ...extra) => {
  const env = { ...process.env, HOME: home };
  delete env.CODEX_HOME;
  delete env.VIBE_HOME;
  return spawnSync(process.execPath, [join(KIT, "install.mjs"), "--home", home, ...extra], { encoding: "utf8", env });
};
const ran = (result) => assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
const snapshot = (root) => {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) return [[path, `-> ${readlinkSync(path)}`]];
      if (entry.isDirectory()) return [[path, "dir"], ...walk(path)];
      return [[path, readFileSync(path, "utf8")]];
    });
  return Object.fromEntries(walk(root));
};
// A settings file as the dotfiles left it in an existing VM: an ask list and the read restriction.
const DOTFILES_SETTINGS = `${JSON.stringify({ permissions: { ask: ["Bash(git push:*)"], blockReadsOutsideWorkingDirectories: true }, model: "sonnet" }, null, 2)}\n`;

test("AGC-R6: with --vm, an existing settings.json is replaced by the VM settings, the old one kept as .bak", () => {
  const home = freshHome("claude-vm");
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, ".claude", "settings.json"), DOTFILES_SETTINGS);
  ran(install(home, "--tool", "claude", "--vm"));
  const settings = JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8"));
  assert.equal(settings.permissions.ask, undefined);
  assert.doesNotMatch(JSON.stringify(settings), /blockReadsOutsideWorkingDirectories/);
  assert.match(JSON.stringify(settings.hooks?.PreToolUse ?? []), /env-guard\.mjs/, "env-guard stays the hook");
  const kept = readdirSync(join(home, ".claude")).filter((name) => name.startsWith("settings.json.bak-"));
  assert.equal(kept.length, 1);
  assert.equal(readFileSync(join(home, ".claude", kept[0]), "utf8"), DOTFILES_SETTINGS);
  assert.equal(existsSync(join(home, ".claude", "settings.agent-workflow-suggested.json")), false);
});

test("AGC-R6: with --vm, the shared instructions (read through CLAUDE.md) are the unattended ones; the director's folder stays", () => {
  const home = freshHome("instructions-vm");
  mkdirSync(join(home, ".claude", "skills", "director"), { recursive: true });
  writeFileSync(join(home, ".claude", "skills", "director", "SKILL.md"), "director skill\n");
  ran(install(home, "--tool", "claude", "--vm"));
  assert.equal(readFileSync(join(home, ".claude", "skills", "director", "SKILL.md"), "utf8"), "director skill\n");
  const text = readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8");
  assert.doesNotMatch(text, /Stop and ask only/);
  assert.match(text, /never wait/i);
  assert.equal(text, readFileSync(join(home, ".agent-workflow", "AGENTS.md"), "utf8"));
});

test("AGC-R6: with --vm, Codex's config.toml and hooks.json are the kit's, the old ones kept as .bak", () => {
  const home = freshHome("codex-vm");
  mkdirSync(join(home, ".codex"), { recursive: true });
  writeFileSync(join(home, ".codex", "config.toml"), 'approval_policy = "never"\n');
  writeFileSync(join(home, ".codex", "hooks.json"), "{}\n");
  ran(install(home, "--tool", "codex", "--vm"));
  assert.equal(readFileSync(join(home, ".codex", "config.toml"), "utf8"), readFileSync(join(KIT, "adapters", "codex", "config-suggested.toml"), "utf8"));
  assert.equal(readFileSync(join(home, ".codex", "hooks.json"), "utf8"), readFileSync(join(KIT, "adapters", "codex", "hooks.json"), "utf8"));
  const kept = readdirSync(join(home, ".codex")).filter((name) => name.includes(".bak-")).sort();
  assert.equal(kept.length, 2, kept.join(", "));
  assert.equal(readFileSync(join(home, ".codex", "rules", "agent-workflow.rules"), "utf8"), readFileSync(join(KIT, "adapters", "codex", "agent-workflow.rules"), "utf8"), "the kit's rules");
  assert.equal(existsSync(join(home, ".codex", "config.agent-workflow-suggested.toml")), false);
});

test("AGC-R6: with --vm, a second run changes nothing and a dry run has nothing to do", () => {
  const home = freshHome("again-vm");
  ran(install(home, "--tool", "claude", "--vm"));
  ran(install(home, "--tool", "codex", "--vm"));
  const before = snapshot(home);
  ran(install(home, "--tool", "claude", "--vm"));
  ran(install(home, "--tool", "codex", "--vm"));
  assert.deepEqual(snapshot(home), before);
  assert.match(install(home, "--tool", "claude", "--vm", "--dry-run").stdout, /^Nothing to do\.$/m);
});

test("AGC-R6: --vm is only for Claude Code and Codex; anything else stops with nothing written", () => {
  const home = freshHome("other-vm");
  for (const tool of ["antigravity", "vibe", "generic"]) {
    const result = install(home, "--tool", tool, "--vm");
    assert.notEqual(result.status, 0, tool);
    assert.match(result.stderr, /--vm.*claude.*codex/i);
  }
  assert.deepEqual(readdirSync(home), []);
});

test("AGC-R6: without --vm, an existing settings.json stays the user's (a suggestion next to it), as before", () => {
  const home = freshHome("claude-plain");
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, ".claude", "settings.json"), DOTFILES_SETTINGS);
  ran(install(home, "--tool", "claude"));
  assert.equal(readFileSync(join(home, ".claude", "settings.json"), "utf8"), DOTFILES_SETTINGS);
  assert.ok(existsSync(join(home, ".claude", "settings.agent-workflow-suggested.json")));
  assert.match(readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8"), /Stop and ask only/);
});
