// Integration test of install.mjs in a scratch HOME (spec docs/specs/AGC-vm-agent-config.md, AGC-S1).
// Prerequisite: Linux or macOS (it makes symbolic links); Node only; writes only under a temporary folder, removed afterwards.
// Run: node --test kit/agent-setup/tests/install.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKILLS = readdirSync(join(KIT, "core", "skills"));
const scratch = mkdtempSync(join(tmpdir(), "nbs-kit-install-"));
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
const linkOf = (path) => (lstatSync(path).isSymbolicLink() ? readlinkSync(path) : null);
// Every entry under a folder: its path, and its link target or file content (folders by name only).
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

test("AGC-R1: Claude Code's instructions and skills are links into ~/.agent-workflow, the shared copies written once", () => {
  const home = freshHome("claude");
  ran(install(home, "--tool", "claude"));
  assert.equal(linkOf(join(home, ".claude", "CLAUDE.md")), join(home, ".agent-workflow", "AGENTS.md"));
  assert.equal(readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8"), readFileSync(join(KIT, "core", "AGENTS.md"), "utf8"));
  for (const skill of SKILLS) {
    assert.equal(linkOf(join(home, ".claude", "skills", skill)), join(home, ".agent-workflow", "skills", skill));
    assert.ok(existsSync(join(home, ".claude", "skills", skill, "SKILL.md")), `${skill} readable through its link`);
  }
});

test("AGC-R1, AGC-R2: a second run changes nothing on disk, and a dry run then plans nothing; the agents carry their model and effort", () => {
  const home = freshHome("again");
  ran(install(home, "--tool", "claude"));
  const before = snapshot(home);
  ran(install(home, "--tool", "claude"));
  assert.deepEqual(snapshot(home), before);
  assert.equal(existsSync(join(home, ".agent-workflow", "backups")), false);
  const dry = install(home, "--tool", "claude", "--dry-run");
  ran(dry);
  assert.doesNotMatch(dry.stdout, /^Would /m, dry.stdout);
  assert.match(readFileSync(join(home, ".claude", "agents", "arbiter.md"), "utf8"), /^effort: high$/m);
});

test("AGC-R5: the kit sets CLAUDE_CODE_EFFORT_LEVEL nowhere", () => {
  const home = freshHome("no-effort-env");
  for (const tool of ["claude", "codex", "antigravity", "vibe"]) ran(install(home, "--tool", tool));
  const found = Object.entries(snapshot(home)).filter(([, content]) => content.includes("CLAUDE_CODE_EFFORT_LEVEL")).map(([path]) => path);
  assert.deepEqual(found, []);
});

test("AGC-R1: a real skill folder and a file in the way are moved under ~/.agent-workflow/backups, never deleted", () => {
  const home = freshHome("in-the-way");
  const skill = SKILLS[0];
  mkdirSync(join(home, ".claude", "skills", skill), { recursive: true });
  writeFileSync(join(home, ".claude", "skills", skill, "SKILL.md"), "an older copy\n");
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "my own instructions\n");
  const result = install(home, "--tool", "claude");
  ran(result);
  assert.equal(linkOf(join(home, ".claude", "skills", skill)), join(home, ".agent-workflow", "skills", skill));
  const backups = readdirSync(join(home, ".agent-workflow", "backups"));
  assert.equal(backups.length, 1);
  const kept = join(home, ".agent-workflow", "backups", backups[0]);
  assert.equal(readFileSync(join(kept, ".claude", "skills", skill, "SKILL.md"), "utf8"), "an older copy\n");
  assert.equal(readFileSync(join(kept, ".claude", "CLAUDE.md"), "utf8"), "my own instructions\n");
  assert.deepEqual(readdirSync(join(home, ".claude", "skills")).filter((name) => name.includes("bak")), [], "no backup left where Claude Code reads skills");
});

