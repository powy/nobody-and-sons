// The I/O of the move of the user's checkouts into their workspaces under projects/ (spec docs/specs/LAY-layout.md,
// LAY-R8, LAY-Q5, LAY-S5c): what planCheckoutMoves needs, read as the user, and its steps, applied as the user.
import { spawnSync } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { checkoutOfLink, configPathsUnder, worktreeOfRecord } from "./checkout-move.ts";
import type { Worktree } from "./checkout-move.ts";
import { checkoutPath, movedFromRecord, splitFolders, workspacePaths } from "./layout.mjs";
import { readRecordText } from "./moved-record-io.ts";
import { applyMoveAction, observeMove } from "./move-workspace-io.mjs";
import { applyUserStateAction } from "./user-state-move-io.ts";

type Config = { root: string; layout?: string; projects: Array<{ name: string }> };
type Action = Record<string, unknown>;

// Review of LAY-S5c (S1): what `git rev-parse --local-env-vars` lists (git 2.43), and GIT_CONFIG_PARAMETERS: set by a
// caller (a git hook, a shell inside a worktree), they would point the move's git at another repository.
const GIT_LOCAL_VARIABLES = ["GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT", "GIT_OBJECT_DIRECTORY", "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE", "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_PREFIX", "GIT_SHALLOW_FILE", "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM"];

/**
 * The environment of the move's git: the caller's, without git's own repository variables (S1), and without optional
 * locks (S2: git status never rewrites an index, the old copy's included).
 */
const gitEnv = (): NodeJS.ProcessEnv => {
  const kept = Object.entries(process.env).filter(([key]) => !GIT_LOCAL_VARIABLES.includes(key) && !/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(key));
  return { ...Object.fromEntries(kept), GIT_OPTIONAL_LOCKS: "0" };
};

