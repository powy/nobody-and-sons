// Integration test of install.mjs --vm in a scratch HOME (spec docs/specs/AGC-vm-agent-config.md, AGC-R6, slice AGC-S2).
// Prerequisite: Linux or macOS (it makes symbolic links); Node only; writes only under a temporary folder, removed afterwards.
// Run: node --test kit/agent-setup/tests/vm-profile.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { FACTORY_NODE, withHookNode } from "../lib/install-plan.mjs";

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

test("AGC-R6, AGC-D12: with --vm, the installed settings have no deny rules; without --vm, the suggested ones keep the kit's", () => {
  const vmHome = freshHome("claude-vm-deny");
  ran(install(vmHome, "--tool", "claude", "--vm"));
  const vm = JSON.parse(readFileSync(join(vmHome, ".claude", "settings.json"), "utf8"));
  assert.equal(vm.permissions.deny, undefined);
  const userHome = freshHome("claude-user-deny");
  ran(install(userHome, "--tool", "claude"));
  const user = JSON.parse(readFileSync(join(userHome, ".claude", "settings.json"), "utf8"));
  assert.deepEqual(user.permissions.deny, ["Read(./.env)", "Read(./.env.*)", "Read(./secrets/**)"]);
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
  // AGC-D11: the kit's hooks, run by the factory's Node.
  const kitHooks = JSON.parse(readFileSync(join(KIT, "adapters", "codex", "hooks.json"), "utf8"));
  assert.equal(readFileSync(join(home, ".codex", "hooks.json"), "utf8"), `${JSON.stringify(withHookNode(kitHooks, FACTORY_NODE), null, 2)}\n`);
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

// --- Review round 1 (risk and correctness) ---

test("AGC-R1, AGC-R6: with --vm, a settings.json that is a link (stow, chezmoi) is moved aside, never written through", () => {
  const home = freshHome("linked-settings-vm");
  mkdirSync(join(home, "dotfiles"), { recursive: true });
  writeFileSync(join(home, "dotfiles", "settings.json"), DOTFILES_SETTINGS);
  mkdirSync(join(home, ".claude"), { recursive: true });
  symlinkSync(join(home, "dotfiles", "settings.json"), join(home, ".claude", "settings.json"));
  ran(install(home, "--tool", "claude", "--vm"));
  assert.equal(readFileSync(join(home, "dotfiles", "settings.json"), "utf8"), DOTFILES_SETTINGS, "the dotfiles' own file is untouched");
  assert.equal(lstatSync(join(home, ".claude", "settings.json")).isSymbolicLink(), false);
  assert.match(readFileSync(join(home, ".claude", "settings.json"), "utf8"), /env-guard\.mjs/);
  const backups = readdirSync(join(home, ".agent-workflow", "backups"));
  assert.equal(backups.length, 1);
  assert.match(readFileSync(join(home, ".agent-workflow", "backups", backups[0], "moved.txt"), "utf8"), /settings\.json/);
});

test("AGC-R6, AGC-R8: what Codex adds to its config.toml after a --vm install (a trusted project) survives the next one", () => {
  const home = freshHome("codex-trust-vm");
  ran(install(home, "--tool", "codex", "--vm"));
  const trusted = '\n[projects."/home/agent/repo"]\ntrust_level = "trusted"\n';
  appendFileSync(join(home, ".codex", "config.toml"), trusted);
  const before = snapshot(home);
  ran(install(home, "--tool", "codex", "--vm"));
  assert.deepEqual(snapshot(home), before);
  assert.match(install(home, "--tool", "codex", "--vm", "--dry-run").stdout, /^Nothing to do\.$/m);
});

test("AGC-R6: in a home with the VM profile, an install without --vm stops with nothing changed", () => {
  const home = freshHome("profile-kept-vm");
  ran(install(home, "--tool", "claude", "--vm"));
  const before = snapshot(home);
  for (const tool of ["claude", "codex", "vibe"]) {
    const result = install(home, "--tool", tool);
    assert.notEqual(result.status, 0, tool);
    assert.match(result.stderr, /--vm/);
    assert.match(result.stderr, /to leave (it|the profile)/i, "says how to leave the profile");
  }
  assert.deepEqual(snapshot(home), before);
});

test("AGC-R6: with --vm, Codex's next steps don't send the user to a suggestion file", () => {
  const result = install(freshHome("codex-steps-vm"), "--tool", "codex", "--vm");
  ran(result);
  assert.doesNotMatch(result.stdout, /agent-workflow-suggested/);
});

// --- Review round 2 (arbiter, risk, correctness) ---

test("AGC-D9: the VM profile is recognised by its mark, also in instructions from an older kit", () => {
  const home = freshHome("older-profile-vm");
  ran(install(home, "--tool", "claude", "--vm"));
  appendFileSync(join(home, ".agent-workflow", "AGENTS.md"), "\n## A section an older kit had\nText.\n");
  const before = snapshot(home);
  assert.notEqual(install(home, "--tool", "claude").status, 0);
  assert.deepEqual(snapshot(home), before);
});

test("AGC-R6: a replaced settings file keeps its permissions (a private config.toml stays private)", () => {
  const home = freshHome("mode-vm");
  mkdirSync(join(home, ".codex"), { recursive: true });
  writeFileSync(join(home, ".codex", "config.toml"), 'approval_policy = "never"\n');
  chmodSync(join(home, ".codex", "config.toml"), 0o600);
  ran(install(home, "--tool", "codex", "--vm"));
  assert.equal(lstatSync(join(home, ".codex", "config.toml")).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(join(home, ".codex")).filter((name) => name.includes(".tmp-")), [], "no temporary file left");
});

test("AGC-D11: with --vm, Claude Code's hooks run the factory's Node; without --vm, they stay the kit's", () => {
  const vm = freshHome("hook-node-vm");
  ran(install(vm, "--tool", "claude", "--vm"));
  const commands = (home) => Object.values(JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8")).hooks).flat().flatMap((group) => group.hooks.map((hook) => hook.command));
  for (const command of commands(vm)) assert.ok(command.startsWith(`"${FACTORY_NODE}" `), command);
  const plain = freshHome("hook-node-plain");
  ran(install(plain, "--tool", "claude"));
  for (const command of commands(plain)) assert.ok(command.startsWith("node "), command);
});

test("AGC-R8: a config.json of the user's own (dotfiles copied by hand) stays theirs, and once suggested, a dry run plans nothing", () => {
  const home = freshHome("own-config-vm");
  mkdirSync(join(home, ".agent-workflow"), { recursive: true });
  const own = `${JSON.stringify({ sharedVenv: "~/my-venv" }, null, 2)}\n`;
  writeFileSync(join(home, ".agent-workflow", "config.json"), own);
  for (const tool of ["claude", "codex"]) ran(install(home, "--tool", tool, "--vm"));
  assert.equal(readFileSync(join(home, ".agent-workflow", "config.json"), "utf8"), own, "the user's, never replaced");
  assert.ok(existsSync(join(home, ".agent-workflow", "config.agent-workflow-suggested.json")), "the kit's next to it");
  for (const tool of ["claude", "codex"]) assert.match(install(home, "--tool", tool, "--vm", "--dry-run").stdout, /^Nothing to do\.$/m, tool);
  // A suggestion that is not the kit's any more (an older kit, or edited) is written again.
  writeFileSync(join(home, ".agent-workflow", "config.agent-workflow-suggested.json"), "{}\n");
  assert.doesNotMatch(install(home, "--tool", "claude", "--vm", "--dry-run").stdout, /^Nothing to do\.$/m);
});

test("CUT-R7: with --vm, the general review's script is installed beside the kit's other scripts", () => {
  const home = freshHome("general-review-vm");
  ran(install(home, "--tool", "claude", "--vm"));
  const installed = join(home, ".agent-workflow", "bin", "general-review.sh");
  assert.equal(readFileSync(installed, "utf8"), readFileSync(join(KIT, "core", "bin", "general-review.sh"), "utf8"));
});
