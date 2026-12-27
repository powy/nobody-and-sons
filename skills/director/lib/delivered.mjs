// ROL-S2: a delivered branch is checked out nowhere (spec docs/specs/ROL-builder-and-corrector.md, ROL-R8). Pure.

/** Whether a session runs in the checkout: one without a folder of its own recorded, a task's, or an upkeep or impact that a loop before ROL-S3 started. */
const runsInCheckout = (task) => {
  const running = [task.state === "running" && task.attempts.at(-1), ...[task.upkeep, task.impact].filter((session) => session?.state === "running")];
  return running.some((session) => session && session.checkout === undefined);
};

/** ROL-R8: whether the checkout must leave `branch`, the one it has checked out: already delivered, with no session in the checkout. */
export const mustLeaveBranch = (tasks, branch) => {
  const all = Object.values(tasks);
  return !all.some(runsInCheckout) && all.some((task) => task.state === "done" && task.branch === branch);
};
