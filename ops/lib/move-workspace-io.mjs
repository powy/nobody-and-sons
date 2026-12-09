// The I/O of one project's move into its workspace (spec docs/specs/WS-workspaces.md, WS-R10, WS-S5a): what the plan
// needs, read from the filesystem without following links, and the three steps it adds (rename, copy, check).
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, readdirSync, renameSync, statfsSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { usesWorkspaces } from "./layout.mjs";
import { applyAction, isRoot, runAsFactory, SECURE_PATH, walkTo } from "./host.mjs";
import { IN_PROGRESS, projectMoves, stagingPath, treeDifferences } from "./move-workspace-plan.mjs";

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
 * WS-R10, LAY-R8: each move's facts for planMoves, the old paths under --from's root (nothing without it).
 * @param {{fsck?: (gitDir: string) => void, from?: string}} [options] fsck: the repository check (tests run it as themselves)
 */
export const observeMoves = (config, project, { fsck = isRoot() ? fsckAsFactory : null, from } = {}) =>
  !usesWorkspaces(config) || !from
    ? {}
    : Object.fromEntries(projectMoves(config, project, from).map((move) => [move.what, observeMove(move, { fsck, staging: stagingPath(config, project, move.what) })]));

/**
 * WS-R10, LAY-R8: one move's facts for planTreeMove, from lstat (never following the move's own paths).
 * @param {{from: string, to: string, git: boolean}} move
 * @param {{fsck: ((gitDir: string) => void) | null, staging?: string, owner?: number}} options staging: where the copy is
 *   staged (LAY-D10; <target>.nbs-new by default); owner: the user's uid, for the user's own moves (review of LAY-S5c,
 *   S3): a copy across filesystems names the first entry not theirs (source.foreign), which cp -a can't keep
 */
export const observeMove = ({ from, to, git }, { fsck, staging = `${to}${IN_PROGRESS}`, owner }) => {
  const source = lstatOrNull(from);
  const target = lstatOrNull(to);
  const isDir = (stat) => stat && stat !== UNREADABLE && stat.isDirectory();
  const both = isDir(source) && isDir(target);
  const targetDev = deviceOf(dirname(to));
  const sourceFacts = observeSource(from, source);
  const copied = owner !== undefined && sourceFacts.exists && sourceFacts.kind === "dir" && sourceFacts.dev !== targetDev;
  return {
    source: copied ? { ...sourceFacts, foreign: foreignEntry(from, owner) } : sourceFacts,
    target: observed(target),
    targetDev,
    targetFree: freeBytes(dirname(to)),
    // Re-review of LAY-S5a (3): unseen (a dry run as the user, root's 700 folder) is not a leftover.
    leftover: stagedState(lstatOrNull(staging)),
    stagingDev: deviceOf(dirname(staging)),
    matches: both ? passes(from, to, git, fsck) : null,
  };
};

/** The first entry of a tree not owned by uid (its path), or null. */
const foreignEntry = (root, uid) => {
  const entry = walkTree(root).find((found) => found.uid !== uid);
  return entry ? (entry.rel === "." ? root : join(root, entry.rel)) : null;
};

/** A staged copy's state: true when there, false when not, "unreadable" when it can't be seen. */
const stagedState = (stat) => (stat === UNREADABLE ? "unreadable" : stat !== null);

/**
 * LAY-R3: an action's paths opened through their walks (no link followed from the root on the way), each as
 * /proc/self/fd/<fd>/<name>; the descriptors closed after, whatever happens. Errors name the real paths.
 */
const throughWalks = async (action, body) => {
  const opened = [];
  try {
    const target = action.walkFrom === undefined ? null : walkTo(action.walkFrom, action.to);
    if (target) opened.push(target);
    const source = action.sourceWalkFrom === undefined ? null : walkTo(action.sourceWalkFrom, action.from);
    if (source) opened.push(source);
    try {
      return await body({ from: source?.path ?? action.from, to: target?.path ?? action.to, source, target });
    } catch (error) {
      const real = [[source?.path, action.from], [target?.path, action.to]].reduce((text, [through, path]) => (through ? text.split(through).join(path) : text), String(error.message));
      throw new Error(real);
    }
  } finally {
    for (const walked of opened) closeSync(walked.descriptor);
  }
};

