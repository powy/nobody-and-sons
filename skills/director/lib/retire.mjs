// FLW-S8: a merged task retired in the VM (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R15, FLW-D17). Pure.

/** FLW-D17: the task with the time it was retired; its state stays done. */
export const retired = (task, now) => ({ ...task, merged: now.toISOString() });

/** A task retired already: merged, never looked at again. */
export const isRetired = (task) => typeof task.merged === "string";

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
