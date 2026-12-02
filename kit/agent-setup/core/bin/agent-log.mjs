#!/usr/bin/env node
// agent-log — append a decision/assumption entry to a personal, out-of-repo log.
// Usage: node agent-log.mjs <decision|assumption|user-decision> "<what> — Why: ... Alternatives: ... If wrong: ..."
// Log location: ${AGENT_LOG_DIR:-~/.agent-workflow/logs}/<repo>/<date>_<branch>[_<role>].md
// Works on Linux, macOS and Windows (needs Node and git on PATH).
import { appendFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { repoName } from "./repo-name.mjs";

const [type, ...rest] = process.argv.slice(2);
if (!["decision", "assumption", "user-decision", "blocked"].includes(type) || rest.length === 0) {
  console.error('usage: agent-log <decision|assumption|user-decision|blocked> "<text>"');
  process.exit(1);
}

const git = (...args) => {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
};

const repo = repoName(); // the same for every checkout of the repo (worktrees included)
const branch = (git("rev-parse", "--abbrev-ref", "HEAD") ?? "no-branch").replace(/[\\/]/g, "-");
const role = process.env.AGENT_ROLE ? `_${process.env.AGENT_ROLE}` : "";

const pad = (n) => String(n).padStart(2, "0");
const now = new Date();
const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;

const dir = join(process.env.AGENT_LOG_DIR ?? join(homedir(), ".agent-workflow", "logs"), repo);
mkdirSync(dir, { recursive: true });
const file = join(dir, `${date}_${branch}${role}.md`);

// One small append call: safe even if several agents share the file.
appendFileSync(file, `- ${date} ${time} [${type}] ${rest.join(" ")}\n`);
console.log(file);
