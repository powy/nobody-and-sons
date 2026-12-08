// The I/O of one project's move into its workspace (spec docs/specs/WS-workspaces.md, WS-R10, WS-S5a): what the plan
// needs, read from the filesystem without following links, and the three steps it adds (rename, copy, check).
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, renameSync, statfsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { FACTORY } from "./layout.mjs";
import { applyAction, isRoot, SECURE_PATH } from "./host.mjs";
import { IN_PROGRESS, projectMoves, treeDifferences } from "./move-workspace-plan.mjs";

const kindOf = (stat) => (stat.isSymbolicLink() ? "symlink" : stat.isDirectory() ? "dir" : stat.isFile() ? "file" : "other");

const lstatOrNull = (path) => {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

/** Every entry of a tree, the root as ".", from lstat: a link is an entry, never followed. */
export const walkTree = (root) => {
  const entry = (rel, stat) => ({ rel, kind: kindOf(stat), size: stat.size, uid: stat.uid, gid: stat.gid, mode: stat.mode });
  const walk = (rel) => {
    const path = rel === "." ? root : join(root, rel);
    const stat = lstatSync(path);
    const here = entry(rel, stat);
    if (!stat.isDirectory()) return [here];
    const children = readdirSync(path).sort().flatMap((name) => walk(rel === "." ? name : `${rel}/${name}`));
    return [here, ...children];
  };
  return walk(".");
};

/** The device of a path's nearest existing folder (the target's folder may not be made yet). */
const deviceOf = (path) => (existsSync(path) ? statSync(path).dev : deviceOf(dirname(path)));

/** git fsck of a mailbox: as factory through runuser when root (factory writes its config, root never reads it as git). */
const fsckAsFactory = (gitDir) =>
  isRoot()
    ? execFileSync("runuser", ["-u", FACTORY, "--", "git", "--git-dir", gitDir, "fsck", "--no-progress"], { cwd: "/", env: { PATH: SECURE_PATH, LANG: "C.UTF-8" }, stdio: ["ignore", "pipe", "pipe"] })
    : execFileSync("git", ["--git-dir", gitDir, "fsck", "--no-progress"], { stdio: ["ignore", "pipe", "pipe"] });

/** The bytes a tree's regular files hold (what a copy writes). */
const treeBytes = (root) => walkTree(root).filter((entry) => entry.kind === "file").reduce((sum, entry) => sum + entry.size, 0);

/** Bytes free for root on a path's nearest existing folder's filesystem. */
const freeBytes = (path) => (existsSync(path) ? Number(statfsSync(path).bfree * statfsSync(path).bsize) : freeBytes(dirname(path)));

/** A target counts as done only if it passes the copy's own checks: the tree's, and git fsck for a repository. */
const passes = (from, to, git, fsck) => {
  if (treeDifferences(walkTree(from), walkTree(to)).length) return false;
  if (!git) return true;
  try {
    fsck(to);
    return true;
  } catch {
    return false;
  }
};

/**
 * WS-R10: each move's facts for planMoves.
 * @param {{fsck?: (gitDir: string) => void}} [options] fsck: the repository check (tests run it as themselves)
 */
export const observeMoves = (config, project, { fsck = fsckAsFactory } = {}) =>
  Object.fromEntries(
    projectMoves(config, project).map(({ what, from, to, git }) => {
      const source = lstatOrNull(from);
      const target = lstatOrNull(to);
      const both = source?.isDirectory() && target?.isDirectory();
      return [
        what,
        {
          source: source ? { exists: true, kind: kindOf(source), dev: source.dev, bytes: source.isDirectory() ? treeBytes(from) : 0 } : { exists: false },
          target: target ? { exists: true, kind: kindOf(target) } : { exists: false },
          targetDev: deviceOf(dirname(to)),
          targetFree: freeBytes(dirname(to)),
          leftover: lstatOrNull(`${to}${IN_PROGRESS}`) !== null,
          matches: both ? passes(from, to, git, fsck) : null,
        },
      ];
    }),
  );

/**
 * WS-R10: applies one action of the move's plan; any other type goes to host.mjs.
 * @param {object} action
 * @param {{fsck?: (gitDir: string) => void}} [options] fsck: the repository check (tests run it as themselves)
 */
export const applyMoveAction = async (action, { fsck = fsckAsFactory } = {}) => {
  switch (action.type) {
    case "renamePath":
      // rename(2) replaces an empty folder silently: the target must still be missing.
      if (lstatOrNull(action.to)) throw new Error(`${action.to} appeared since the plan: nothing moved, run again`);
      try {
        return renameSync(action.from, action.to);
      } catch (error) {
        // A bind mount looks like one filesystem but isn't: nothing moved, nothing lost.
        if (error.code === "EXDEV") throw new Error(`${action.from} and ${action.to} are on different mounts (a bind mount?): nothing moved; move it by hand, or mount the target's filesystem directly, then run again`);
        throw error;
      }
    case "copyTree":
      return execFileSync("cp", ["-a", "--no-target-directory", "--", action.from, action.to], { stdio: ["ignore", "inherit", "inherit"] });
    case "checkCopy": {
      const differences = treeDifferences(walkTree(action.from), walkTree(action.to));
      if (differences.length) throw new Error(`the copy ${action.to} differs from ${action.from}: ${differences.slice(0, 10).join("; ")}${differences.length > 10 ? "; …" : ""} (left in place: remove it, then run again)`);
      if (action.git) fsck(action.to);
      return undefined;
    }
    default:
      return applyAction(action);
  }
};
