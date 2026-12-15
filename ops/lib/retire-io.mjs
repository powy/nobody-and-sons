// FLW-S8: what factory's wrapper nbs-retire-merged does (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R15,
// FLW-D17): the mailbox's merged branches deleted, compare-and-swap, with the bundle wrappers' guards.

/** FLW-R15: one project's merged branches retired from its mailbox. Returns {ok, retired: [{branch, tip}], kept: [{branch, reason}], error?}. */
export const retireMerged = (_config, _project) => {
  throw new Error("FLW-S8: not built yet");
};
