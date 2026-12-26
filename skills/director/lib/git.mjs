// git as the director's scripts run it (spec docs/specs/DIR-director.md): I/O, shared by the loop and the full check's helper.
import { spawnSync } from "node:child_process";

/** No git command of the director waits longer (a fetch, a push, a worktree made). */
export const GIT_TIMEOUT_MS = 120_000;
// GIT_OPTIONAL_LOCKS=0: a status never refreshes the index (the dry run changes nothing).
export const GIT_ENV = { ...process.env, GIT_OPTIONAL_LOCKS: "0" };

/** git in a folder: { status, out, err }. Never throws. */
export const git = (cwd, ...args) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV, timeout: GIT_TIMEOUT_MS });
  return { status: result.status, out: (result.stdout ?? "").trim(), err: (result.stderr ?? "").trim() };
};
