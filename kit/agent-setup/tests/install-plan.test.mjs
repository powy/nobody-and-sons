// Unit tests of install.mjs's pure parts (spec docs/specs/AGC-vm-agent-config.md, AGC-S1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { agentFiles, allSkillsFolders, backupPath, crossDeviceMoves, desiredLinks, droppedSkills, kitSkillsText, linkAction, parseAgent, samePath, staleSkillLinks, uniquePath } from "../lib/install-plan.mjs";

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
  const note = result.notes.join("\n");
  for (const word of [/arbiter/, /antigravity-effort/, /ignored/i, /no per-subagent effort/i]) assert.match(note, word);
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
  // Read back from the files each tool gets (the test plan's "read back from the generated files").
  for (const a of shipped) {
    const want = expected[a.name];
    const claude = contentOf(agentFiles("claude", a, DIRS), `/h/.claude/agents/${a.name}.md`);
    assert.match(claude, new RegExp(`^model: ${want["claude-model"]}$`, "m"), a.name);
    assert.match(claude, new RegExp(`^effort: ${want["claude-effort"]}$`, "m"), a.name);
    const codex = contentOf(agentFiles("codex", a, DIRS), `/h/.codex/agents/${a.name}.toml`);
    assert.match(codex, new RegExp(`^model = "${want["codex-model"].replaceAll(".", "\\.")}"$`, "m"), a.name);
    assert.match(codex, new RegExp(`^model_reasoning_effort = "${want["codex-effort"]}"$`, "m"), a.name);
    const antigravity = contentOf(agentFiles("antigravity", a, DIRS), `/h/.gemini/config/agents/${a.name}.md`);
    assert.match(antigravity, new RegExp(`^model: ${want["antigravity-model"]}$`, "m"), a.name);
  }
});

test("AGC-R1: Claude Code links its instructions and each skill to the shared copy in ~/.agent-workflow", () => {
  assert.deepEqual(desiredLinks("claude", DIRS, SKILLS), [
    { path: "/h/.claude/CLAUDE.md", target: "/h/.agent-workflow/AGENTS.md", kind: "file" },
    { path: "/h/.claude/skills/check", target: "/h/.agent-workflow/skills/check", kind: "dir" },
    { path: "/h/.claude/skills/slice", target: "/h/.agent-workflow/skills/slice", kind: "dir" },
  ]);
});

test("AGC-R1: Codex and Vibe use their own folders (CODEX_HOME, VIBE_HOME), wherever they are", () => {
  const apart = { home: "/h", codexHome: "/c", vibeHome: "/v" };
  assert.equal(desiredLinks("codex", apart, [])[0].path, "/c/AGENTS.md");
  assert.equal(desiredLinks("vibe", apart, [])[0].path, "/v/AGENTS.md");
  assert.ok(contentOf(agentFiles("codex", agent(), apart), "/c/agents/arbiter.toml"));
  assert.ok(contentOf(agentFiles("vibe", agent(), apart), "/v/agents/arbiter.toml"));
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
    assert.deepEqual(linkAction(desiredFile, observed, "linux"), { type: "moveAsideThenLink", path: desiredFile.path, target: desiredFile.target, linkType: "file" });
  }
});

test("AGC-R1: on Windows, folders are junctions (left alone once right) and files are copied", () => {
  assert.equal(linkAction(desiredDir, { exists: false }, "win32").linkType, "junction");
  assert.deepEqual(linkAction(desiredDir, { exists: true, isLink: true, linkTarget: desiredDir.target }, "win32"), { type: "unchanged", path: desiredDir.path });
  // A file is always a copy: install.mjs writes it as an owned file (unchanged when equal, else replaced and kept as .bak).
  for (const observed of [{ exists: false }, { exists: true, isLink: false }]) {
    assert.deepEqual(linkAction(desiredFile, observed, "win32"), { type: "copy", path: desiredFile.path, source: desiredFile.target });
  }
});

test("AGC-R1, AGC-D6: what is moved aside goes under ~/.agent-workflow/backups/<stamp>/, outside the tool's folders", () => {
  assert.equal(backupPath(DIRS.home, "/h/.claude/skills/check", "20261208-190000"), "/h/.agent-workflow/backups/20261208-190000/.claude/skills/check");
  // A path outside home (CODEX_HOME elsewhere) stays inside the stamp's folder too.
  const outside = backupPath(DIRS.home, "/opt/codex/AGENTS.md", "20261208-190000");
  assert.equal(outside, "/h/.agent-workflow/backups/20261208-190000/_abs/opt/codex/AGENTS.md");
});

