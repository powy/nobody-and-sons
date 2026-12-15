// FLW-S8: a merged task retired in the VM (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R15, FLW-D17). Pure.

/** FLW-D17: the task with the time it was retired; its state stays done. An upkeep left due goes (FLW-R5). */
export const retired = (task, now) => {
  const { upkeep, ...rest } = task;
  return { ...(upkeep?.state === "running" ? task : rest), merged: now.toISOString() };
};

/** A task retired already: merged, never looked at again. */
export const isRetired = (task) => typeof task.merged === "string";

/**
 * FLW-R15 (review): a retired task's left worktree may go only when nothing lives in it alone: it is on the task's
 * branch (whose own fate is decided after), or its HEAD is in main or in the task's last push. A worktree whose
 * session left the branch may hold commits no branch has (as settleRunning keeps it). `git worktree remove` then
 * refuses one with changes. { remove: true } or { keep: reason }.
 */
export const worktreeFate = ({ onBranch, headSafe }) => (onBranch || headSafe ? { remove: true } : { keep: "its HEAD left the branch: commits may be there" });

/**
 * The local branch's fate: { action: "delete" | "detach-delete" | "none" } or { keep: reason }. `safe`: its tip is in
 * main or in the task's last push, so nothing on it is lost.
 */
export const branchFate = ({ localTip, safe, checkedOutIn, checkoutOnIt, checkoutClean }) => {
  if (localTip === null) return { action: "none" };
  if (!safe) return { keep: "commits neither main nor its last push has" };
  if (checkedOutIn !== null) return { keep: `checked out in ${checkedOutIn}` };
  if (checkoutOnIt && !checkoutClean) return { keep: "the checkout is on it with changes" };
  return { action: checkoutOnIt ? "detach-delete" : "delete" };
};
