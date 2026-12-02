// repo-name — the name of the repo a folder belongs to: the folder the agent logs go in (~/.agent-workflow/logs/<repo>/).
// The same for every checkout of a repo (main checkout, worktrees, a clone in a folder with another name).

/**
 * Pure: decide the repo name from what git reports.
 * @param {{originUrl: string|null, commonDir: string|null, cwd: string}} facts
 *   originUrl: `remote.origin.url`, or null; commonDir: absolute `--git-common-dir`, or null outside a repo
 * @returns {string}
 */
export const repoNameFrom = (facts) => {
  throw new Error("not implemented");
};

/**
 * Ask git about `cwd` and name its repo.
 * @param {string} [cwd]
 * @returns {string}
 */
export const repoName = (cwd = process.cwd()) => {
  throw new Error("not implemented");
};
