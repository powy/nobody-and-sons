// Unit tests of install.mjs's pure parts (spec docs/specs/AGC-vm-agent-config.md, AGC-S1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { agentFiles, backupPath, desiredLinks, linkAction, parseAgent } from "../lib/install-plan.mjs";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIRS = { home: "/h", codexHome: "/h/.codex", vibeHome: "/h/.vibe" };
const SKILLS = ["check", "slice"];
const agent = (extra = "") => parseAgent(`---\nname: arbiter\ndescription: Decides.\nreadonly: true\n${extra}---\nBody text.\n`);
const contentOf = (result, path) => result.files.find(([file]) => file === path)?.[1];

test("AGC-R2: Claude Code's agent file carries model and effort from the claude- lines", () => {
  const result = agentFiles("claude", agent("claude-model: opus\nclaude-effort: high\n"), DIRS);
  const text = contentOf(result, "/h/.claude/agents/arbiter.md");
  assert.match(text, /^---\n(?:.*\n)*model: opus\n(?:.*\n)*---\n/);
  assert.match(text, /^---\n(?:.*\n)*effort: high\n(?:.*\n)*---\n/);
  assert.match(text, /\nBody text\.\n$/);
});

test("AGC-R2: Codex's agent file carries model and model_reasoning_effort from the codex- lines", () => {
  const result = agentFiles("codex", agent("codex-model: gpt-6.2-sol\ncodex-effort: medium\n"), DIRS);
  const text = contentOf(result, "/h/.codex/agents/arbiter.toml");
  assert.match(text, /^model = "gpt-6\.2-sol"$/m);
  assert.match(text, /^model_reasoning_effort = "medium"$/m);
});

test("AGC-R2: without a line for a tool, its agent file names no model and no effort (the tool's default)", () => {
  const claude = contentOf(agentFiles("claude", agent(), DIRS), "/h/.claude/agents/arbiter.md");
  assert.doesNotMatch(claude, /^(model|effort):/m);
  const codex = contentOf(agentFiles("codex", agent(), DIRS), "/h/.codex/agents/arbiter.toml");
  assert.doesNotMatch(codex, /^(model|model_reasoning_effort) =/m);
});

test("AGC-R4: Antigravity gets the model tier; an antigravity-effort line is ignored, with a note", () => {
  const result = agentFiles("antigravity", agent("antigravity-model: pro\nantigravity-effort: high\n"), DIRS);
  const text = contentOf(result, "/h/.gemini/config/agents/arbiter.md");
  assert.match(text, /^model: pro$/m);
  assert.doesNotMatch(text, /effort/);
  assert.match(result.notes.join("\n"), /arbiter.*antigravity-effort.*ignored.*no per-subagent effort/i);
  assert.deepEqual(agentFiles("antigravity", agent("antigravity-model: pro\n"), DIRS).notes, []);
});

test("AGC-R3: the four shipped agents declare the values of the spec", () => {
  const expected = {
    "reviewer-correctness": { "claude-model": "opus", "claude-effort": "high", "codex-model": "gpt-6.2-sol", "codex-effort": "medium", "antigravity-model": "pro" },
    "reviewer-risk": { "claude-model": "opus", "claude-effort": "high", "codex-model": "gpt-6.2-sol", "codex-effort": "high", "antigravity-model": "pro" },
    arbiter: { "claude-model": "opus", "claude-effort": "high", "codex-model": "gpt-6.2-astra", "codex-effort": "low", "antigravity-model": "pro" },
    "reviewer-design": { "claude-model": "sonnet", "claude-effort": "medium", "codex-model": "gpt-6.2-sol", "codex-effort": "low", "antigravity-model": "flash" },
  };
  const folder = join(KIT, "core", "agents");
  const shipped = readdirSync(folder).filter((file) => file.endsWith(".md")).map((file) => parseAgent(readFileSync(join(folder, file), "utf8")));
  assert.deepEqual(shipped.map((a) => a.name).sort(), Object.keys(expected).sort());
  for (const a of shipped) for (const [key, value] of Object.entries(expected[a.name])) assert.equal(a.meta[key], value, `${a.name} ${key}`);
});

test("AGC-R1: Claude Code links its instructions and each skill to the shared copy in ~/.agent-workflow", () => {
  assert.deepEqual(desiredLinks("claude", DIRS, SKILLS), [
    { path: "/h/.claude/CLAUDE.md", target: "/h/.agent-workflow/AGENTS.md", kind: "file" },
    { path: "/h/.claude/skills/check", target: "/h/.agent-workflow/skills/check", kind: "dir" },
    { path: "/h/.claude/skills/slice", target: "/h/.agent-workflow/skills/slice", kind: "dir" },
  ]);
});

test("AGC-R1: Codex, Antigravity, Vibe and the generic target follow the same rule", () => {
  const paths = (tool) => desiredLinks(tool, DIRS, ["check"]).map(({ path, target }) => `${path} -> ${target}`);
  assert.deepEqual(paths("codex"), ["/h/.codex/AGENTS.md -> /h/.agent-workflow/AGENTS.md", "/h/.agents/skills/check -> /h/.agent-workflow/skills/check"]);
  assert.deepEqual(paths("antigravity"), ["/h/.gemini/AGENTS.md -> /h/.agent-workflow/AGENTS.md", "/h/.gemini/config/skills/check -> /h/.agent-workflow/skills/check"]);
  assert.deepEqual(paths("vibe"), ["/h/.vibe/AGENTS.md -> /h/.agent-workflow/AGENTS.md", "/h/.agents/skills/check -> /h/.agent-workflow/skills/check"]);
  assert.deepEqual(paths("generic"), ["/h/.agents/skills/check -> /h/.agent-workflow/skills/check"]);
});

const desiredDir = { path: "/h/.claude/skills/check", target: "/h/.agent-workflow/skills/check", kind: "dir" };
const desiredFile = { path: "/h/.claude/CLAUDE.md", target: "/h/.agent-workflow/AGENTS.md", kind: "file" };

test("AGC-R1: a missing path is linked; a link already pointing at the target is left alone", () => {
  assert.deepEqual(linkAction(desiredDir, { exists: false }, "linux"), { type: "link", path: desiredDir.path, target: desiredDir.target, linkType: "dir" });
  assert.deepEqual(linkAction(desiredFile, { exists: false }, "linux"), { type: "link", path: desiredFile.path, target: desiredFile.target, linkType: "file" });
  assert.deepEqual(linkAction(desiredDir, { exists: true, isLink: true, linkTarget: desiredDir.target }, "linux"), { type: "unchanged", path: desiredDir.path });
});

test("AGC-R1: a file, a folder or another link in the way is moved aside before linking, never deleted", () => {
  for (const observed of [{ exists: true, isLink: false }, { exists: true, isLink: true, linkTarget: "/elsewhere" }]) {
    assert.deepEqual(linkAction(desiredDir, observed, "linux"), { type: "moveAsideThenLink", path: desiredDir.path, target: desiredDir.target, linkType: "dir" });
  }
});

test("AGC-R1: on Windows, folders are junctions and files are copied", () => {
  assert.equal(linkAction(desiredDir, { exists: false }, "win32").linkType, "junction");
  assert.deepEqual(linkAction(desiredFile, { exists: false }, "win32"), { type: "copy", path: desiredFile.path, source: desiredFile.target });
});

test("AGC-R1: what is moved aside goes under ~/.agent-workflow/backups/<stamp>/, outside the tool's folders", () => {
  assert.equal(backupPath(DIRS.home, "/h/.claude/skills/check", "20261208-190000"), "/h/.agent-workflow/backups/20261208-190000/.claude/skills/check");
});
