// repo-name — the name of the repo a folder belongs to: the folder the agent logs go in (~/.agent-workflow/logs/<repo>/).
// The same for every checkout of a repo (main checkout, worktrees, a clone in a folder with another name).
import { execFileSync } from "node:child_process";
import { basename, resolve } from "node:path";

const segments = (path) => path.split(/[/\\:]/).filter(Boolean);
const withoutGitSuffix = (name) => name.replace(/\.git$/, "");

/**
 * Pure: decide the repo name from what git reports.
 * Order: origin's last path segment, then the main checkout's folder (from the common git dir), then cwd's folder.
 * @param {{originUrl: string|null, commonDir: string|null, cwd: string}} facts
 *   originUrl: `remote.origin.url`, or null; commonDir: absolute `--git-common-dir`, or null outside a repo
 * @returns {string}
 */
export const repoNameFrom = ({ originUrl, commonDir, cwd }) => {
  const fromOrigin = originUrl ? withoutGitSuffix(segments(originUrl).at(-1) ?? "") : "";
  if (fromOrigin) return fromOrigin;
  if (commonDir) {
    const parts = segments(commonDir);
    // `<main checkout>/.git` for a normal repo, `<name>.git` for a bare one.
    const fromCommonDir = parts.at(-1) === ".git" ? parts.at(-2) : withoutGitSuffix(parts.at(-1) ?? "");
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
export const repoName = (cwd = process.cwd()) => {
  const commonDir = git(cwd, "rev-parse", "--git-common-dir"); // may be relative to cwd
  return repoNameFrom({
    originUrl: commonDir ? git(cwd, "config", "--get", "remote.origin.url") : null,
    commonDir: commonDir ? resolve(cwd, commonDir) : null,
    cwd,
  });
};