// Added after AGC-S1's reviews (new tests; the approved ones are unchanged).
test("AGC-S1 review: an agent file with a BOM and CRLF reads like LF; a colon or # in the description stays text", () => {
  const a = parseAgent("\uFEFF---\r\nname: arbiter\r\ndescription: Decides: what # stays\r\nclaude-model: opus\r\n---\r\nLine one.\r\nLine two.\r\n");
  assert.equal(a.description, "Decides: what # stays");
  assert.equal(a.meta["claude-model"], "opus");
  assert.equal(a.body, "Line one.\nLine two.");
  const text = contentOf(agentFiles("claude", a, DIRS), "/h/.claude/agents/arbiter.md");
  assert.match(text, /^description: "Decides: what # stays"$/m);
  assert.doesNotMatch(text, /\r/);
});

test("AGC-S1 review: a path that already is the target through a linked folder is left alone (no self-link)", () => {
  assert.deepEqual(linkAction(desiredDir, { exists: true, isLink: false, samePlace: true }, "linux"), { type: "unchanged", path: desiredDir.path });
  assert.deepEqual(linkAction(desiredFile, { exists: true, isLink: false, samePlace: true }, "win32"), { type: "unchanged", path: desiredFile.path });
});

test("AGC-S1 review: a link's target counts as the same written another way (Windows prefix, trailing separator, case)", () => {
  assert.ok(samePath("\\\\?\\C:\\Users\\a\\.agent-workflow\\skills\\check\\", "c:\\users\\a\\.agent-workflow\\skills\\check", "win32"));
  assert.ok(samePath("/h/.agent-workflow/skills/check/", "/h/.agent-workflow/skills/check", "linux"));
  assert.ok(!samePath("/H/.agent-workflow", "/h/.agent-workflow", "linux"));
  assert.deepEqual(linkAction(desiredDir, { exists: true, isLink: true, linkTarget: `${desiredDir.target}/` }, "linux"), { type: "unchanged", path: desiredDir.path });
});

test("AGC-S1 review: on Windows, a link at the instructions file is moved aside, never written through", () => {
  assert.deepEqual(linkAction(desiredFile, { exists: true, isLink: true, linkTarget: "C:\\dotfiles\\CLAUDE.md" }, "win32"), { type: "moveAsideThenCopy", path: desiredFile.path, source: desiredFile.target });
});

test("AGC-D7: links into the shared skills for a skill the kit no longer ships are stale; nothing else is", () => {
  const entries = [
    { name: "old", isLink: true, linkTarget: "/h/.agent-workflow/skills/old" },
    { name: "check", isLink: true, linkTarget: "/h/.agent-workflow/skills/check" },
    { name: "director", isLink: false },
    { name: "mine", isLink: true, linkTarget: "/elsewhere/mine" },
  ];
  assert.deepEqual(staleSkillLinks(entries, "/h/.agent-workflow/skills", ["check"], "linux"), ["old"]);
});

test("AGC-S1 review: a backup name already taken gets -1, -2…; a move across filesystems is found before anything changes", () => {
  const taken = new Set(["/b/x", "/b/x-1"]);
  assert.equal(uniquePath("/b/x", (path) => taken.has(path)), "/b/x-2");
  assert.equal(uniquePath("/b/y", (path) => taken.has(path)), "/b/y");
  assert.deepEqual(crossDeviceMoves([{ path: "/a", fromDevice: 1, toDevice: 1 }, { path: "/c", fromDevice: 1, toDevice: 2 }]).map((move) => move.path), ["/c"]);
});

test("AGC-D7: only skills on the kit's own list, no longer shipped, are dropped; every tool's skills folder is looked at", () => {
  assert.deepEqual(droppedSkills(kitSkillsText(["check", "old"]), ["check", "slice"]), ["old"]);
  assert.deepEqual(droppedSkills(null, ["check"]), []);
  assert.deepEqual(droppedSkills("../etc\n.\nold\n", []), ["old"]);
  assert.deepEqual(allSkillsFolders(DIRS).sort(), ["/h/.agents/skills", "/h/.claude/skills", "/h/.gemini/config/skills"]);
});
