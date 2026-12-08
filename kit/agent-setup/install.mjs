#!/usr/bin/env node
// install.mjs — installs the agent workflow for one coding tool.
// Usage: node install.mjs --tool <claude|codex|antigravity|vibe|generic> [--dry-run] [--home <dir>]
//
// Always installs the shared core into ~/.agent-workflow/ (instructions source, conventions, rules, scripts, agent definitions),
// then the tool's own files: instructions, skills, review agents, hooks, permissions.
// - The instructions and skills live once in ~/.agent-workflow/; each tool's folder links to them (AGC-R1, spec
//   docs/specs/AGC-vm-agent-config.md). Anything in the way of a link is moved to ~/.agent-workflow/backups/<date>/,
//   never deleted. On Windows, folders are junctions and files are copied.
// - Other files owned by this package are replaced; if they differ from what's on disk, the old version is kept as <file>.bak-<date>.
// - Your own config files (settings.json, config.toml, hooks, permissions) are never overwritten: if one exists,
//   the suggested version is written next to it for you to merge.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { agentFiles, backupPath, desiredLinks, linkAction, parseAgent } from "./lib/install-plan.mjs";

const pkg = dirname(fileURLToPath(import.meta.url));
const core = join(pkg, "core");
const adapters = join(pkg, "adapters");

const args = process.argv.slice(2);
const argValue = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const tool = argValue("--tool");
const dryRun = args.includes("--dry-run");
const home = argValue("--home") ?? homedir();
const TOOLS = ["claude", "codex", "antigravity", "vibe", "generic"];
if (!TOOLS.includes(tool)) {
  console.error(`usage: node install.mjs --tool <${TOOLS.join("|")}> [--dry-run] [--home <dir>]`);
  process.exit(1);
}

const codexHome = process.env.CODEX_HOME && !argValue("--home") ? process.env.CODEX_HOME : join(home, ".codex");
const vibeHome = process.env.VIBE_HOME && !argValue("--home") ? process.env.VIBE_HOME : join(home, ".vibe");
const workflowHome = join(home, ".agent-workflow");

const pad = (n) => String(n).padStart(2, "0");
const now = new Date();
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
const report = { written: [], linked: [], backedUp: [], movedAside: [], suggested: [], unchanged: [], notes: [] };
const show = (path) => (path.startsWith(home) ? `~/${relative(home, path).split("\\").join("/")}` : path);

const write = (path, content) => {
  if (dryRun) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

// A file this package owns: replace it, keeping a backup if it changed.
const installOwned = (path, content) => {
  if (existsSync(path)) {
    const current = readFileSync(path, "utf8");
    if (current === content) return report.unchanged.push(show(path));
    if (!dryRun) copyFileSync(path, `${path}.bak-${stamp}`);
    report.backedUp.push(`${show(path)} → ${show(path)}.bak-${stamp}`);
  }
  write(path, content);
  report.written.push(show(path));
};

// A file that belongs to you: create it if missing, otherwise write a suggestion next to it.
const installConfig = (path, content) => {
  if (!existsSync(path)) {
    write(path, content);
    return report.written.push(show(path));
  }
  if (readFileSync(path, "utf8") === content) return report.unchanged.push(show(path));
  const dot = path.lastIndexOf(".");
  const suggestion = dot > path.lastIndexOf("/") && dot > path.lastIndexOf("\\")
    ? `${path.slice(0, dot)}.agent-workflow-suggested${path.slice(dot)}`
    : `${path}.agent-workflow-suggested`;
  write(suggestion, content);
  report.suggested.push(`${show(suggestion)}  (merge into ${show(path)})`);
};

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });

const copyTreeOwned = (from, to) => {
  for (const file of walk(from)) installOwned(join(to, relative(from, file)), readFileSync(file, "utf8"));
};

// --- Links (AGC-R1) ---
const observe = (path) => {
  try {
    const stat = lstatSync(path);
    return { exists: true, isLink: stat.isSymbolicLink(), linkTarget: stat.isSymbolicLink() ? readlinkSync(path) : undefined };
  } catch {
    return { exists: false };
  }
};

const moveAside = (path) => {
  const kept = backupPath(home, path, stamp);
  report.movedAside.push(`${show(path)} → ${show(kept)}`);
  if (dryRun) return;
  mkdirSync(dirname(kept), { recursive: true });
  renameSync(path, kept);
};

const installLink = (desired) => {
  const action = linkAction(desired, observe(desired.path), process.platform);
  if (action.type === "unchanged") return report.unchanged.push(show(action.path));
  if (action.type === "copy") return installOwned(action.path, readFileSync(action.source, "utf8"));
  if (action.type === "moveAsideThenLink") moveAside(action.path);
  report.linked.push(`${show(action.path)} -> ${show(action.target)}`);
  if (dryRun) return;
  mkdirSync(dirname(action.path), { recursive: true });
  symlinkSync(action.target, action.path, action.linkType);
};

