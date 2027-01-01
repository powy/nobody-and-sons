// nbs pr <project> --sync (spec docs/specs/PRM-pr-and-meetings.md, PRM-S2, PRM-R3, R9, PRM-D13): GitHub's main into the
// checkout's origin/main, then into the mailbox through ADR-0015's take-main wrapper. Pure.
import { FACTORY, checkoutPath, workspacePaths } from "./layout.mjs";
import { WRAPPERS } from "./bundle-wrappers.mjs";
import { shellLine } from "./nbs-steps.mjs";

/** The refspec of the one fetch: GitHub's main into origin/main, nothing else. */
export const MAIN_FETCH = ["fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main"];

/** The take-main wrapper's path. */
export const takeMainWrapper = () => Object.keys(WRAPPERS).find((path) => path.endsWith("/nbs-take-main"));

const bundleBranchesWrapper = () => Object.keys(WRAPPERS).find((path) => path.endsWith("/nbs-bundle-branches"));

/**
 * The take, as printed before it runs and as run by nbs. FLW-R1: unattended (the timer), sudo -n: a password asked is a
 * failure, never a wait.
 */
export const takeWords = (project, { unattended = false } = {}) => ["sudo", ...(unattended ? ["-n"] : []), "-u", FACTORY, takeMainWrapper(), project];

/** The wrapper that writes a fresh branches.bundle, as printed and as run by nbs; unattended as in takeWords. */
export const bundleWords = (project, { unattended = false } = {}) => ["sudo", ...(unattended ? ["-n"] : []), "-u", FACTORY, bundleBranchesWrapper(), project];

/** PRM-R3: why origin/main can't be bundled (it isn't what GitHub says main is), or null. */
export const trackingRefusal = (trackingSha, remoteSha) => {
  if (!remoteSha) return "GitHub has no main (git ls-remote origin refs/heads/main found none)";
  if (!trackingSha) return "the checkout has no origin/main after the fetch";
  return trackingSha === remoteSha ? null : `the checkout's origin/main is ${trackingSha} but GitHub's main is ${remoteSha}: run again`;
};

/** PRM-R3, FLW-R1: a main brought, with the commit the mailbox had (none for a new project's). */
export const movedWords = (sha, before) => `the mailbox's main is now GitHub's main, ${sha}${before ? ` (it was ${before})` : ""}`;

/** PRM-R9: what nbs pr --sync runs, in order (the dry run). */
export const syncDryRunLines = (config, project, { unattended = false } = {}) => {
  const paths = workspacePaths(config, project);
  return [
    `cd ${checkoutPath(config, project)}`,
    `${shellLine(["git", "remote", "get-url", "origin"])} (must be the host file's GitHub repo)`,
    `${shellLine(["git", "ls-remote", "origin", "refs/heads/main"])} (nothing more when the mailbox and the checkout have it)`,
    `${shellLine(["git", ...MAIN_FETCH])} (objects checked: fetch.fsckObjects, transfer.fsckObjects)`,
    `${shellLine(["git", "ls-remote", "origin", "refs/heads/main"])} (must be origin/main)`,
    `${shellLine(["git", "bundle", "create", `${paths.mainBundle}.new`, "refs/remotes/origin/main"])} [^<the mailbox's main, when the staging repo knows it>], checked with git bundle list-heads, group factory, chmod 640, renamed to ${paths.mainBundle}`,
    `${shellLine(takeWords(project, { unattended }))} (only when the mailbox's main isn't GitHub's already)`,
  ];
};

/** Review: the sha of exactly refs/heads/main in git ls-remote's output (it also lists refs ending so), or null. */
export const remoteMainSha = (text) => {
  const line = text.split("\n").find((entry) => entry.split("\t")[1] === "refs/heads/main");
  return line ? line.split("\t")[0] : null;
};

const SHA = /^[0-9a-f]{40}$/;

/**
 * FLW-R1: the mailbox's main from its files, as the user (group factory) reads them, never by running git there
 * (ADR-0015): the loose ref when there is one (newer than packed-refs), else packed-refs' exact line; null otherwise.
 * @param {string|null} loose refs/heads/main's text, or null when missing
 * @param {string|null} packed packed-refs' text, or null when missing
 */
export const mailboxMainSha = (loose, packed) => mailboxBranchSha("main", loose, packed);

/** FLW-R14 (review): a mailbox branch's commit from its loose ref file, else from packed-refs; null when neither has it. */
export const mailboxBranchSha = (branch, loose, packed) => {
  if (loose !== null) {
    const value = loose.trim();
    return SHA.test(value) ? value : null;
  }
  const line = (packed ?? "").split("\n").find((entry) => entry.split(" ")[1] === `refs/heads/${branch}`);
  const value = line?.split(" ")[0];
  return value && SHA.test(value) ? value : null;
};

/**
 * FLW-R1: git's environment for a run nobody watches: no terminal prompt, and ssh in batch mode unless the user set
 * their own command (GIT_SSH_COMMAND or GIT_SSH; the caller puts core.sshCommand in GIT_SSH_COMMAND, which would
 * otherwise win over it). A missing credential then fails at once, said in the log.
 */
export const unattendedGitEnv = (env) => ({
  ...env,
  GIT_TERMINAL_PROMPT: "0",
  ...(env.GIT_SSH_COMMAND || env.GIT_SSH ? {} : { GIT_SSH_COMMAND: "ssh -o BatchMode=yes" }),
});

/** FLW-R1: the per-project lock of the sync, in the user's drop: the timer and nbs pr never sync one project at once. */
export const SYNC_LOCK = "sync.lock";

/** The bundle of GitHub's main, from the mailbox's known main when there is one (only what is new). */
export const mainBundleWords = (path, tracking, known) => ["git", "bundle", "create", "--quiet", path, "refs/remotes/origin/main", ...(known ? [`^${known}`] : [])];
