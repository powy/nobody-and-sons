// The I/O of the move of the user's checkouts into their workspaces under projects/ (spec docs/specs/LAY-layout.md,
// LAY-R8, LAY-Q5, LAY-S5c): what planCheckoutMoves needs, read as the user, and its steps, applied as the user.
import { spawnSync } from "node:child_process";
import { accessSync, closeSync, constants, existsSync, lstatSync, openSync, readdirSync, readFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkoutPath, movedFromRecord, workspacePaths } from "./layout.mjs";
import { readRecordText } from "./moved-record-io.ts";
import { applyMoveAction, observeMove } from "./move-workspace-io.mjs";
import { applyUserStateAction } from "./user-state-move-io.ts";

type Config = { root: string; layout?: string; projects: Array<{ name: string }> };
type Action = Record<string, unknown>;

/** git as the user, in a folder: its output, or null when it fails. */
const gitIn = (cwd: string, args: string[]): string | null => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return result.status === 0 ? result.stdout : null;
};

/** The copy's repository check, as the user: git fsck of the checkout (dangling objects ignored). */
const fsckCheckout = (dir: string): void => {
  const result = spawnSync("git", ["fsck", "--no-progress", "--no-dangling"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.status !== 0) throw new Error(`git fsck failed in ${dir}: ${(result.stderr || result.stdout).trim()}`);
};

/** A path as lstat sees it: {exists: false}, or its kind (a link is a "symlink", never followed). */
const observeFolder = (path: string): { exists: boolean; kind?: string } => {
  try {
    const stat = lstatSync(path);
    return { exists: true, kind: stat.isSymbolicLink() ? "symlink" : stat.isDirectory() ? "dir" : "other" };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { exists: false };
    throw error;
  }
};

/** What a checkout's .git is: a folder (the main checkout), a file (a linked worktree or a submodule), or none. */
const gitKind = (checkout: string): string => {
  const found = observeFolder(join(checkout, ".git"));
  return !found.exists ? "none" : found.kind === "dir" ? "main" : found.kind === "other" ? "linked" : "none";
};

const readOrNull = (path: string): string | null => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

/** The checkout a worktree's .git file names (gitdir: <checkout>/.git/worktrees/<id>), or null. */
const pointsOf = (worktree: string, id: string): string | null => {
  const text = readOrNull(join(worktree, ".git"));
  const match = text?.match(/^gitdir: (.*)$/m);
  const suffix = `/.git/worktrees/${id}`;
  return match && match[1].endsWith(suffix) ? match[1].slice(0, -suffix.length) : null;
};

const writable = (path: string): boolean => {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/** LAY-D19: the checkout's worktrees, from its .git/worktrees/<id>/; a nested one recorded at the old place is looked for at its new one. */
const observeWorktrees = (holder: string, old: string, target: string) => {
  const records = join(holder, ".git", "worktrees");
  if (!existsSync(records)) return [];
  return readdirSync(records).sort().flatMap((id) => {
    const gitdir = readOrNull(join(records, id, "gitdir"));
    if (gitdir === null) return [];
    const recordedPath = dirname(gitdir.trim());
    const path = holder === target && (recordedPath === old || recordedPath.startsWith(`${old}/`)) ? `${target}${recordedPath.slice(old.length)}` : recordedPath;
    const there = observeFolder(path);
    const exists = there.exists === true && there.kind === "dir";
    const status = exists ? gitIn(path, ["status", "--porcelain"]) : null;
    return [{
      id,
      path,
      exists,
      writable: exists && writable(join(path, ".git")),
      locked: existsSync(join(records, id, "locked")),
      dirty: status === null ? ("unknown" as const) : status.trim() !== "",
      points: exists ? pointsOf(path, id) : null,
      backlink: recordedPath,
    }];
  });
};

/** LAY-D20 (review m5): the checkout's own config values naming a path under the old place. */
const observeConfigPaths = (holder: string, old: string): Array<{ key: string; value: string }> => {
  const listed = gitIn(holder, ["config", "--file", join(holder, ".git", "config"), "--list"]) ?? "";
  return listed
    .split("\n")
    .filter((line) => line.includes("="))
    .map((line) => ({ key: line.slice(0, line.indexOf("=")), value: line.slice(line.indexOf("=") + 1) }))
    .filter(({ value }) => value === old || value.includes(`${old}/`));
};

/** LAY-R8, LAY-S5c: one checkout's facts (move-workspace's move facts, its workspace, its worktrees, its config). */
const observeCheckout = (config: Config, project: string, old: string) => {
  const target = checkoutPath(config, project) as string;
  const ws = workspacePaths(config, project) as { workspace: string; worktrees: string };
  const move = observeMove({ from: old, to: target, git: true }, { fsck: fsckCheckout }) as Record<string, any> & { source: { exists: boolean; kind?: string }; target: { exists: boolean; kind?: string } };
  const source = move.source.exists ? { ...move.source, git: gitKind(old) } : move.source;
  const targetIsCheckout = move.target.exists && move.target.kind === "dir" && gitKind(target) === "main";
  const holder = targetIsCheckout ? target : source.exists && source.kind === "dir" ? old : null;
  return {
    ...move,
    source,
    workspace: observeFolder(ws.workspace),
    worktreesFolder: observeFolder(ws.worktrees),
    worktrees: holder ? observeWorktrees(holder, old, target) : [],
    configPaths: holder ? observeConfigPaths(holder, old) : [],
  };
};

/** LAY-R8, LAY-S5c: the facts planCheckoutMoves needs, read as the user (every project's target; the named ones in full). */
export const observeCheckouts = (config: Config, from: string | undefined, checkouts: Record<string, string>) =>
  config.layout !== "split"
    ? { from, record: null, checkouts, observed: {} }
    : {
        from,
        record: readRecordText(movedFromRecord(config) as string),
        checkouts,
        observed: Object.fromEntries(
          config.projects.map((project) => [
            project.name,
            project.name in checkouts ? observeCheckout(config, project.name, checkouts[project.name]) : { target: observeFolder(checkoutPath(config, project.name) as string) },
          ]),
        ),
      };

/** Writes a file of the user's in place, never through a link (O_NOFOLLOW), only if it is there already. */
const rewriteInPlace = (path: string, content: string): void => {
  const descriptor = openSync(path, constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW);
  try {
    writeSync(descriptor, content);
  } finally {
    closeSync(descriptor);
  }
};

/** LAY-R8, LAY-S5c: applies one action of the plan, as the user. */
export const applyCheckoutAction = async (action: Action): Promise<unknown> => {
  switch (action.type) {
    case "makeUserDir":
    case "writeUserFile":
      return applyUserStateAction(action);
    case "relinkWorktrees": {
      // LAY-D20: the checkout's record of each nested worktree first, then its .git file: a rerun finds the .git file
      // still naming the old place and does both again (git's repair, run from a copy, would rewrite the old copy's).
      const checkout = action.checkout as string;
      for (const worktree of action.worktrees as Array<{ id: string; path: string }>) {
        rewriteInPlace(join(checkout, ".git", "worktrees", worktree.id, "gitdir"), `${worktree.path}/.git\n`);
        rewriteInPlace(join(worktree.path, ".git"), `gitdir: ${checkout}/.git/worktrees/${worktree.id}\n`);
      }
      return undefined;
    }
    case "repairWorktrees": {
      const result = spawnSync("git", ["worktree", "repair", ...(action.paths as string[])], { cwd: action.checkout as string, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      if (result.status !== 0) throw new Error(`git worktree repair in ${action.checkout as string} failed: ${(result.stderr || result.stdout).trim()}`);
      return undefined;
    }
    default:
      return applyMoveAction(action, { fsck: fsckCheckout });
  }
};
