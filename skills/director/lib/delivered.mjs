// Delivered branches (spec docs/specs/ROL-builder-and-corrector.md): checked out nowhere (ROL-S2, ROL-R8), and how many wait
// for their merge (ROL-S8, ROL-R20). Pure.
import { isRetired } from "./retire.mjs";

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

/** ROL-R1: whether the task's branch was delivered: pushed once, so a correction's attempts on its task change nothing. */
export const wasDelivered = (task) => task.state === "done" || task.tip !== undefined;

/** ROL-R20: how many delivered branches wait for their merge. `isMerged(task)`: whether main has its work. */
export const unmergedCount = (tasks, isMerged) =>
  Object.values(tasks).filter((task) => wasDelivered(task) && !isRetired(task) && !isMerged(task)).length;

/** ROL-R20: why no new roadmap item starts, as the status and the log say it, or null below `limit`. */
export const unmergedHold = (count, limit) => (count < limit ? null : `${count} branch${count === 1 ? "" : "es"} unmerged (limit ${limit})`);
