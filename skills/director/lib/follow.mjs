// FLW-S2: done branches follow their base (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R3, R4, R6). Pure:
// the loop runs git, the check command and the push.

const notYet = () => {
  throw new Error("FLW-S2: not implemented yet");
};

/** FLW-R3, R4: the branch a task follows: its base's while that task is unmerged and pushed, else "main". */
export const followBase = (task, tasks, merged) => notYet(task, tasks, merged);

/** FLW-R4: the ids of the done, unmerged tasks, bases before the branches built on them, else by first start. */
export const followOrder = (tasks, merged) => notYet(tasks, merged);

/** FLW-R4, R6: "current" (the base's tip is in the branch), "refresh", or "held" (that same pair already failed). */
export const followDecision = ({ task, contained, baseTip }) => notYet(task, contained, baseTip);

/** FLW-R6: the task marked as not following its base: reason, the pair tried, one question. */
export const notFollowing = (task, { base, reason, baseTip, now }) => notYet(task, base, reason, baseTip, now);

/** FLW-R4: the task once its branch follows: its new tip, its mark gone. */
export const followed = (task, { tip, now }) => notYet(task, tip, now);
