// install.mjs's pure parts: the agents' files per tool, and the links from each tool's folder into ~/.agent-workflow/
// (spec docs/specs/AGC-vm-agent-config.md, AGC-R1 to R4). No file system access here: install.mjs observes and applies.
import { isAbsolute, join, relative } from "node:path";

/** A neutral agent source: `---` frontmatter (name, description, <tool>-model, <tool>-effort…), then its body. */
export const parseAgent = (raw) => {
  // A BOM or Windows line endings (an editor's choice) read the same as plain LF.
  const text = raw.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const match = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error("an agent file starts with a --- frontmatter block");
  const meta = Object.fromEntries(
    match[1]
      .split("\n")
      .filter((line) => line.includes(":"))
      .map((line) => [line.slice(0, line.indexOf(":")).trim(), line.slice(line.indexOf(":") + 1).trim()]),
  );
  return { name: meta.name, description: meta.description, meta, body: match[2].trim() };
};

const tomlString = (s) => JSON.stringify(s); // JSON string escaping is valid TOML basic-string escaping
const yamlString = (s) => JSON.stringify(s); // and a valid YAML double-quoted scalar: a colon or # in a description stays text
const READ_ONLY_NOTE = "You are read-only: never edit files, never run commands that change anything.";
const line = (key, value, format = (v) => v) => (value ? `${key}${format(value)}\n` : "");

