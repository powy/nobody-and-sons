// FLW-S7: open PRs follow their branch, for the director's refreshes only (FLW-R14, FLW-D13), run as the user by the
// nbs-sync-main timer after main's sync.

/**
 * FLW-R14: each branch on GitHub, not merged, whose mailbox tip adds only the director's merges, pushed to GitHub (a
 * fast-forward). Options: dryRun, bundle() (factory's branches.bundle), factoryUid, say, unattended.
 * Returns {ok, pushed: [{branch, tip}], held: [{branch, reason}], error?}.
 */
export const followOpenPrs = (config, project, { dryRun, bundle, factoryUid, say, unattended }) => {
  throw new Error(`FLW-S7: not implemented yet (${[config, project, dryRun, bundle, factoryUid, say, unattended].length})`);
};