// --- Per-tool targets ---
const adapter = (...parts) => readFileSync(join(adapters, ...parts), "utf8");
const targets = {
  claude: {
    configs: [[join(home, ".claude", "settings.json"), adapter("claude", "settings.json")]],
    owned: [],
    steps: [
      "Restart Claude Code. On first use, check that the session log (~/.agent-workflow/logs/<repo>/sessions/) records prompts and replies.",
      "Limits of the settings: see adapters/claude/settings-notes.md.",
    ],
  },
  codex: {
    configs: [
      [join(codexHome, "hooks.json"), adapter("codex", "hooks.json")],
      [join(codexHome, "config.agent-workflow-suggested.toml"), adapter("codex", "config-suggested.toml")],
    ],
    owned: [[join(codexHome, "rules", "agent-workflow.rules"), adapter("codex", "agent-workflow.rules")]],
    steps: [
      "Merge ~/.codex/config.agent-workflow-suggested.toml into ~/.codex/config.toml (approval policy and sandbox).",
      "Start Codex and trust the new hooks when asked: Codex skips hooks until they're reviewed.",
      "Check the rules: codex execpolicy check --pretty --rules ~/.codex/rules/agent-workflow.rules -- git push",
      "Review agents are instruction-only read-only in Codex: they inherit the session's sandbox.",
    ],
  },
  antigravity: {
    configs: [
      [join(home, ".gemini", "config", "hooks.json"), adapter("antigravity", "hooks.json")],
      [join(home, ".gemini", "antigravity-cli", "settings.json"), adapter("antigravity", "cli-permissions.json")],
    ],
    owned: [],
    steps: [
      "App: set the permission lists by hand (Settings > Permissions), using adapters/antigravity/cli-permissions.json as the reference.",
      "Antigravity hooks carry no assistant reply: replies are in the transcript copy next to each session log.",
      "If a review agent hangs, its tool names (view_file, grep_search) may differ in your version: adjust ~/.gemini/config/agents/*.md.",
    ],
  },
  vibe: {
    configs: [
      [join(vibeHome, "hooks.toml"), adapter("vibe", "hooks.toml")],
      [join(vibeHome, "config.agent-workflow-suggested.toml"), adapter("vibe", "config-suggested.toml")],
    ],
    owned: [],
    steps: [
      "Merge ~/.vibe/config.agent-workflow-suggested.toml into ~/.vibe/config.toml (enables the experimental hooks, shell asks).",
      "Enable session logging in Vibe's configuration, so the transcript copied by the hooks exists.",
      "Untested: prepared from Vibe's documentation only.",
    ],
  },
  generic: {
    configs: [],
    owned: [],
    steps: [
      "Point your tool's personal instructions at ~/.agent-workflow/AGENTS.md (copy or import it).",
      "Skills are in ~/.agents/skills (Agent Skills format). No hooks or permissions for a generic tool.",
    ],
  },
};

// --- Install ---
const t = targets[tool];

// Shared core
installOwned(join(workflowHome, "AGENTS.md"), readFileSync(join(core, "AGENTS.md"), "utf8"));
for (const file of ["conventions.md", "workflow-rules.md"]) installOwned(join(workflowHome, file), readFileSync(join(core, file), "utf8"));
installOwned(join(workflowHome, "templates", "project-personal-notes.md"), readFileSync(join(core, "project-personal-notes.md"), "utf8"));
copyTreeOwned(join(core, "bin"), join(workflowHome, "bin"));
copyTreeOwned(join(core, "agents"), join(workflowHome, "agents"));
copyTreeOwned(join(core, "skills"), join(workflowHome, "skills"));
installConfig(join(workflowHome, "config.json"), readFileSync(join(core, "config.json"), "utf8"));
if (!dryRun) for (const dir of ["logs", "projects", "archive"]) mkdirSync(join(workflowHome, dir), { recursive: true });

// Tool: links to the shared instructions and skills, then the agents in the tool's format (AGC-R1, AGC-R2).
const skillNames = readdirSync(join(core, "skills"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
for (const desired of desiredLinks(tool, { home, codexHome, vibeHome }, skillNames)) installLink(desired);
// AGC-R4: said once per install, whatever the agents declare.
if (tool === "antigravity") report.notes.push("Antigravity has no per-subagent effort: its agents get only their model tier (antigravity-model)");
for (const file of readdirSync(join(core, "agents")).filter((f) => f.endsWith(".md"))) {
  const { files, notes } = agentFiles(tool, parseAgent(readFileSync(join(core, "agents", file), "utf8")), { home, codexHome, vibeHome });
  for (const [path, content] of files) installOwned(path, content);
  report.notes.push(...notes);
}
for (const [path, content] of t.owned) installOwned(path, content);
for (const [path, content] of t.configs) installConfig(path, content);

// --- Report ---
const section = (title, items) => items.length && console.log(`\n${title} (${items.length}):\n${items.map((i) => `  ${i}`).join("\n")}`);
console.log(`${dryRun ? "[dry run] " : ""}agent-workflow for ${tool}, home ${home}`);
section(dryRun ? "Would write" : "Written", report.written);
section(dryRun ? "Would link" : "Linked", report.linked);
section(dryRun ? "Would move aside (kept, never deleted)" : "Moved aside (kept, never deleted)", report.movedAside);
section("Previous versions kept", report.backedUp);
section("Your config exists: suggestion written next to it, merge by hand", report.suggested);
section("Already up to date", report.unchanged);
section("Notes", report.notes);
const venvReady = existsSync(join(workflowHome, "venv"));
const common = venvReady ? [] : ["Create the shared Python venv once: python3 -m venv ~/.agent-workflow/venv (Windows: py -m venv %USERPROFILE%\\.agent-workflow\\venv). To use another path, set sharedVenv in ~/.agent-workflow/config.json."];
console.log(`\nNext steps:\n${[...common, ...t.steps].map((s) => `  - ${s}`).join("\n")}`);
