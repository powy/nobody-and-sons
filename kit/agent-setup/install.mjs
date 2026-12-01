#!/usr/bin/env node
// install.mjs — installs the agent workflow for one coding tool.
// Usage: node install.mjs --tool <claude|codex|antigravity|vibe|generic> [--dry-run] [--home <dir>]
//
// Always installs the shared core into ~/.agent-workflow/ (instructions source, conventions, rules, scripts, agent definitions),
// then the tool's own files: instructions, skills, review agents, hooks, permissions.
// - Files owned by this package are replaced; if they differ from what's on disk, the old version is kept as <file>.bak-<date>.
// - Your own config files (settings.json, config.toml, hooks, permissions) are never overwritten: if one exists,
//   the suggested version is written next to it for you to merge.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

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
const report = { written: [], backedUp: [], suggested: [], unchanged: [] };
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

// --- Review agents: one neutral source, converted to each tool's format ---
const parseAgent = (file) => {
  const text = readFileSync(file, "utf8");
  const match = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const meta = Object.fromEntries(match[1].split("\n").map((line) => {
    const i = line.indexOf(":");
    return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
  }));
  return { name: meta.name, description: meta.description, models: meta, body: match[2].trim() };
};
const tomlString = (s) => JSON.stringify(s); // JSON string escaping is valid TOML basic-string escaping
const READ_ONLY_NOTE = "You are read-only: never edit files, never run commands that change anything.";

const agentWriters = {
  claude: (a) => [[join(home, ".claude", "agents", `${a.name}.md`),
    `---\nname: ${a.name}\ndescription: ${a.description}\ntools: Read, Grep, Glob\n${a.models["claude-model"] ? `model: ${a.models["claude-model"]}\n` : ""}---\n${a.body}\n`]],
  codex: (a) => [[join(codexHome, "agents", `${a.name}.toml`),
    `name = ${tomlString(a.name)}\ndescription = ${tomlString(a.description)}\n${a.models["codex-model"] ? `model = ${tomlString(a.models["codex-model"])}\n` : ""}developer_instructions = ${tomlString(`${READ_ONLY_NOTE}\n\n${a.body}`)}\n`]],
  antigravity: (a) => [[join(home, ".gemini", "config", "agents", `${a.name}.md`),
    `---\nname: ${a.name}\ndescription: ${a.description}\ntools:\n  - view_file\n  - grep_search\nmodel: ${a.models["antigravity-model"] ?? "inherit"}\nsubagent: true\n---\n${a.body}\n`]],
  vibe: (a) => [
    [join(vibeHome, "agents", `${a.name}.toml`),
      `# ${a.description}\nagent_type = "subagent"\n${a.models["vibe-model"] ? `active_model = ${tomlString(a.models["vibe-model"])}\n` : ""}system_prompt_id = ${tomlString(a.name)}\ndisabled_tools = ["edit", "search_replace", "write_file", "bash"]\n`],
    [join(vibeHome, "prompts", `${a.name}.md`), `${READ_ONLY_NOTE}\n\n${a.body}\n`],
  ],
  generic: () => [],
};

// --- Per-tool targets ---
const adapter = (...parts) => readFileSync(join(adapters, ...parts), "utf8");
const targets = {
  claude: {
    instructions: join(home, ".claude", "CLAUDE.md"),
    skills: join(home, ".claude", "skills"),
    configs: [[join(home, ".claude", "settings.json"), adapter("claude", "settings.json")]],
    owned: [],
    steps: [
      "Restart Claude Code. On first use, check that the session log (~/.agent-workflow/logs/<repo>/sessions/) records prompts and replies.",
      "Limits of the settings: see adapters/claude/settings-notes.md.",
    ],
  },
  codex: {
    instructions: join(codexHome, "AGENTS.md"),
    skills: join(home, ".agents", "skills"),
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
    instructions: join(home, ".gemini", "AGENTS.md"),
    skills: join(home, ".gemini", "config", "skills"),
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
    instructions: join(vibeHome, "AGENTS.md"),
    skills: join(home, ".agents", "skills"),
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
    instructions: null,
    skills: join(home, ".agents", "skills"),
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
installConfig(join(workflowHome, "config.json"), readFileSync(join(core, "config.json"), "utf8"));
if (!dryRun) for (const dir of ["logs", "projects", "archive"]) mkdirSync(join(workflowHome, dir), { recursive: true });

// Tool
if (t.instructions) installOwned(t.instructions, readFileSync(join(core, "AGENTS.md"), "utf8"));
copyTreeOwned(join(core, "skills"), t.skills);
for (const file of readdirSync(join(core, "agents")).filter((f) => f.endsWith(".md"))) {
  for (const [path, content] of agentWriters[tool](parseAgent(join(core, "agents", file)))) installOwned(path, content);
}
for (const [path, content] of t.owned) installOwned(path, content);
for (const [path, content] of t.configs) installConfig(path, content);

// --- Report ---
const section = (title, items) => items.length && console.log(`\n${title} (${items.length}):\n${items.map((i) => `  ${i}`).join("\n")}`);
console.log(`${dryRun ? "[dry run] " : ""}agent-workflow for ${tool}, home ${home}`);
section(dryRun ? "Would write" : "Written", report.written);
section("Previous versions kept", report.backedUp);
section("Your config exists: suggestion written next to it, merge by hand", report.suggested);
section("Already up to date", report.unchanged);
const venvReady = existsSync(join(workflowHome, "venv"));
const common = venvReady ? [] : ["Create the shared Python venv once: python3 -m venv ~/.agent-workflow/venv (Windows: py -m venv %USERPROFILE%\\.agent-workflow\\venv). To use another path, set sharedVenv in ~/.agent-workflow/config.json."];
console.log(`\nNext steps:\n${[...common, ...t.steps].map((s) => `  - ${s}`).join("\n")}`);