test("AGC-R1: a skill the kit doesn't ship (the root-owned director) is never touched", () => {
  const home = freshHome("director");
  const director = join(home, ".claude", "skills", "director");
  mkdirSync(director, { recursive: true });
  writeFileSync(join(director, "SKILL.md"), "director skill\n");
  ran(install(home, "--tool", "claude"));
  assert.equal(lstatSync(director).isSymbolicLink(), false);
  assert.equal(readFileSync(join(director, "SKILL.md"), "utf8"), "director skill\n");
});

test("AGC-R1: a link already pointing elsewhere is replaced, the old link kept in the backups", () => {
  const home = freshHome("other-link");
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, "elsewhere.md"), "elsewhere\n");
  symlinkSync(join(home, "elsewhere.md"), join(home, ".claude", "CLAUDE.md"));
  ran(install(home, "--tool", "claude"));
  assert.equal(linkOf(join(home, ".claude", "CLAUDE.md")), join(home, ".agent-workflow", "AGENTS.md"));
  assert.equal(readFileSync(join(home, "elsewhere.md"), "utf8"), "elsewhere\n");
  const [stamp] = readdirSync(join(home, ".agent-workflow", "backups"));
  assert.equal(linkOf(join(home, ".agent-workflow", "backups", stamp, ".claude", "CLAUDE.md")), join(home, "elsewhere.md"));
});

test("AGC-R1: --dry-run lists the links and writes nothing", () => {
  const home = freshHome("dry");
  const result = install(home, "--tool", "claude", "--dry-run");
  ran(result);
  assert.match(result.stdout, /\.claude\/CLAUDE\.md -> ~\/\.agent-workflow\/AGENTS\.md/);
  assert.deepEqual(readdirSync(home), []);
});

test("AGC-R1: --dry-run lists what would be moved aside, and moves nothing", () => {
  const home = freshHome("dry-in-the-way");
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "my own instructions\n");
  const before = snapshot(home);
  const result = install(home, "--tool", "claude", "--dry-run");
  ran(result);
  assert.match(result.stdout, /\.claude\/CLAUDE\.md → ~\/\.agent-workflow\/backups\//);
  assert.deepEqual(snapshot(home), before);
});

test("AGC-R1, AGC-R2: Codex links its instructions and skills, and its agents carry model_reasoning_effort", () => {
  const home = freshHome("codex");
  ran(install(home, "--tool", "codex"));
  assert.equal(linkOf(join(home, ".codex", "AGENTS.md")), join(home, ".agent-workflow", "AGENTS.md"));
  assert.equal(linkOf(join(home, ".agents", "skills", SKILLS[0])), join(home, ".agent-workflow", "skills", SKILLS[0]));
  assert.match(readFileSync(join(home, ".codex", "agents", "reviewer-risk.toml"), "utf8"), /^model_reasoning_effort = "high"$/m);
});

test("AGC-R4: Antigravity's install says it has no per-subagent effort (the shipped agents have no antigravity-effort line)", () => {
  const home = freshHome("antigravity");
  const result = install(home, "--tool", "antigravity");
  ran(result);
  assert.match(result.stdout, /no per-subagent effort/i);
  assert.doesNotMatch(readFileSync(join(home, ".gemini", "config", "agents", "arbiter.md"), "utf8"), /effort/);
});

