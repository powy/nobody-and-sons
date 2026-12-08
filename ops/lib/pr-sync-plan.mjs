// nbs pr <project> --sync (spec docs/specs/PRM-pr-and-meetings.md, PRM-S2, PRM-R3, R9, PRM-D13): GitHub's main into the
// checkout's origin/main, then into the mailbox through ADR-0015's take-main wrapper. Pure.
import { FACTORY, checkoutPath, workspacePaths } from "./layout.mjs";
import { WRAPPERS } from "./bundle-wrappers.mjs";
import { shellLine } from "./nbs-steps.mjs";

/** The refspec of the one fetch: GitHub's main into origin/main, nothing else. */
export const MAIN_FETCH = ["fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main"];

/** The take-main wrapper's path. */
export const takeMainWrapper = () => Object.keys(WRAPPERS).find((path) => path.endsWith("/nbs-take-main"));

/** The take, as printed before it runs and as run by nbs. */
export const takeWords = (project) => ["sudo", "-u", FACTORY, takeMainWrapper(), project];

/** PRM-R3: why origin/main can't be bundled (it isn't what GitHub says main is), or null. */
export const trackingRefusal = (trackingSha, remoteSha) => {
  if (!remoteSha) return "GitHub has no main (git ls-remote origin refs/heads/main found none)";
  if (!trackingSha) return "the checkout has no origin/main after the fetch";
  return trackingSha === remoteSha ? null : `the checkout's origin/main is ${trackingSha} but GitHub's main is ${remoteSha}: run again`;
};

/** PRM-R9: what nbs pr --sync runs, in order (the dry run). */
export const syncDryRunLines = (config, project) => {
  const paths = workspacePaths(config, project);
  return [
    `cd ${checkoutPath(config, project)}`,
    `${shellLine(["git", ...MAIN_FETCH])} (objects checked: fetch.fsckObjects, transfer.fsckObjects)`,
    `${shellLine(["git", "ls-remote", "origin", "refs/heads/main"])} (must be origin/main)`,
    `${shellLine(["git", "bundle", "create", `${paths.mainBundle}.new`, "refs/remotes/origin/main"])}, chmod 640, renamed to ${paths.mainBundle}`,
    shellLine(takeWords(project)),
  ];
};
