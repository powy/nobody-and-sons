// ROL-S2: a delivered branch is checked out nowhere (spec docs/specs/ROL-builder-and-corrector.md, ROL-R8). Pure.

/** Whether a session runs in the checkout: one without a folder of its own recorded, a task's, or an upkeep or impact that a loop before ROL-S3 started. */
const runsInCheckout = (task) => {
  const isIn = (session) => session?.state === "running" && session.checkout === undefined;
  return (task.state === "running" && task.attempts.at(-1).checkout === undefined) || isIn(task.upkeep) || isIn(task.impact);
};

/** ROL-R8: whether the checkout must leave `branch`, the one it has checked out: already delivered, with no session in the checkout. */
export const mustLeaveBranch = (tasks, branch) => {
  const all = Object.values(tasks);
  return !all.some(runsInCheckout) && all.some((task) => task.state === "done" && task.branch === branch);
};
