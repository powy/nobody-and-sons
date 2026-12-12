// Unit tests of install.mjs --vm's pure parts (spec docs/specs/AGC-vm-agent-config.md, AGC-R6, slice AGC-S2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VM_PROFILE_MARK, kitTomlPresent, vmClaudeSettings, vmInstructions } from "../lib/install-plan.mjs";
import { FACTORY_NODE, withHookNode } from "../lib/install-plan.mjs";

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

test("AGC-R6: Claude Code's VM settings drop ask, the read restriction, the deny rules and plugins, and keep hooks, allow and model", () => {
  const kit = JSON.parse(read("adapters", "claude", "settings.json"));
  const original = structuredClone(kit);
  const vm = vmClaudeSettings(kit);
  assert.deepEqual(kit, original, "the input is never changed");
  assert.equal(vm.permissions.ask, undefined);
  assert.equal(vm.enabledPlugins, undefined);
  assert.doesNotMatch(JSON.stringify(vm), /blockReadsOutsideWorkingDirectories/);
  assert.deepEqual(vm.hooks, kit.hooks);
  assert.ok(kit.permissions.deny.includes("Read(./.env)"), "the kit's own settings still deny .env");
  assert.equal(vm.permissions.deny, undefined, "a VM holds test secrets only: its agent reads .env and secrets/ freely");
  assert.deepEqual(vm.permissions.allow, kit.permissions.allow);
  assert.equal(vm.model, kit.model);
});

test("AGC-R6: the read restriction is dropped wherever it sits (top level or under permissions)", () => {
  const vm = vmClaudeSettings({ blockReadsOutsideWorkingDirectories: true, permissions: { blockReadsOutsideWorkingDirectories: true, ask: ["Bash(x)"], deny: ["Read(.env)"] } });
  assert.deepEqual(vm, { permissions: {} });
});

// --- Review round 1 (risk and correctness) ---

test("AGC-R6: the shipped VM text keeps the spec approval for the user, and makes When stuck stop the task, not the run", () => {
  const stop = section(vmInstructions(read("core", "AGENTS.md"), read("core", "vm", "unattended.md")), "When to stop");
  assert.match(stop, /spec approval/i);
  assert.match(stop, /never start a slice of an unapproved spec/i);
  assert.match(stop, /overrides any instruction elsewhere[^.]*stop/i, "When stuck's 'Stop' is overridden too");
});

test("AGC-R6: the VM text's commit rule still covers PR descriptions", () => {
  const commits = section(vmInstructions(read("core", "AGENTS.md"), read("core", "vm", "unattended.md")), "Commits and PRs");
  assert.match(commits, /Commits and PR descriptions contain only the change itself/);
});

test("AGC-R6: Windows line endings in either text give the same instructions, with plain line ends", () => {
  const agents = "# T\n\n## When to stop\nAsk.\n\n## Running git\nPlain.\n";
  const unattended = "## When to stop\nNever wait.\n";
  const crlf = (text) => text.replace(/\n/g, "\r\n");
  const expected = vmInstructions(agents, unattended);
  assert.equal(vmInstructions(crlf(agents), crlf(unattended)), expected);
  assert.equal(vmInstructions(`\uFEFF${crlf(agents)}`, unattended), expected);
  assert.doesNotMatch(expected, /\r/);
});

test("AGC-R6: a '## ' line inside a code block is not a heading", () => {
  const agents = "## When to stop\nAsk.\n\n```md\n## Not a heading\n```\nStill this section.\n\n## Running git\nPlain.\n";
  const vm = vmInstructions(agents, "## When to stop\nNever wait.\n");
  assert.deepEqual(sections(vm), ["When to stop", "Running git"]);
  assert.doesNotMatch(vm, /Not a heading|Still this section/);
  const fenced = vmInstructions("## When to stop\nx\n", "## When to stop\nA.\n\n```\n## Kept as text\n```\n");
  assert.match(fenced, /```\n## Kept as text\n```/, "a fenced heading in the unattended text is part of its section");
});

test("AGC-R6: a heading twice in the unattended file is an error, never one silently dropped", () => {
  assert.throws(() => vmInstructions("## When to stop\nx\n", "## When to stop\nA.\n\n## When to stop\nB.\n"), /twice|When to stop/);
});

