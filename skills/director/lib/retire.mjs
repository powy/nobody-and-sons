// FLW-S8: a merged task retired in the VM (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R15, FLW-D17). Pure.
const todo = () => {
  throw new Error("FLW-S8: not built yet");
};

/** FLW-D17: the task with the time it was retired; its state stays done. */
export const retired = (_task, _now) => todo();
/** A task retired already: merged, never looked at again. */
export const isRetired = (_task) => todo();
/** The local branch's fate: { action: "delete" | "detach-delete" | "none" } or { keep: reason }. */
export const branchFate = (_facts) => todo();
