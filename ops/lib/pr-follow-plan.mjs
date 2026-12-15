// FLW-S7: open PRs follow their branch, for the director's refreshes only (spec
// docs/specs/FLW-follow-main-and-corrections.md, FLW-R14, FLW-D13, FLW-D15). Pure.
import { FACTORY, WRAPPERS_DIR } from "./layout.mjs";
import { shellLine } from "./nbs-steps.mjs";

const short = (sha) => sha.slice(0, 12);

/**
 * FLW-R14: the branches on GitHub and in the mailbox at different commits, main and merged branches left out (a
 * branch on GitHub whose tip isn't in main stands for its open PR, FLW-D15). Sorted, so runs say them in one order.
 */
export const followCandidates = ({ github, mailbox, merged }) =>
  [...github.keys()]
    .filter((branch) => branch !== "main" && !merged.has(branch))
    .filter((branch) => mailbox.has(branch) && mailbox.get(branch) !== github.get(branch))
    .sort();

/** Why one added commit isn't a refresh, or null when it is: a two-parent merge, clean, adding nothing of its own. */
const notRefresh = ({ sha, parents, tree, mergedTree }) => {
  if (parents.length < 2) return `${short(sha)} is not a merge: new work`;
  if (parents.length > 2) return `${short(sha)} merges ${parents.length} parents`;
  if (mergedTree === null) return `${short(sha)} resolved a conflict`;
  if (mergedTree !== tree) return `${short(sha)} changes more than the merge of its parents`;
  return null;
};

/**
 * FLW-R14, FLW-D15: null when every commit the mailbox's tip adds is a two-parent merge whose tree is the clean merge
 * of its parents (mergedTree: git merge-tree's tree, null on a conflict); else why not, naming the first offending
 * commit. Content GitHub hasn't seen can't pass: each added commit is only a merge of what is already there.
 */
export const refreshOnly = (commits) => commits.map(notRefresh).find((reason) => reason !== null) ?? null;

/** FLW-R14: the run's lines: each branch brought up to date; held ones only when verbose (the dry run). */
export const followLines = (project, { pushed, held }, { verbose }) => [
  ...pushed.map(({ branch, tip }) => `${project}: ${branch} on GitHub brought up to ${short(tip)} (only the director's merges)`),
  ...(verbose ? held.map(({ branch, reason }) => `${project}: ${branch} not brought up to date: ${reason}; send it with nbs pr ${project} ${branch}`) : []),
];

/** FLW-R14: the dry run's steps. */
export const followDryRunLines = (project) => [
  `then the branches on GitHub follow their mailbox tip, for the director's merges only (FLW-R14):`,
  `+ ${shellLine(["git", "ls-remote", "origin", "refs/heads/*"])} (nothing more when every branch is in main)`,
  `+ ${shellLine(["sudo", "-n", "-u", FACTORY,`${WRAPPERS_DIR}/nbs-bundle-branches`, project])} (a fresh branches.bundle into the staging repo)`,
  "each branch whose mailbox tip moved: every added commit must be a two-parent merge equal to git merge-tree --write-tree of its parents",
  `+ ${shellLine(["git", "push", "<origin>", "<tip>:refs/heads/<branch>"])} (from the staging repo, a fast-forward)`,
];
