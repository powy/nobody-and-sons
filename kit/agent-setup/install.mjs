#!/usr/bin/env node
// install.mjs — installs the agent workflow for one coding tool.
// Usage: node install.mjs --tool <claude|codex|antigravity|vibe|generic> [--vm] [--dry-run] [--home <dir>]
// --vm (claude and codex only): the profile of a factory VM (AGC-R6): unattended instructions, and the tool's settings
//   files owned by the kit (replaced, the old one kept as .bak) instead of suggested.
//
// Always installs the shared core into ~/.agent-workflow/ (instructions source, conventions, rules, scripts, agent definitions),
// then the tool's own files: instructions, skills, review agents, hooks, permissions.
// - The instructions and skills live once in ~/.agent-workflow/; each tool's folder links to them (AGC-R1, spec
//   docs/specs/AGC-vm-agent-config.md). Anything in the way of a link is moved to ~/.agent-workflow/backups/<date>/,
//   never deleted. On Windows, folders are junctions and files are copied.
// - Other files owned by this package are replaced; if they differ from what's on disk, the old version is kept as <file>.bak-<date>.
// - Your own config files (settings.json, config.toml, hooks, permissions) are never overwritten: if one exists,
//   the suggested version is written next to it for you to merge. With --vm they are the kit's (owned), except what
//   Codex adds to its config.toml.
// - An owned file that is a link (a dotfiles manager's) is moved aside, never written through; files are written whole
//   (a temporary file renamed over), so a tool never reads half of one.
import { appendFileSync, chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { KIT_SKILLS_FILE, VM_PROFILE_MARK, kitTomlPresent, vmClaudeSettings, vmInstructions, agentFiles, allSkillsFolders, backupPath, crossDeviceMoves, desiredLinks, droppedSkills, kitSkillsText, linkAction, parseAgent, staleSkillLinks, uniquePath, FACTORY_NODE, withHookNode } from "./lib/install-plan.mjs";

const pkg = dirname(fileURLToPath(import.meta.url));
const core = join(pkg, "core");
const adapters = join(pkg, "adapters");

const args = process.argv.slice(2);
const argValue = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const tool = argValue("--tool");
const dryRun = args.includes("--dry-run");
const vm = args.includes("--vm");
// Absolute: a link's target is read from the link's own folder, so a relative home would make every link dangle.
const home = resolve(argValue("--home") ?? homedir());
const TOOLS = ["claude", "codex", "antigravity", "vibe", "generic"];
if (!TOOLS.includes(tool)) {
  console.error(`usage: node install.mjs --tool <${TOOLS.join("|")}> [--vm] [--dry-run] [--home <dir>]`);
  process.exit(1);
}
const VM_TOOLS = ["claude", "codex"];
if (vm && !VM_TOOLS.includes(tool)) {
  console.error(`--vm is for the tools a factory VM runs: ${VM_TOOLS.join(", ")} (AGC-R6), not ${tool}.`);
  process.exit(1);
}

const codexHome = resolve(process.env.CODEX_HOME && !argValue("--home") ? process.env.CODEX_HOME : join(home, ".codex"));
const vibeHome = resolve(process.env.VIBE_HOME && !argValue("--home") ? process.env.VIBE_HOME : join(home, ".vibe"));
const workflowHome = join(home, ".agent-workflow");
const dirs = { home, codexHome, vibeHome };

// UTC, to the second; a second run in the same second gets its own backup folder (uniquePath).
const now = new Date();
const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "-");
const backupStamp = basename(uniquePath(join(workflowHome, "backups", stamp), existsSync));
const report = { written: [], linked: [], backedUp: [], movedAside: [], suggested: [], unchanged: [], notes: [] };
const show = (path) => {
  const inside = relative(home, path);
  return inside && !inside.startsWith("..") && !inside.startsWith("/") && !/^[A-Za-z]:/.test(inside) ? `~/${inside.split("\\").join("/")}` : path;
};