test("AGC-R6: Codex's config.toml is current when its top level has the kit's settings, whatever Codex added after", () => {
  const kit = "# comment\napproval_policy = \"on-request\"\nsandbox_mode = \"workspace-write\"\n";
  assert.equal(kitTomlPresent(kit, kit), true);
  assert.equal(kitTomlPresent(`${kit}\n[projects."/home/agent/repo"]\ntrust_level = "trusted"\n`, kit), true);
  assert.equal(kitTomlPresent('approval_policy = "on-request"\r\nsandbox_mode = "workspace-write"\r\nmodel = "x"\n', kit), true);
  assert.equal(kitTomlPresent('approval_policy = "never"\nsandbox_mode = "workspace-write"\n', kit), false);
  assert.equal(kitTomlPresent('[profiles.a]\napproval_policy = "on-request"\nsandbox_mode = "workspace-write"\n', kit), false, "inside a table is not the top level");
  assert.equal(kitTomlPresent('approval_policy = "on-request"\nsandbox_mode = "danger-full-access"\nsandbox_mode = "workspace-write"\n', kit), false, "a key set twice is not trusted");
});

// --- Review round 2 (arbiter, risk, correctness) ---

test("AGC-D9: Codex's config.toml stays current only with what Codex itself adds: trusted projects, its model keys", () => {
  const kit = 'approval_policy = "on-request"\nsandbox_mode = "workspace-write"\n';
  assert.equal(kitTomlPresent('approval_policy="on-request"\nsandbox_mode   =   "workspace-write"\n', kit), true, "spacing around = doesn't matter");
  assert.equal(kitTomlPresent(`${kit}model_reasoning_effort = "high"\n[projects.'/srv/x']\ntrust_level = "trusted"\n`, kit), true);
  assert.equal(kitTomlPresent(`${kit}\n[mcp_servers.x]\ncommand = "x"\n`, kit), false, "a dotfiles table is not Codex's");
  assert.equal(kitTomlPresent(`${kit}\n[sandbox_workspace_write]\nnetwork_access = true\n`, kit), false);
  assert.equal(kitTomlPresent(`${kit}notify = ["x"]\n`, kit), false, "another top-level key is not Codex's");
});

test("AGC-D9: the shipped VM text carries the profile mark that later installs look for", () => {
  assert.ok(vmInstructions(read("core", "AGENTS.md"), read("core", "vm", "unattended.md")).includes(VM_PROFILE_MARK));
  assert.ok(!read("core", "AGENTS.md").includes(VM_PROFILE_MARK));
});

test("AGC-D11: in a VM, every hook runs the factory's Node, never the PATH's (a project's mise Node could break env-guard)", () => {
  assert.equal(FACTORY_NODE, "/opt/nbs/node/bin/node");
  for (const [tool, file] of [["claude", "settings.json"], ["codex", "hooks.json"]]) {
    const kit = JSON.parse(read("adapters", tool, file));
    const original = structuredClone(kit);
    const vm = withHookNode(kit, FACTORY_NODE);
    assert.deepEqual(kit, original, "the input is never changed");
    const commands = Object.values(vm.hooks).flat().flatMap((group) => group.hooks.map((hook) => hook.command));
    assert.ok(commands.length > 0, tool);
    for (const command of commands) assert.ok(command.startsWith('"/opt/nbs/node/bin/node" "$HOME/.agent-workflow/bin/'), command);
    const kitCommands = Object.values(kit.hooks).flat().flatMap((group) => group.hooks.map((hook) => hook.command));
    assert.deepEqual(commands.map((command) => command.replace('"/opt/nbs/node/bin/node" ', "node ")), kitCommands, "only the Node changes");
    const windows = (hooks) => Object.values(hooks).flat().flatMap((group) => group.hooks.map((hook) => hook.commandWindows));
    assert.deepEqual(windows(vm.hooks), windows(kit.hooks), "the Windows commands stay");
    assert.deepEqual({ ...vm, hooks: undefined }, { ...kit, hooks: undefined }, "nothing else changes");
  }
});

test("AGC-D11: a Node path the shell would read differently is refused", () => {
  for (const path of ['/opt/a"b/node', "/opt/$HOME/node", "/opt/`x`/node", "/opt/a\\b/node", "node"]) {
    assert.throws(() => withHookNode({ hooks: {} }, path), /Node/, path);
  }
});
