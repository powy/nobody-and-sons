// ROL-S2: a delivered branch is checked out nowhere (spec docs/specs/ROL-builder-and-corrector.md, ROL-R8). Pure.

/** Whether a session runs in the checkout: a task's without a worktree of its own, an upkeep or an impact. */
const runsInCheckout = (task) =>
  (task.state === "running" && task.attempts.at(-1).checkout === undefined) || task.upkeep?.state === "running" || task.impact?.state === "running";

/** ROL-R8: whether the checkout must leave `branch`, the one it has checked out: already delivered, with no session in the checkout. */
export const mustLeaveBranch = (tasks, branch) => {
  const all = Object.values(tasks);
  return !all.some(runsInCheckout) && all.some((task) => task.state === "done" && task.branch === branch);
};