const write = (path, content) => {
  if (dryRun) return;
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}`;
  try {
    writeFileSync(temporary, content);
    // A replaced file keeps its permissions (a private config stays private).
    const previous = statSync(path, { throwIfNoEntry: false });
    if (previous) chmodSync(temporary, previous.mode & 0o7777);
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
};
const isLink = (path) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

// A file this package owns: replace it, keeping a backup if it changed. `isCurrent` says whether what's there is
// already right (by default: the same text). A link in its place is moved aside first (AGC-R1).
const installOwned = (path, content, isCurrent = (text) => text === content) => {
  if (isLink(path)) moveAside(path);
  else if (existsSync(path)) {
    const current = readFileSync(path, "utf8");
    if (isCurrent(current)) return report.unchanged.push(show(path));
    const kept = uniquePath(`${path}.bak-${stamp}`, existsSync);
    if (!dryRun) copyFileSync(path, kept);
    report.backedUp.push(`${show(path)} → ${show(kept)}`);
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
  // Already suggested, as it is: nothing new to say (AGC-R8: the runs settle, the file stays the user's).
  if (existsSync(suggestion) && readFileSync(suggestion, "utf8") === content) return report.unchanged.push(`${show(path)}  (yours; the kit's suggestion already next to it)`);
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
// A path's real place: its folder's real path (links followed) plus its name; the nearest existing folder when missing.
const realPlace = (path) => {
  try {
    return join(realpathSync(dirname(path)), basename(path));
  } catch {
    return dirname(path) === path ? path : join(realPlace(dirname(path)), basename(path));
  }
};
const observe = (path, target) => {
  const samePlace = realPlace(path) === realPlace(target);
  try {
    const stat = lstatSync(path);
    const isLink = stat.isSymbolicLink();
    return { exists: true, isLink, linkTarget: isLink ? resolve(dirname(path), readlinkSync(path)) : undefined, samePlace };
  } catch {
    return { exists: false, samePlace };
  }
};
// The device a path is on: its own (lstat: a link to move stays where it is), or for a destination, where its nearest
// existing folder really is (stat: ~/.agent-workflow may itself be a link to another disk).
const deviceOf = (path, { follow = false } = {}) => {
  try {
    return (follow ? statSync(path) : lstatSync(path)).dev;
  } catch {
    return dirname(path) === path ? undefined : deviceOf(dirname(path), { follow: true });
  }
};

const backupRoot = join(workflowHome, "backups", backupStamp);
// A link found in an owned file's place isn't in the plan's cross-filesystem check (AGC-D8): if a rename can't move it,
// the same link is made in the backups folder, then the original link (never its target) is removed. Nothing is lost.
const moveOrRelink = (path, kept) => {
  try {
    renameSync(path, kept);
  } catch (error) {
    if (error.code !== "EXDEV" || !lstatSync(path).isSymbolicLink()) throw error;
    // Its target made absolute: a relative one (GNU Stow) would point nowhere from the backups folder.
    symlinkSync(resolve(dirname(path), readlinkSync(path)), kept);
    unlinkSync(path);
  }
};
const moveAside = (path) => {
  const kept = backupPath(home, path, backupStamp);
  report.movedAside.push(`${show(path)} → ${show(kept)}`);
  if (dryRun) return;
  mkdirSync(dirname(kept), { recursive: true });
  moveOrRelink(path, kept);
  // A record written as each move happens, so a run stopped halfway still says what it moved.
  appendFileSync(join(backupRoot, "moved.txt"), `${path} -> ${kept}\n`);
};

// The kit's own source for a shared file, for a Windows copy: never the installed copy, which a dry run hasn't written.
// AGC-R6: the shared instructions, in their VM form with --vm (read by every tool through its link).
const sharedAgents = join(workflowHome, "AGENTS.md");
const personalText = readFileSync(join(core, "AGENTS.md"), "utf8");
const vmText = vmInstructions(personalText, readFileSync(join(core, "vm", "unattended.md"), "utf8"));
const instructionsText = vm ? vmText : personalText;
const kitText = (shared) => (shared === sharedAgents ? instructionsText : readFileSync(shared, "utf8"));

// AGC-R6: a home with the VM profile keeps it: an install without --vm would bring back "stop and ask" to an
// unattended agent. Checked before anything is changed.
// AGC-D9: recognised by its mark, so instructions from an older kit count too.
if (!vm && existsSync(sharedAgents) && readFileSync(sharedAgents, "utf8").includes(VM_PROFILE_MARK)) {
  console.error(
    `This home has the factory VM profile (${show(sharedAgents)}): run the install with --vm (${VM_TOOLS.join(" or ")}). Nothing was changed.\n` +
      `To leave the profile (a personal machine installed with --vm by mistake): move ${show(sharedAgents)} aside, put back your settings from their .bak files, then install again without --vm.`,
  );
  process.exit(1);
}

const applyLink = (action) => {
  if (action.type === "unchanged") return report.unchanged.push(show(action.path));
  if (action.type === "moveAsideThenCopy") moveAside(action.path);
  if (action.type === "copy" || action.type === "moveAsideThenCopy") return installOwned(action.path, kitText(action.source));
  if (action.type === "moveAsideThenLink") moveAside(action.path);
  report.linked.push(`${show(action.path)} -> ${show(action.target)}`);
  if (dryRun) return;
  mkdirSync(dirname(action.path), { recursive: true });
  symlinkSync(action.target, action.path, action.linkType);
};

// AGC-D7: skills the kit installed before and no longer ships: their shared copies, and every tool's links to them.
// Only names on the kit's own list (~/.agent-workflow/skills/.kit-skills): the user's own skills are never moved.
const sharedSkills = join(workflowHome, "skills");
const readOrNull = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
const staleSkills = (skillNames) => {
  const dropped = droppedSkills(readOrNull(join(sharedSkills, KIT_SKILLS_FILE)), skillNames);
  if (dropped.length === 0) return [];
  const links = allSkillsFolders(dirs)
    .filter((folder) => existsSync(folder) && realPlace(join(folder, "x")) !== realPlace(join(sharedSkills, "x")))
    .flatMap((folder) => {
      const entries = readdirSync(folder, { withFileTypes: true })
        .filter((entry) => dropped.includes(entry.name))
        .map((entry) => {
          const isLink = entry.isSymbolicLink();
          return { name: entry.name, isLink, linkTarget: isLink ? resolve(folder, readlinkSync(join(folder, entry.name))) : undefined };
        });
      return staleSkillLinks(entries, sharedSkills, skillNames, process.platform).map((name) => join(folder, name));
    });
  const shared = dropped.map((name) => join(sharedSkills, name)).filter((path) => existsSync(path));
  return [...links, ...shared];
};

// --- Per-tool targets ---
const adapter = (...parts) => readFileSync(join(adapters, ...parts), "utf8");
const targets = {
  claude: {
    configs: [[join(home, ".claude", "settings.json"), adapter("claude", "settings.json")]],
    // AGC-R6: in a VM the settings are the kit's (owned), in their VM form.
    // AGC-D11: its hooks run by the factory's Node, never the PATH's.
    vmOwned: () => [[join(home, ".claude", "settings.json"), `${JSON.stringify(withHookNode(vmClaudeSettings(JSON.parse(adapter("claude", "settings.json"))), FACTORY_NODE), null, 2)}\n`]],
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
    // AGC-R6, AGC-Q8: in a VM, the kit's hooks and its interactive defaults, owned (Codex isn't run unattended,
    // except by general-review.sh, which leaves this configuration out: CUT-D27).
    // config.toml is current when its top level has the kit's settings: what Codex adds (trusted projects) stays.
    vmOwned: () => [
      [join(codexHome, "hooks.json"), `${JSON.stringify(withHookNode(JSON.parse(adapter("codex", "hooks.json")), FACTORY_NODE), null, 2)}\n`],
      [join(codexHome, "config.toml"), adapter("codex", "config-suggested.toml"), (text) => kitTomlPresent(text, adapter("codex", "config-suggested.toml"))],
    ],
    vmSteps: [
      "~/.codex/config.toml has the kit's approval policy and sandbox (its interactive defaults); a previous one is kept as .bak.",
      "Start Codex and trust the new hooks when asked: Codex skips hooks until they're reviewed.",
    ],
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
const skillNames = readdirSync(join(core, "skills"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

// Plan the links and what they move aside before changing anything (AGC-R1): a move a rename can't do (another
// filesystem) stops the run here, with nothing changed.
const linkActions = desiredLinks(tool, dirs, skillNames).map((desired) => linkAction(desired, observe(desired.path, desired.target), process.platform));
const stale = staleSkills(skillNames);
const moves = [...linkActions.filter((action) => action.type.startsWith("moveAside")).map((action) => action.path), ...stale];
const blocked = crossDeviceMoves(moves.map((path) => ({ path, fromDevice: deviceOf(path), toDevice: deviceOf(backupPath(home, path, backupStamp), { follow: true }) })));
if (blocked.length) {
  const list = blocked.map((move) => `  ${show(move.path)}`).join("\n");
  console.error(
    dryRun
      ? `[dry run] A real run would stop here, changing nothing: these would have to be moved aside into ${show(backupRoot)}, on another filesystem (a rename can't move them):\n${list}`
      : `Nothing changed: these must be moved aside into ${show(backupRoot)}, which is on another filesystem (a rename can't move them):\n${list}\nMove them yourself (or point ~/.agent-workflow at the same filesystem), then run again.`,
  );
  process.exit(1);
}

const printReport = () => {
  const section = (title, items) => items.length && console.log(`\n${title} (${items.length}):\n${items.map((i) => `  ${i}`).join("\n")}`);
  console.log(`${dryRun ? "[dry run] " : ""}agent-workflow for ${tool}${vm ? " (factory VM profile)" : ""}, home ${home}`);
  section(dryRun ? "Would write" : "Written", report.written);
  section(dryRun ? "Would move aside (kept, never deleted)" : "Moved aside (kept, never deleted)", report.movedAside);
  section(dryRun ? "Would link" : "Linked", report.linked);
  section(dryRun ? "Would keep previous versions" : "Previous versions kept", report.backedUp);
  section(dryRun ? "Would write a suggestion next to your config, to merge by hand" : "Your config exists: suggestion written next to it, merge by hand", report.suggested);
  section("Already up to date", report.unchanged);
  section("Notes", report.notes);
  const changes = report.written.length + report.movedAside.length + report.linked.length + report.backedUp.length + report.suggested.length;
  if (changes === 0) console.log("\nNothing to do.");
  if (report.movedAside.length)
    console.log(`\nTo restore something moved aside: remove the link in its place, then move it back from ${show(backupRoot)} (list in moved.txt there).`);
};

try {
  // Shared core
  // AGC-R6: in a VM, the shared instructions are the unattended ones (read by every tool through its link).
  installOwned(sharedAgents, instructionsText);
  for (const file of ["conventions.md", "workflow-rules.md"]) installOwned(join(workflowHome, file), readFileSync(join(core, file), "utf8"));
  installOwned(join(workflowHome, "templates", "project-personal-notes.md"), readFileSync(join(core, "project-personal-notes.md"), "utf8"));
  copyTreeOwned(join(core, "bin"), join(workflowHome, "bin"));
  copyTreeOwned(join(core, "agents"), join(workflowHome, "agents"));
  copyTreeOwned(join(core, "skills"), sharedSkills);
  installConfig(join(workflowHome, "config.json"), readFileSync(join(core, "config.json"), "utf8"));
  if (!dryRun) for (const dir of ["logs", "projects", "archive"]) mkdirSync(join(workflowHome, dir), { recursive: true });

  // Tool: links to the shared instructions and skills, then the agents in the tool's format (AGC-R1, AGC-R2).
  for (const path of stale) moveAside(path);
  for (const action of linkActions) applyLink(action);
  // AGC-R4: said once per install, whatever the agents declare.
  if (tool === "antigravity") report.notes.push("Antigravity has no per-subagent effort: its agents get only their model tier (antigravity-model)");
  for (const file of readdirSync(join(core, "agents")).filter((f) => f.endsWith(".md"))) {
    const { files, notes } = agentFiles(tool, parseAgent(readFileSync(join(core, "agents", file), "utf8")), dirs);
    for (const [path, content] of files) installOwned(path, content);
    report.notes.push(...notes);
  }
  for (const [path, content] of t.owned) installOwned(path, content);
  if (vm) for (const [path, content, isCurrent] of t.vmOwned()) installOwned(path, content, isCurrent);
  else for (const [path, content] of t.configs) installConfig(path, content);
  // AGC-D7: the list of what the kit installed, written last: a run stopped earlier keeps the old list, so the next run
  // still finds the skills it was dropping.
  installOwned(join(sharedSkills, KIT_SKILLS_FILE), kitSkillsText(skillNames));
} catch (error) {
  printReport();
  console.error(
    dryRun
      ? `\n[dry run] Stopped while planning: ${error.message}\nNothing was changed.`
      : `\nStopped: ${error.message}\nWhat is listed above was done; anything moved aside is in ${show(backupRoot)} (moved.txt).`,
  );
  process.exit(1);
}

// --- Report ---
printReport();
const venvReady = existsSync(join(workflowHome, "venv"));
const common = venvReady ? [] : ["Create the shared Python venv once: python3 -m venv ~/.agent-workflow/venv (Windows: py -m venv %USERPROFILE%\\.agent-workflow\\venv). To use another path, set sharedVenv in ~/.agent-workflow/config.json."];
const linkedNote = tool === "generic" ? [] : ["Your tool's instructions file now links to ~/.agent-workflow/AGENTS.md (Windows: a copy): an edit through it (a tool's memory command) changes every tool's instructions, and the next install puts the kit's version back (yours kept as .bak). Keep personal additions elsewhere (personal project notes). If a dotfiles manager writes that file, it will put a file back each time: let it stop managing it."];
console.log(`\nNext steps:\n${[...common, ...linkedNote, ...(vm && t.vmSteps ? t.vmSteps : t.steps)].map((step) => `  - ${step}`).join("\n")}`);
