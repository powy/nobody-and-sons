// The clean copy a full check runs in (spec docs/specs/CHK-full-checks.md, CHK-R4): I/O.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { git } from "./git.mjs";

/** The folder of a clean copy, one per checkout and name. */
export const cleanCopyFolder = (checkout, name) => join(tmpdir(), `nbs-full-check-${createHash("sha256").update(checkout).digest("hex").slice(0, 8)}-${name}`);

/**
 * DIR-R16: the Compose project name of a copy's check. Compose takes the folder's own name by default, `tip` for every
 * copy: two checks at once would share their containers.
 */
export const composeProjectOf = (path) => basename(dirname(path)).toLowerCase().replace(/[^a-z0-9_-]/g, "-");

/** What a check in the copy adds to its environment: its own Compose project, only where several builders are asked. */
export const copyEnvironment = ({ maxConcurrentTasks }, path) => (maxConcurrentTasks > 1 ? { COMPOSE_PROJECT_NAME: composeProjectOf(path) } : {});

/**
 * CHK-R4: a detached worktree of `tip`, in a folder named from the checkout and `name` (the task, or the session's own), so
 * that one a killed run left is found and removed by the next check of that name: { path } or { problem }. Never throws.
 */
export const cleanCopy = (checkout, tip, name) => {
  const folder = cleanCopyFolder(checkout, name);
  try {
    dropCleanCopy(checkout, join(folder, "tip"));
    mkdirSync(folder, { recursive: true });
    const path = join(folder, "tip");
    const added = git(checkout, "worktree", "add", "-q", "--detach", path, tip);
    if (added.status === 0) return { path };
    dropCleanCopy(checkout, path);
    return { problem: added.err || `git worktree add exited with ${added.status ?? "no status (a timeout or a signal)"}` };
  } catch (error) {
    return { problem: error.message };
  }
};

/**
 * CHK-D7: the copy back at `tip` for a second run: its HEAD, its tracked files, and the untracked ones removed. Files git
 * ignores (dependencies, built output) stay. Null when done, else why not. Never throws.
 */
export const restoreCopy = (path, tip) => {
  // Without its .git, git would act on a repo above the copy, if there is one.
  if (!existsSync(join(path, ".git"))) return "the copy is no longer a git worktree";
  for (const args of [["checkout", "-q", "--force", "--detach", tip], ["clean", "-ffdq"]]) {
    const run = git(path, ...args);
    if (run.status !== 0) return `git ${args[0]}: ${run.err || `exited with ${run.status ?? "no status (a timeout or a signal)"}`}`;
  }
  return null;
};

/** CHK-R4: the clean copy removed, whatever the check left in it (ignored files, built output), and its record pruned. Never throws. */
export const dropCleanCopy = (checkout, path) => {
  git(checkout, "worktree", "remove", "--force", path);
  try {
    rmSync(dirname(path), { recursive: true, force: true });
  } catch (error) {
    console.log(`the full check's copy ${dirname(path)} is kept: ${error.message}`);
  }
  git(checkout, "worktree", "prune");
};
