// ROL-S4 (ROL-R6, ROL-D23, spec docs/specs/ROL-builder-and-corrector.md): the walk of a stack from the bottom. Before a
// correction starts, each branch below it holds the tip of the one it is built on. Pure: the loop runs git, the checks and
// the sessions.
import { followBase, followDecision, taskOfBranch } from "./follow.mjs";

/** The unmerged tasks a task's branch is built on, lowest first; a cycle of bases ends the list. */
export const tasksBelow = (task, { tasks, merged }, seen = new Set([task.id])) => {
  const under = taskOfBranch(tasks, followBase(task, tasks, merged));
  if (under === undefined || seen.has(under.id)) return [];
  return [...tasksBelow(under, { tasks, merged }, new Set([...seen, under.id])), under];
};

/**
 * What a branch lacks of the branch below it, { base, baseTip, branchTip }: its base's tip, `base` being main once that
 * branch was merged. Null when it lacks nothing, or when the mailbox doesn't show it: main's own later commits are none of it.
 */
const missingBelow = (task, { tasks, merged, tips, contains }) => {
  const base = followBase(task, tasks, merged);
  const branchTip = tips.get(task.branch);
  const baseTip = tips.get(base);
  if (branchTip === undefined || baseTip === undefined || contains(baseTip, branchTip)) return null;
  if (base === "main") {
    const mergedBaseTip = taskOfBranch(tasks, task.base)?.tip;
    if (mergedBaseTip === undefined || contains(mergedBaseTip, branchTip)) return null;
  }
  return { base, baseTip, branchTip };
};

/**
 * ROL-R6: what comes before a correction of `task` starts, for the lowest branch below it that lacks its base's tip:
 * { bring: { id, base } } (merge that base into the task `id`'s branch), { upkeep: id } (that merge needs its session,
 * FLW-R5), or { stuck: reason } (it can't be made: the correction waits). Null: nothing, the start itself merges the
 * branch's own base (FLW-R3). `tips`: branch → its tip in the mailbox; `contains(lower, upper)`: whether a tip holds another.
 */
export const walkStep = (task, { tasks, merged, tips, contains }) => {
  const lacking = tasksBelow(task, { tasks, merged })
    .map((under) => ({ under, missing: missingBelow(under, { tasks, merged, tips, contains }) }))
    .find(({ missing }) => missing !== null);
  if (lacking === undefined) return null;
  const { under, missing } = lacking;
  const { base, baseTip, branchTip } = missing;
  const lacks = `${under.branch}, below it, lacks the tip of ${base}`;
  if (under.state !== "done") return { stuck: `${lacks}, and its task is ${under.state}` };
  if (followDecision({ task: under, contained: false, baseTip, branchTip }) === "refresh") return { bring: { id: under.id, base } };
  // Held: by an upkeep due for these very tips, or by its mark (FLW-R6).
  const { upkeep, notFollowing } = under;
  if (upkeep?.state === "due" && upkeep.tip === branchTip && upkeep.baseTip === baseTip) return { upkeep: under.id };
  return { stuck: `${lacks} and can't follow it: ${notFollowing?.reason ?? "its upkeep session runs"}` };
};