/**
 * cp -a, the source through its walked folder (the child gets the descriptor as its fd 3: it can't use this process's);
 * the target by its path (the staging folder, root's or the user's own, never walked).
 */
const copyThrough = (action, { source }) => {
  const from = source ? `/proc/self/fd/3/${basename(action.from)}` : action.from;
  const fds = source ? [source.descriptor] : [];
  const result = spawnSync("cp", ["-a", "--no-target-directory", "--", from, action.to], { stdio: ["ignore", "inherit", "pipe", ...fds], encoding: "utf8", env: { PATH: SECURE_PATH, LANG: "C.UTF-8" } });
  if (result.status !== 0) throw new Error(`cp -a ${action.from} ${action.to} failed: ${(result.stderr || result.error?.message || "").trim()}`);
};

/**
 * WS-R10: applies one action of the move's plan; any other type goes to host.mjs. LAY-R3: walkFrom (the target's
 * root) and sourceWalkFrom (the source's) are walked, never following a link on the way.
 * @param {object} action
 * @param {{fsck?: (gitDir: string) => void}} [options] fsck: the repository check (tests run it as themselves; by its
 *   real path: it runs in another process)
 */
export const applyMoveAction = async (action, { fsck = fsckAsFactory } = {}) => {
  switch (action.type) {
    case "renamePath":
      return throughWalks(action, ({ from, to }) => {
        // rename(2) replaces an empty folder silently: the target must still be missing; the source still a folder.
        if (lstatOrNull(to)) throw new Error(`${action.to} appeared since the plan: nothing moved, run again`);
        if (!isFolder(from)) throw new Error(`${action.from} is not a folder (a link?) since the plan: nothing moved`);
        try {
          renameSync(from, to);
        } catch (error) {
          // A bind mount looks like one filesystem but isn't: nothing moved, nothing lost.
          if (error.code === "EXDEV") throw new Error(`${action.from} and ${action.to} are on different mounts (a bind mount?): nothing moved; move it by hand, or mount the target's filesystem directly, then run again`);
          throw error;
        }
        if (!isFolder(to)) throw new Error(`${action.to} is not a folder after the move: check it by hand`);
        return undefined;
      });
    case "copyTree":
      // LAY-D10: never into a target there already (cp -a would merge into it, following its links).
      if (action.walkFrom !== undefined) throw new Error(`${action.to}: a copy is staged, never made in a walked folder: refused (a plan error)`);
      return throughWalks(action, (paths) => {
        if (lstatOrNull(action.to) !== null) throw new Error(`${action.to} exists already (appeared since the plan): nothing copied; remove it, then run again`);
        if (!isFolder(paths.from)) throw new Error(`${action.from} is not a folder (a link?) since the plan: nothing copied`);
        return copyThrough(action, paths);
      });
    case "checkCopy":
      return throughWalks(action, ({ from, to }) => {
        if (!isFolder(from) || !isFolder(to)) throw new Error(`${action.from} or ${action.to} is not a folder (a link?): the copy is not checked; remove ${action.to}, then run again`);
        const differences = treeDifferences(walkTree(from), walkTree(to));
        if (differences.length) throw new Error(`the copy ${action.to} differs from ${action.from}: ${differences.slice(0, 10).join("; ")}${differences.length > 10 ? "; …" : ""} (left in place: remove it, then run again)`);
        if (action.git) fsck(action.to);
        return undefined;
      });
    case "fsckCopy":
      // Re-review of LAY-S5a (1): factory's own step, by the real path (another process), once root's check is done.
      return fsck(action.path);
    default:
      return applyAction(action);
  }
};