/** git as the user, in a folder, with gitEnv. */
const runGit = (cwd: string, args: string[]) => spawnSync("git", args, { cwd, env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** git's output, or null when it fails. */
const gitIn = (cwd: string, args: string[]): string | null => {
  const result = runGit(cwd, args);
  return result.status === 0 ? result.stdout : null;
};

/** The copy's repository check, as the user: git fsck of the checkout (dangling objects ignored). */
const fsckCheckout = (dir: string): void => {
  const result = runGit(dir, ["fsck", "--no-progress", "--no-dangling"]);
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

const readOrNull = (path: string): string | null => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

/**
 * What a checkout's .git is: a folder (the main checkout); a file naming a worktree's record (linked), a
 * superproject's .git/modules/ (submodule), or anything else (separate: --separate-git-dir); none.
 */
const gitKind = (checkout: string): string => {
  const found = observeFolder(join(checkout, ".git"));
  if (!found.exists || found.kind === "symlink") return "none";
  if (found.kind === "dir") return "main";
  const named = readOrNull(join(checkout, ".git"))?.match(/^gitdir: (.+)$/m)?.[1] ?? "";
  return /\/worktrees\/[^/]+\/?$/.test(named) ? "linked" : /\/modules\//.test(named) ? "submodule" : "separate";
};

const writable = (path: string): boolean => {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/** A path's real form, or the path itself when it can't be resolved. */
const realOr = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/**
 * LAY-D19: the checkout's worktrees, from its .git/worktrees/<id>/ (absolute or relative links, B2); a nested one
 * recorded at the old place is looked for at its new one. Paths under the target's real path are read as under the
 * target (git writes real paths: a root reached through a link would never count as done).
 */
const observeWorktrees = (holder: string, old: string, target: string): Worktree[] => {
  const records = join(holder, ".git", "worktrees");
  if (!existsSync(records)) return [];
  const realTarget = existsSync(target) ? realOr(target) : target;
  const asTarget = (path: string | null): string | null => (path !== null && realTarget !== target && (path === realTarget || path.startsWith(`${realTarget}/`)) ? `${target}${path.slice(realTarget.length)}` : path);
  return readdirSync(records).sort().flatMap((id): Worktree[] => {
    const text = readOrNull(join(records, id, "gitdir"));
    if (text === null) return [];
    const recorded = asTarget(worktreeOfRecord(join(records, id), text));
    if (recorded === null) return [{ id, path: null, emptyRecord: true, exists: false, writable: false, dirty: "unknown" as const, points: null }];
    const path = holder === target && (recorded === old || recorded.startsWith(`${old}/`)) ? `${target}${recorded.slice(old.length)}` : recorded;
    const there = observeFolder(path);
    const exists = there.exists === true && there.kind === "dir";
    const status = exists ? gitIn(path, ["--no-optional-locks", "status", "--porcelain"]) : null;
    return [{
      id,
      path,
      exists,
      // The relink replaces the .git file (a rename in its folder); git's repair rewrites it in place: both are needed.
      writable: exists && writable(path) && writable(join(path, ".git")),
      locked: existsSync(join(records, id, "locked")),
      dirty: status === null ? ("unknown" as const) : status.trim() !== "",
      points: exists ? asTarget(checkoutOfLink(path, id, readOrNull(join(path, ".git")) ?? "")) : null,
      backlink: recorded,
    }];
  });
};

/** LAY-D20 (review m5, review of LAY-S5c): the checkout's config naming the old place, from .git/config and .git/config.worktree. */
const observeConfigPaths = (holder: string, old: string) =>
  ["config", "config.worktree"].flatMap((file) => {
    const path = join(holder, ".git", file);
    return existsSync(path) ? configPathsUnder(gitIn(holder, ["config", "--file", path, "--list"]) ?? "", old, file) : [];
  });

/** LAY-R8, LAY-S5c: one checkout's facts (move-workspace's move facts, its workspace, its worktrees, its config). */
const observeCheckout = (config: Config, project: string, old: string) => {
  const target = checkoutPath(config, project) as string;
  const ws = workspacePaths(config, project) as { workspace: string; worktrees: string };
  const move = observeMove({ from: old, to: target, git: true }, { fsck: fsckCheckout, owner: process.getuid?.() }) as Record<string, any> & { source: { exists: boolean; kind?: string }; target: { exists: boolean; kind?: string } };
  // Review of LAY-S5c (B1): its real path, compared by the plan (git records real paths).
  const source: { exists: boolean; kind?: string; git?: string; real?: string } = move.source.exists ? { ...move.source, git: gitKind(old), real: realOr(old) } : move.source;
  const targetIsCheckout = move.target.exists && move.target.kind === "dir" && gitKind(target) === "main";
  const holder = targetIsCheckout ? target : source.exists && source.kind === "dir" && source.real === old ? old : null;
  return {
    ...move,
    source,
    projectsFolder: observeFolder(splitFolders(config.root).projects),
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

/**
 * Review of LAY-S5c (minor): replaces a file of the user's whole: written beside it, its mode kept, then renamed over it
 * (never a half-written link; a link in its place is replaced, never followed). Only a regular file already there.
 */
const replaceFile = (path: string, content: string): void => {
  const stat = lstatSync(path);
  if (!stat.isFile()) throw new Error(`${path} is not a file (a link?): nothing rewritten; fix it by hand, then run again`);
  const temporary = join(dirname(path), `.${basename(path)}.nbs-write-${process.pid}.tmp`);
  try {
    writeFileSync(temporary, content, { flag: "wx", mode: stat.mode & 0o777 });
    chmodSync(temporary, stat.mode & 0o777);
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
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
        replaceFile(join(checkout, ".git", "worktrees", worktree.id, "gitdir"), `${worktree.path}/.git\n`);
        replaceFile(join(worktree.path, ".git"), `gitdir: ${checkout}/.git/worktrees/${worktree.id}\n`);
      }
      return undefined;
    }
    case "repairWorktrees": {
      // Review of LAY-S5c (S5, B2): with no arguments, as the experiment's working case (git 2.43: the worktrees the
      // checkout records are repaired from it, the nested ones already relinked); absolute links, as the relink writes
      // (worktree.useRelativePaths, git >= 2.48; an unknown key before). The plan's paths are for its description.
      const result = runGit(action.checkout as string, ["-c", "worktree.useRelativePaths=false", "worktree", "repair"]);
      if (result.status !== 0) throw new Error(`git worktree repair in ${action.checkout as string} failed: ${(result.stderr || result.stdout).trim()}`);
      return undefined;
    }
    default:
      return applyMoveAction(action, { fsck: fsckCheckout });
  }
};
