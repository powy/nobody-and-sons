#!/usr/bin/env node
// repo-name — the name of the repo a folder belongs to: the folder the agent logs go in (~/.agent-workflow/logs/<repo>/).
// The same for every checkout of a repo (main checkout, worktrees, a clone in a folder with another name).
// Usage: node repo-name.mjs   → prints the current folder's repo name. Also imported by agent-log and session-log.
import { execFileSync } from "node:child_process";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const segments = (path) => path.split(/[/\\:]/).filter(Boolean);
const withoutGitSuffix = (name) => name.replace(/\.git$/, "");
// `.` or `..` would make the log folder escape ~/.agent-workflow/logs: treat them as no name.
const usable = (name) => (name && name !== "." && name !== ".." ? name : "");

/**
 * Pure: decide the repo name from what git reports.
 * Order: origin's last path segment, then the main checkout's folder (from the common git dir), then cwd's folder.
 * @param {{originUrl: string|null, commonDir: string|null, cwd: string}} facts
 *   originUrl: `remote.origin.url`, or null; commonDir: absolute `--git-common-dir`, or null outside a repo
 * @returns {string}
 */
export const repoNameFrom = ({ originUrl, commonDir, cwd }) => {
  const fromOrigin = originUrl ? usable(withoutGitSuffix(segments(originUrl).at(-1) ?? "")) : "";
  if (fromOrigin) return fromOrigin;
  if (commonDir) {
    const parts = segments(commonDir);
    // `<main checkout>/.git` for a normal repo, `<name>.git` for a bare one.
    const fromCommonDir = usable(parts.at(-1) === ".git" ? parts.at(-2) : withoutGitSuffix(parts.at(-1) ?? ""));
    if (fromCommonDir) return fromCommonDir;
  }
  return basename(cwd);
};

const git = (cwd, ...args) => {
  try {
    const out = execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out || null;
  } catch {
    return null;
  }
};

/**
 * Ask git about `cwd` and name its repo.
 * @param {string} [cwd]
 * @returns {string}
 */
export const repoName = (cwd) => {
  const dir = cwd || process.cwd(); // hooks may send an empty cwd
  const commonDir = git(dir, "rev-parse", "--git-common-dir"); // may be relative to dir
  return repoNameFrom({
    originUrl: commonDir ? git(dir, "config", "--get", "remote.origin.url") : null,
    commonDir: commonDir ? resolve(dir, commonDir) : null,
    cwd: dir,
  });
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(repoName());