// Added after AGC-S1's reviews (new tests; the AGC-R5 test above was widened to four tools).
test("AGC-S1 review: a relative --home still makes links that resolve", () => {
  const home = freshHome("relative");
  const result = spawnSync(process.execPath, [join(KIT, "install.mjs"), "--home", "relative", "--tool", "claude"], { cwd: scratch, encoding: "utf8", env: { ...process.env, HOME: home } });
  ran(result);
  assert.ok(existsSync(join(home, ".claude", "skills", SKILLS[0], "SKILL.md")));
  assert.equal(readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8"), readFileSync(join(KIT, "core", "AGENTS.md"), "utf8"));
});

test("AGC-S1 review: a tool's skills folder already linked to the shared skills is left alone, never made a self-link", () => {
  const home = freshHome("linked-folder");
  mkdirSync(join(home, ".agent-workflow", "skills"), { recursive: true });
  mkdirSync(join(home, ".claude"), { recursive: true });
  symlinkSync(join(home, ".agent-workflow", "skills"), join(home, ".claude", "skills"));
  ran(install(home, "--tool", "claude"));
  for (const skill of SKILLS) {
    assert.equal(lstatSync(join(home, ".agent-workflow", "skills", skill)).isDirectory(), true, `${skill} is still the real shared copy`);
    assert.ok(existsSync(join(home, ".claude", "skills", skill, "SKILL.md")));
  }
  assert.equal(existsSync(join(home, ".agent-workflow", "backups")), false);
  const before = snapshot(home);
  ran(install(home, "--tool", "claude"));
  assert.deepEqual(snapshot(home), before);
});

test("AGC-D7: a skill the kit no longer ships: its link and its shared copy are moved aside, the director's folder stays", () => {
  const home = freshHome("removed-skill");
  ran(install(home, "--tool", "claude"));
  mkdirSync(join(home, ".agent-workflow", "skills", "old"), { recursive: true });
  writeFileSync(join(home, ".agent-workflow", "skills", "old", "SKILL.md"), "old skill\n");
  appendFileSync(join(home, ".agent-workflow", "skills", ".kit-skills"), "old\n");
  symlinkSync(join(home, ".agent-workflow", "skills", "old"), join(home, ".claude", "skills", "old"));
  mkdirSync(join(home, ".agents", "skills"), { recursive: true });
  symlinkSync(join(home, ".agent-workflow", "skills", "old"), join(home, ".agents", "skills", "old"));
  mkdirSync(join(home, ".claude", "skills", "director"));
  const result = install(home, "--tool", "claude");
  ran(result);
  assert.equal(existsSync(join(home, ".claude", "skills", "old")), false);
  assert.equal(lstatSync(join(home, ".agents", "skills", "old"), { throwIfNoEntry: false }), undefined, "another tool's link too (not left dangling)");
  assert.equal(existsSync(join(home, ".agent-workflow", "skills", "old")), false);
  assert.ok(existsSync(join(home, ".claude", "skills", "director")));
  const [stamp] = readdirSync(join(home, ".agent-workflow", "backups"));
  assert.equal(readFileSync(join(home, ".agent-workflow", "backups", stamp, ".agent-workflow", "skills", "old", "SKILL.md"), "utf8"), "old skill\n");
  assert.match(readFileSync(join(home, ".agent-workflow", "backups", stamp, "moved.txt"), "utf8"), /skills\/old/);
});

test("AGC-S1 review: a dry run on an installed home says there is nothing to do", () => {
  const home = freshHome("nothing");
  ran(install(home, "--tool", "claude"));
  assert.match(install(home, "--tool", "claude", "--dry-run").stdout, /^Nothing to do\.$/m);
});

test("AGC-D7: the user's own skill in the shared folder is never moved, alone or through a linked tool folder", () => {
  for (const linked of [false, true]) {
    const home = freshHome(`own-skill-${linked}`);
    mkdirSync(join(home, ".agent-workflow", "skills", "mine"), { recursive: true });
    writeFileSync(join(home, ".agent-workflow", "skills", "mine", "SKILL.md"), "my skill\n");
    if (linked) {
      mkdirSync(join(home, ".claude"), { recursive: true });
      symlinkSync(join(home, ".agent-workflow", "skills"), join(home, ".claude", "skills"));
    } else {
      mkdirSync(join(home, ".claude", "skills"), { recursive: true });
      symlinkSync(join(home, ".agent-workflow", "skills", "mine"), join(home, ".claude", "skills", "mine"));
    }
    ran(install(home, "--tool", "claude"));
    ran(install(home, "--tool", "claude"));
    assert.equal(readFileSync(join(home, ".agent-workflow", "skills", "mine", "SKILL.md"), "utf8"), "my skill\n");
    assert.ok(existsSync(join(home, ".claude", "skills", "mine", "SKILL.md")));
    assert.equal(existsSync(join(home, ".agent-workflow", "backups")), false);
  }
});