const WRITERS = {
  claude: (a, { home }) => [
    [
      join(home, ".claude", "agents", `${a.name}.md`),
      `---\nname: ${a.name}\ndescription: ${yamlString(a.description)}\ntools: Read, Grep, Glob\n${line("model: ", a.meta["claude-model"])}${line("effort: ", a.meta["claude-effort"])}---\n${a.body}\n`,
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
      `---\nname: ${a.name}\ndescription: ${yamlString(a.description)}\ntools:\n  - view_file\n  - grep_search\nmodel: ${a.meta["antigravity-model"] ?? "inherit"}\nsubagent: true\n---\n${a.body}\n`,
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

/** The folder where a tool reads its skills (where stale links of removed skills are looked for). */
export const skillsFolder = (tool, dirs) => toolFolders(tool, dirs).skills;

/** Every tool's skills folder, once each: a dropped skill's links are looked for in all of them (AGC-D7). */
export const allSkillsFolders = (dirs) => [...new Set(["claude", "codex", "antigravity", "vibe", "generic"].map((tool) => skillsFolder(tool, dirs)))];

/** The list of skills the kit installed, kept in ~/.agent-workflow/skills/ (one name per line). */
export const KIT_SKILLS_FILE = ".kit-skills";
export const kitSkillsText = (skillNames) => `${[...skillNames].sort().join("\n")}\n`;

/**
 * AGC-D7: the skills the kit installed before (its list, or null when there is none yet) and no longer ships. A skill
 * the kit never listed (the user's own, even in the shared folder) is never dropped.
 */
export const droppedSkills = (previousListText, skillNames) =>
  (previousListText ?? "")
    .split(/\r?\n/)
    .map((name) => name.trim())
    .filter((name) => name && !name.includes("/") && !name.includes("\\") && name !== "." && name !== ".." && !skillNames.includes(name));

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
 * Two absolute paths naming the same place, the way a link's target is written back: Windows' `\\?\` prefix and a
 * trailing separator don't count, nor case on Windows.
 */
export const samePath = (a, b, platform) => {
  const plain = (p) => {
    const bare = p.replace(/^\\\\\?\\/, "").replace(/[\\/]+$/, "");
    return platform === "win32" ? bare.toLowerCase().replaceAll("/", "\\") : bare;
  };
  return plain(a) === plain(b);
};

/**
 * AGC-R1: what to do at one link's path, from what is there. Windows: junctions for folders (no special right), files
 * copied (a link at that path is moved aside first, never written through).
 * @param {{exists: boolean, isLink?: boolean, linkTarget?: string, samePlace?: boolean}} observed
 *   linkTarget: the link's target made absolute; samePlace: the path already is the target, through a linked folder
 *   (e.g. ~/.claude/skills itself linked to ~/.agent-workflow/skills).
 */
export const linkAction = (desired, observed, platform) => {
  const { path, target, kind } = desired;
  if (observed.samePlace) return { type: "unchanged", path };
  if (platform === "win32" && kind === "file")
    return observed.isLink ? { type: "moveAsideThenCopy", path, source: target } : { type: "copy", path, source: target };
  const linkType = platform === "win32" ? "junction" : kind;
  if (!observed.exists) return { type: "link", path, target, linkType };
  if (observed.isLink && observed.linkTarget && samePath(observed.linkTarget, target, platform)) return { type: "unchanged", path };
  return { type: "moveAsideThenLink", path, target, linkType };
};

/**
 * AGC-D7: entries of a tool's skills folder that are links into the shared skills for a skill the kit no longer ships.
 * Anything else there (a real folder, a link elsewhere, the director skill) is never touched.
 * @param {Array<{name: string, isLink: boolean, linkTarget?: string}>} entries
 */
export const staleSkillLinks = (entries, sharedSkills, skillNames, platform) =>
  entries
    .filter((entry) => entry.isLink && !skillNames.includes(entry.name) && entry.linkTarget && samePath(entry.linkTarget, join(sharedSkills, entry.name), platform))
    .map((entry) => entry.name);

/** AGC-R1: where something in the way is kept: outside the tools' folders, so a kept skill is never loaded twice. */
// A path outside home (CODEX_HOME elsewhere) is kept under _abs/, its absolute path without the root (or drive letter's colon).
export const backupPath = (home, path, stamp) => {
  const inside = relative(home, path);
  const kept = inside && !inside.startsWith("..") && !isAbsolute(inside) ? inside : join("_abs", path.replace(/^[A-Za-z]:/, (drive) => drive[0]).replace(/^[\\/]+/, ""));
  return join(home, ".agent-workflow", "backups", stamp, kept);
};

/** The first of `path`, `path-1`, `path-2`… that doesn't exist: two runs in the same second never share a backup. */
export const uniquePath = (path, exists, n = 0) => {
  const candidate = n === 0 ? path : `${path}-${n}`;
  return exists(candidate) ? uniquePath(path, exists, n + 1) : candidate;
};

/** Moves that a rename can't do (another filesystem): install.mjs stops before changing anything if there is one. */
export const crossDeviceMoves = (moves) => moves.filter((move) => move.fromDevice !== move.toDevice);

// --- The VM profile (AGC-R6, install.mjs --vm) ---

// Plain line ends, no byte-order mark: the VM text is the same from a Windows checkout.
const plainLines = (text) => text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

// Where each "## " heading starts, skipping lines inside a fenced code block (``` or ~~~).
const headingStarts = (text) =>
  text.split("\n").reduce(
    (state, line) => {
      const heading = !state.inFence && /^## (.+)$/.exec(line);
      return {
        inFence: /^\s*(```|~~~)/.test(line) ? !state.inFence : state.inFence,
        at: state.at + line.length + 1,
        starts: heading ? [...state.starts, { heading: heading[1].trim(), at: state.at }] : state.starts,
      };
    },
    { inFence: false, at: 0, starts: [] },
  ).starts;

// A markdown text cut at its "## " headings: what comes before the first one, then each section with its heading.
const splitSections = (text) => {
  const starts = headingStarts(text);
  const head = text.slice(0, starts[0]?.at ?? text.length);
  return { head, sections: starts.map((start, i) => ({ heading: start.heading, text: text.slice(start.at, starts[i + 1]?.at ?? text.length) })) };
};

/**
 * AGC-R6: the instructions for an unattended VM: each section of `unattended` replaces the section of the same heading
 * in `agents`; every other section stays as it is. A heading `agents` doesn't have is an error, never silently dropped.
 */
export const vmInstructions = (agents, unattended) => {
  const base = splitSections(plainLines(agents));
  const replacing = splitSections(plainLines(unattended));
  if (replacing.head.trim()) throw new Error("the unattended instructions have text before its first section: it would be lost");
  const replacements = replacing.sections;
  const twice = replacements.filter((r, i) => replacements.findIndex((other) => other.heading === r.heading) !== i);
  if (twice.length) throw new Error(`the unattended instructions have "## ${twice[0].heading}" twice`);
  const missing = replacements.filter((replacement) => !base.sections.some((section) => section.heading === replacement.heading));
  if (missing.length) throw new Error(`the instructions have no section ${missing.map((m) => `"## ${m.heading}"`).join(", ")} to replace`);
  const textOf = (section, isLast) => {
    const replacement = replacements.find((r) => r.heading === section.heading);
    if (!replacement) return section.text;
    // Keep the blank line that separated the section from the next one.
    const body = replacement.text.replace(/\n*$/, "\n");
    return isLast ? body : `${body}\n`;
  };
  return base.head + base.sections.map((section, i) => textOf(section, i === base.sections.length - 1)).join("");
};

/**
 * AGC-R6: Claude Code's settings for an unattended VM: the kit's, without the ask list (nobody answers, IMG-R13), the
 * read restriction (IMG-R15), the deny rules (AGC-D12: a VM holds test keys only, its agent reads a project's .env) and
 * plugins. Hooks (env-guard, session-log), allow rules and the model are kept; in a factory VM the allow rules decide
 * nothing (its managed settings take permission rules from themselves only, AGC-D12).
 */
export const vmClaudeSettings = (settings) => {
  const { blockReadsOutsideWorkingDirectories: _top, enabledPlugins: _plugins, permissions = {}, ...rest } = settings;
  const { ask: _ask, deny: _deny, blockReadsOutsideWorkingDirectories: _inner, ...kept } = permissions;
  return { ...rest, permissions: kept };
};

/** AGC-D11: where a factory VM's Node is (the base image's /opt/nbs/node, a stable link to its version's folder). */
export const FACTORY_NODE = "/opt/nbs/node/bin/node";

/**
 * AGC-D11: the hooks with each `node "…"` command run by nodePath instead, the rest unchanged (Claude Code's settings
 * and Codex's hooks.json share the shape). In a VM the PATH's node can be a project's own (mise's shims come first):
 * too old for the kit, env-guard would crash, and a crashed hook lets the command through.
 */
export const withHookNode = (config, nodePath) => {
  if (!nodePath.startsWith("/") || /["$`\\]/.test(nodePath)) throw new Error(`not a plain absolute Node path for the hooks: ${nodePath}`);
  const hook = (entry) => (typeof entry.command === "string" && entry.command.startsWith('node "') ? { ...entry, command: `"${nodePath}" ${entry.command.slice("node ".length)}` } : entry);
  const group = (entry) => (Array.isArray(entry.hooks) ? { ...entry, hooks: entry.hooks.map(hook) } : entry);
  const hooks = Object.fromEntries(Object.entries(config.hooks ?? {}).map(([event, groups]) => [event, groups.map(group)]));
  return config.hooks === undefined ? config : { ...config, hooks };
};

// AGC-D9: what Codex itself writes into its config.toml: a trusted project's table, and its model choice (/model).
const CODEX_OWN_KEYS = ["model", "model_reasoning_effort"];
const CODEX_OWN_TABLE = /^\[projects\.("[^"]*"|'[^']*')\]$/;

/**
 * AGC-R6, AGC-D9: whether Codex's config.toml already has the kit's settings and nothing but what Codex itself adds:
 * each of the kit's keys set once, to the kit's value (spacing around "=" ignored), in the top level; other top-level
 * keys only Codex's model keys; tables only trusted projects. Then a second install changes nothing; anything else
 * (a dotfiles table, a hand change) makes the file the kit's again, the old one kept as .bak (AGC-R8).
 */
export const kitTomlPresent = (existing, kit) => {
  const meaningful = (text) => plainLines(text).split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  const setting = (line) => {
    const at = line.indexOf("=");
    return { key: line.slice(0, at).trim(), value: line.slice(at + 1).trim() };
  };
  const lines = meaningful(existing);
  const firstTable = lines.findIndex((line) => line.startsWith("["));
  const top = (firstTable < 0 ? lines : lines.slice(0, firstTable)).map(setting);
  const tables = lines.filter((line) => line.startsWith("["));
  const kitSettings = meaningful(kit).map(setting);
  const kitKeys = kitSettings.map((s) => s.key);
  return (
    kitSettings.every((wanted) => top.filter((s) => s.key === wanted.key).length === 1 && top.some((s) => s.key === wanted.key && s.value === wanted.value)) &&
    top.every((s) => kitKeys.includes(s.key) || CODEX_OWN_KEYS.includes(s.key)) &&
    tables.every((line) => CODEX_OWN_TABLE.test(line))
  );
};

/** AGC-D9: the sentence that marks the VM profile's instructions; a later install recognises the profile by it. */
export const VM_PROFILE_MARK = "You work unattended in a factory VM";
