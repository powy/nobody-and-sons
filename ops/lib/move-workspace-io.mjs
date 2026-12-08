// The I/O of one project's move into its workspace (spec docs/specs/WS-workspaces.md, WS-R10, WS-S5a): what the plan
// needs, read from the filesystem without following links, and the three steps it adds (rename, copy, check).
import { existsSync, lstatSync, readdirSync, renameSync, statfsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { usesWorkspaces } from "./layout.mjs";
import { applyAction, isRoot, run, runAsFactory } from "./host.mjs";
import { IN_PROGRESS, projectMoves, treeDifferences } from "./move-workspace-plan.mjs";

const kindOf = (stat) => (stat.isSymbolicLink() ? "symlink" : stat.isDirectory() ? "dir" : stat.isFile() ? "file" : "other");

const UNREADABLE = Symbol("unreadable");

const lstatOrNull = (path) => {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    if (error.code === "EACCES") return UNREADABLE;
    throw error;
  }
};

const observed = (stat, extra = () => ({})) => (stat === UNREADABLE ? { unreadable: true } : stat ? { exists: true, kind: kindOf(stat), ...extra(stat) } : { exists: false });

/** Every entry of a tree, the root as ".", from lstat: a link is an entry, never followed. */
export const walkTree = (root) => {
  const entry = (rel, stat) => ({ rel, kind: kindOf(stat), size: stat.size, blocks: stat.blocks, uid: stat.uid, gid: stat.gid, mode: stat.mode });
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

/** git fsck of a mailbox, as factory (runAsFactory: its HOME, no prompt), its output captured, dangling objects ignored. */
const fsckAsFactory = (gitDir) => runAsFactory("git", ["--git-dir", gitDir, "fsck", "--no-progress", "--no-dangling"], { capture: true, quiet: true });

/** Whether a path is a folder itself (lstat: a link to one is not). */
const isFolder = (path) => {
  const stat = lstatOrNull(path);
  return Boolean(stat && stat !== UNREADABLE && stat.isDirectory());
};

/** The tree's bytes, or null when part of it can't be read (the source then counts as unreadable: the plan stops). */
const treeBytesOrNull = (root) => {
  try {
    return treeBytes(root);
  } catch (error) {
    if (error.code === "EACCES") return null;
    throw error;
  }
};

/** The source's facts: unreadable when its root or any entry below can't be read without root. */
const observeSource = (path, stat) => {
  if (!stat || stat === UNREADABLE || !stat.isDirectory()) return observed(stat, (found) => ({ dev: found.dev, bytes: 0 }));
  const bytes = treeBytesOrNull(path);
  return bytes === null ? { unreadable: true } : { exists: true, kind: "dir", dev: stat.dev, bytes };
};

/** The bytes a tree's entries take on disk, folders included (what a copy uses, small files rounded up to a block). */
const treeBytes = (root) => walkTree(root).reduce((sum, entry) => sum + entry.blocks * 512, 0);

/** Bytes free for root on a path's nearest existing folder's filesystem. */
const freeBytes = (path) => {
  if (!existsSync(path)) return freeBytes(dirname(path));
  const stats = statfsSync(path);
  // bavail: what non-root processes may use (root's reserve is left to factory and the user).
  return Number(stats.bavail * stats.bsize);
};

/** A target counts as done only if it passes the copy's own checks: the tree's, and git fsck for a repository. */
const passes = (from, to, git, fsck) => {
  let differences;
  try {
    differences = treeDifferences(walkTree(from), walkTree(to));
  } catch (error) {
    if (error.code === "EACCES") return "unknown";
    throw error;
  }
  if (differences.length) return false;
  if (!git) return true;
  // Never git as another account on factory's repository: without root, the match is left unchecked.
  if (fsck === null) return "unknown";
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
export const observeMoves = (config, project, { fsck = isRoot() ? fsckAsFactory : null } = {}) =>
  !usesWorkspaces(config) ? {} : Object.fromEntries(
    projectMoves(config, project).map(({ what, from, to, git }) => {
      const source = lstatOrNull(from);
      const target = lstatOrNull(to);
      const isDir = (stat) => stat && stat !== UNREADABLE && stat.isDirectory();
      const both = isDir(source) && isDir(target);
      return [
        what,
        {
          source: observeSource(from, source),
          target: observed(target),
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
    case "renamePath": {
      // rename(2) replaces an empty folder silently: the target must still be missing; the source still a folder.
      if (lstatOrNull(action.to)) throw new Error(`${action.to} appeared since the plan: nothing moved, run again`);
      if (!isFolder(action.from)) throw new Error(`${action.from} is not a folder (a link?) since the plan: nothing moved`);
      try {
        renameSync(action.from, action.to);
      } catch (error) {
        // A bind mount looks like one filesystem but isn't: nothing moved, nothing lost.
        if (error.code === "EXDEV") throw new Error(`${action.from} and ${action.to} are on different mounts (a bind mount?): nothing moved; move it by hand, or mount the target's filesystem directly, then run again`);
        throw error;
      }
      if (!isFolder(action.to)) throw new Error(`${action.to} is not a folder after the move: check it by hand`);
      return undefined;
    }
    case "copyTree":
      if (!isFolder(action.from)) throw new Error(`${action.from} is not a folder (a link?) since the plan: nothing copied`);
      return run("cp", ["-a", "--no-target-directory", "--", action.from, action.to]);
    case "checkCopy": {
      if (!isFolder(action.from) || !isFolder(action.to)) throw new Error(`${action.from} or ${action.to} is not a folder (a link?): the copy is not checked; remove ${action.to}, then run again`);
      const differences = treeDifferences(walkTree(action.from), walkTree(action.to));
      if (differences.length) throw new Error(`the copy ${action.to} differs from ${action.from}: ${differences.slice(0, 10).join("; ")}${differences.length > 10 ? "; …" : ""} (left in place: remove it, then run again)`);
      if (action.git) fsck(action.to);
      return undefined;
    }
    default:
      return applyAction(action);
  }
};
