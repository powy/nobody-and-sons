// install.mjs's pure parts: the agents' files per tool, and the links from each tool's folder into ~/.agent-workflow/
// (spec docs/specs/AGC-vm-agent-config.md, AGC-R1 to R4). No file system access here: install.mjs observes and applies.
import { isAbsolute, join, relative } from "node:path";

/** A neutral agent source: `---` frontmatter (name, description, <tool>-model, <tool>-effort…), then its body. */
export const parseAgent = (text) => {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) throw new Error("an agent file starts with a --- frontmatter block");
  const meta = Object.fromEntries(
    match[1]
      .split(/\r?\n/)
      .filter((line) => line.includes(":"))
      .map((line) => [line.slice(0, line.indexOf(":")).trim(), line.slice(line.indexOf(":") + 1).trim()]),
  );
  return { name: meta.name, description: meta.description, meta, body: match[2].trim() };
};

const tomlString = (s) => JSON.stringify(s); // JSON string escaping is valid TOML basic-string escaping
const READ_ONLY_NOTE = "You are read-only: never edit files, never run commands that change anything.";
const line = (key, value, format = (v) => v) => (value ? `${key}${format(value)}\n` : "");

const WRITERS = {
  claude: (a, { home }) => [
    [
      join(home, ".claude", "agents", `${a.name}.md`),
      `---\nname: ${a.name}\ndescription: ${a.description}\ntools: Read, Grep, Glob\n${line("model: ", a.meta["claude-model"])}${line("effort: ", a.meta["claude-effort"])}---\n${a.body}\n`,
    ],
  ],
  codex: (a, { codexHome }) => [
    [
      join(codexHome, "agents", `${a.name}.toml`),
      `name = ${tomlString(a.name)}\ndescription = ${tomlString(a.description)}\n${line("model = ", a.meta["codex-model"], tomlString)}${line("model_reasoning_effort = ", a.meta["codex-effort"], tomlString)}developer_instructions = ${tomlString(`${READ_ONLY_NOTE}\n\n${a.body}`)}\n`,
    ],
  ],
  antigravity: (a, { home }) => [
    [
      join(home, ".gemini", "config", "agents", `${a.name}.md`),
      `---\nname: ${a.name}\ndescription: ${a.description}\ntools:\n  - view_file\n  - grep_search\nmodel: ${a.meta["antigravity-model"] ?? "inherit"}\nsubagent: true\n---\n${a.body}\n`,
    ],
  ],
  vibe: (a, { vibeHome }) => [
    [
      join(vibeHome, "agents", `${a.name}.toml`),
      `# ${a.description}\nagent_type = "subagent"\n${line("active_model = ", a.meta["vibe-model"], tomlString)}system_prompt_id = ${tomlString(a.name)}\ndisabled_tools = ["edit", "search_replace", "write_file", "bash"]\n`,
    ],
    [join(vibeHome, "prompts", `${a.name}.md`), `${READ_ONLY_NOTE}\n\n${a.body}\n`],
  ],
  generic: () => [],
};

/**
 * AGC-R2, AGC-R4: the files one agent becomes for one tool, and what to tell the user.
 * @returns {{files: Array<[string, string]>, notes: string[]}}
 */
export const agentFiles = (tool, agent, dirs) => ({
  files: WRITERS[tool](agent, dirs),
  notes:
    tool === "antigravity" && agent.meta["antigravity-effort"]
      ? [`${agent.name}: antigravity-effort ignored: Antigravity has no per-subagent effort (only the model tier)`]
      : [],
});

// Where each tool reads its instructions and skills (null: the tool has no instructions file of its own).
const toolFolders = (tool, { home, codexHome, vibeHome }) =>
  ({
    claude: { instructions: join(home, ".claude", "CLAUDE.md"), skills: join(home, ".claude", "skills") },
    codex: { instructions: join(codexHome, "AGENTS.md"), skills: join(home, ".agents", "skills") },
    antigravity: { instructions: join(home, ".gemini", "AGENTS.md"), skills: join(home, ".gemini", "config", "skills") },
    vibe: { instructions: join(vibeHome, "AGENTS.md"), skills: join(home, ".agents", "skills") },
    generic: { instructions: null, skills: join(home, ".agents", "skills") },
  })[tool];

/**
 * AGC-R1: the links a tool needs: its instructions to the shared AGENTS.md, each of the kit's skills to its shared copy.
 * Only the kit's own skill names: any other folder there (the root-owned director skill) is never touched.
 */
export const desiredLinks = (tool, dirs, skillNames) => {
  const shared = join(dirs.home, ".agent-workflow");
  const { instructions, skills } = toolFolders(tool, dirs);
  return [
    ...(instructions ? [{ path: instructions, target: join(shared, "AGENTS.md"), kind: "file" }] : []),
    ...skillNames.map((skill) => ({ path: join(skills, skill), target: join(shared, "skills", skill), kind: "dir" })),
  ];
};

/**
 * AGC-R1: what to do at one link's path, from what is there. Windows: junctions for folders (no special right), files copied.
 * @param {{exists: boolean, isLink?: boolean, linkTarget?: string}} observed
 */
export const linkAction = (desired, observed, platform) => {
  const { path, target, kind } = desired;
  if (platform === "win32" && kind === "file") return { type: "copy", path, source: target };
  const linkType = platform === "win32" ? "junction" : kind;
  if (!observed.exists) return { type: "link", path, target, linkType };
  if (observed.isLink && observed.linkTarget === target) return { type: "unchanged", path };
  return { type: "moveAsideThenLink", path, target, linkType };
};

/** AGC-R1: where something in the way is kept: outside the tools' folders, so a kept skill is never loaded twice. */
// A path outside home (CODEX_HOME elsewhere) is kept under _abs/, its absolute path without the root (or drive letter's colon).
export const backupPath = (home, path, stamp) => {
  const inside = relative(home, path);
  const kept = inside && !inside.startsWith("..") && !isAbsolute(inside) ? inside : join("_abs", path.replace(/^[A-Za-z]:/, (drive) => drive[0]).replace(/^[\\/]+/, ""));
  return join(home, ".agent-workflow", "backups", stamp, kept);
};
