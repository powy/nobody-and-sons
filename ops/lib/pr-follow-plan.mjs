// FLW-S7: open PRs follow their branch, for the director's refreshes only (spec
// docs/specs/FLW-follow-main-and-corrections.md, FLW-R14, FLW-D13). Pure.

const notYet = () => {
  throw new Error("FLW-S7: not implemented yet");
};

/** FLW-R14: the branches on GitHub and in the mailbox at different commits, main and merged branches left out. */
export const followCandidates = ({ github, mailbox, merged }) => notYet(github, mailbox, merged);

/**
 * FLW-R14: null when every commit the mailbox's tip adds is a two-parent merge whose tree is the clean merge of its
 * parents (mergedTree: git merge-tree's tree, null on a conflict); else why not, naming the first offending commit.
 */
export const refreshOnly = (commits) => notYet(commits);

/** FLW-R14: the run's lines: each branch brought up to date; held ones only when verbose (the dry run). */
export const followLines = (project, result, { verbose }) => notYet(project, result, verbose);

/** FLW-R14: the dry run's steps. */
export const followDryRunLines = (project) => notYet(project);
