// Unit tests of install.mjs --vm's pure parts (spec docs/specs/AGC-vm-agent-config.md, AGC-R6, slice AGC-S2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { vmClaudeSettings, vmInstructions } from "../lib/install-plan.mjs";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts) => readFileSync(join(KIT, ...parts), "utf8");
const sections = (text) => [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
const section = (text, heading) => {
  const start = text.indexOf(`\n## ${heading}\n`);
  if (start < 0) return null;
  const next = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, next < 0 ? undefined : next + 1);
};

test("AGC-R6: the VM instructions replace exactly the sections the unattended file names, and keep the others", () => {
  const agents = "# Title\n\nIntro.\n\n## When to stop\nStop and ask.\n\n## Running git\nPlain git.\n\n## Commits and PRs\nAsk before pushing.\n";
  const unattended = "## When to stop\nNever wait.\n\n## Commits and PRs\nNever push.\n";
  const vm = vmInstructions(agents, unattended);
  assert.deepEqual(sections(vm), ["When to stop", "Running git", "Commits and PRs"]);
  assert.match(vm, /^# Title\n\nIntro\.\n/);
  assert.equal(section(vm, "When to stop"), "## When to stop\nNever wait.\n\n");
  assert.equal(section(vm, "Running git"), "## Running git\nPlain git.\n\n");
  assert.match(section(vm, "Commits and PRs"), /^## Commits and PRs\nNever push\.\n$/);
  assert.doesNotMatch(vm, /Stop and ask|Ask before pushing/);
});

test("AGC-R6: a section of the unattended file missing from the instructions is an error, never silently dropped", () => {
  assert.throws(() => vmInstructions("## Running git\nx\n", "## When to stop\nNever wait.\n"), /When to stop/);
});

test("AGC-R6: text before the unattended file's first section would be lost: it is an error", () => {
  assert.throws(() => vmInstructions("## When to stop\nx\n", "Preamble.\n\n## When to stop\nNever wait.\n"), /before its first section/);
});

test("AGC-R6: the shipped VM instructions are unattended: never wait for the user, park instead, never push", () => {
  const vm = vmInstructions(read("core", "AGENTS.md"), read("core", "vm", "unattended.md"));
  assert.deepEqual(sections(vm), sections(read("core", "AGENTS.md")), "same sections, same order");
  const stop = section(vm, "When to stop");
  assert.doesNotMatch(stop, /Stop and ask/);
  assert.match(stop, /never wait/i);
  assert.match(stop, /park|blocked/i);
  assert.match(stop, /arbiter/i);
  // It overrides, for the whole text, the other sections' "ask me" and "tell me before" (Decision log, Personal
  // project notes, Python and Node environments): one rule an unattended agent can't read two ways.
  assert.match(stop, /overrides any instruction elsewhere[^.]*ask/i);
  const commits = section(vm, "Commits and PRs");
  assert.match(commits, /never push/i);
  assert.match(commits, /never on `?main`?/i);
  assert.match(commits, /commit on a branch/i);
  assert.doesNotMatch(commits, /Ask before the first push/);
  assert.equal(section(vm, "Running git"), section(read("core", "AGENTS.md"), "Running git"), "other sections unchanged");
});

test("AGC-R6: Claude Code's VM settings drop ask, the read restriction and plugins, and keep hooks, deny, allow and model", () => {
  const kit = JSON.parse(read("adapters", "claude", "settings.json"));
  const original = structuredClone(kit);
  const vm = vmClaudeSettings(kit);
  assert.deepEqual(kit, original, "the input is never changed");
  assert.equal(vm.permissions.ask, undefined);
  assert.equal(vm.enabledPlugins, undefined);
  assert.doesNotMatch(JSON.stringify(vm), /blockReadsOutsideWorkingDirectories/);
  assert.deepEqual(vm.hooks, kit.hooks);
  assert.deepEqual(vm.permissions.deny, kit.permissions.deny);
  assert.deepEqual(vm.permissions.allow, kit.permissions.allow);
  assert.equal(vm.model, kit.model);
});

test("AGC-R6: the read restriction is dropped wherever it sits (top level or under permissions)", () => {
  const vm = vmClaudeSettings({ blockReadsOutsideWorkingDirectories: true, permissions: { blockReadsOutsideWorkingDirectories: true, ask: ["Bash(x)"], deny: ["Read(.env)"] } });
  assert.deepEqual(vm, { permissions: { deny: ["Read(.env)"] } });
});
