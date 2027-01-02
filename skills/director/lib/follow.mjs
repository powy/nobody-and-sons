// FLW-S2: done branches follow their base (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R3, R4, R6). Pure:
// the loop runs git, the check command and the push.

/** Paths for a line: the first 20, then how many more. */
export const listed = (paths) => (paths.length > 20 ? `${paths.slice(0, 20).join(", ")} and ${paths.length - 20} more` : paths.join(", "));

/** FLW-R3: what a session's prompt says of its base's conflict ({ base, files }) with its branch, which it merges first. */
export const conflictText = ({ base, files }, branch) =>
  `The mailbox's ${base} conflicts with ${branch} (${listed(files)}): before anything else, merge origin/${base} into it and resolve the conflicts in a merge commit, never a rebase.`;

/** FLW-D16: the message of the loop's merge of a base into a branch: the host knows the director's merges by it. */
export const baseMergeSubject = (base, branch) => `Merge branch '${base}' into ${branch}`;

/** The base a merge into `branch` names in that very form; null for any other message. */
export const mergedBase = (subject, branch) => {
  const base = /^Merge branch '([^']+)' into /.exec(subject)?.[1];
  return base !== undefined && subject === baseMergeSubject(base, branch) ? base : null;
};

/** The task whose branch is the given one, if any. */
export const taskOfBranch = (tasks, branch) => Object.values(tasks).find((task) => task.branch === branch);

/** FLW-R6: whether a failed push was refused by the mailbox (git's error text): a momentary failure is not. */
export const isPushRefused = (error) => /\[remote rejected\]|\[rejected\]|hook declined/.test(error);

/**
 * FLW-R3, R4: the branch a task follows: the branch it is stacked on (its recorded base) while that branch's task is
 * unmerged and was pushed (so the mailbox has it), else "main".
 */
export const followBase = (task, tasks, merged) => {
  if (!task.base || task.base === "main") return "main";
  const base = taskOfBranch(tasks, task.base);
  return base === undefined || merged.has(base.id) || !base.tip ? "main" : task.base;
};

/** When a task was first started: the order between unrelated branches. */
const firstStart = (task) => task.attempts?.[0]?.startedAt ?? "";

/**
 * FLW-R4: the ids of the done, unmerged tasks, each after the task whose branch it is stacked on (bases first), else in
 * the order they were first started.
 */
export const followOrder = (tasks, merged) => {
  const open = Object.values(tasks)
    .filter((task) => task.state === "done" && !merged.has(task.id))
    .sort((a, b) => firstStart(a).localeCompare(firstStart(b)));
  const parentOf = (task) => open.find((other) => other.id !== task.id && other.branch === task.base);
  // Each task's chain of bases, lowest first; a task already placed (or a cycle) stops the walk.
  const chainOf = (task, seen) => {
    if (seen.has(task.id)) return [];
    const parent = parentOf(task);
    const below = parent ? chainOf(parent, new Set([...seen, task.id])) : [];
    return [...below, task.id];
  };
  return open.reduce((order, task) => [...order, ...chainOf(task, new Set(order)).filter((id) => !order.includes(id))], []);
};

/** FLW-R5, R6: whether a mark or an upkeep was made for this very pair of tips, the branch's and its base's. */
const isForPair = (mark, { branchTip, baseTip }) => mark !== undefined && mark.tip === branchTip && mark.baseTip === baseTip;

/** FLW-R6: whether a task is marked as not following its base at this very pair of tips: a tip that moved is tried again. */
export const isMarkedAt = (task, pair) => isForPair(task.notFollowing, pair);

/**
 * FLW-R4, R6: "current" when the base's tip is in the branch; "held" when this same pair (the branch's tip, the base's
 * tip) was already found unable to follow; else "refresh". `branchTip`: the branch's tip as the mailbox has it (the
 * one a refresh tries), the task's recorded tip by default.
 */
export const followDecision = ({ task, contained, baseTip, branchTip = task.tip }) => {
  if (contained) return "current";
  // FLW-R5: an upkeep due or running for this pair holds it too.
  const pair = { branchTip, baseTip };
  return isMarkedAt(task, pair) || isForPair(task.upkeep, pair) ? "held" : "refresh";
};

/**
 * FLW-R4, R6: whether a task's branch is refreshed onto `base`: followDecision on the mailbox's `tips` (branch → tip), with the
 * pair: { decision, branchTip, baseTip }; "unknown" when either isn't in the mailbox: nothing known, nothing changed.
 * `contains(lower, upper)`: whether a tip holds another.
 */
export const followDue = (task, base, { tips, contains }) => {
  const branchTip = tips.get(task.branch);
  const baseTip = tips.get(base);
  if (branchTip === undefined || baseTip === undefined) return { decision: "unknown" };
  return { decision: followDecision({ task, contained: contains(baseTip, branchTip), baseTip, branchTip }), branchTip, baseTip };
};

/** ROL-R16: what `git merge-tree --write-tree` said (its exit status and output): "clean", "conflict", or "unknown". It exits 1 for a commit it lacks too, but then writes no tree. */
export const mergeTreeVerdict = ({ status, out }) => {
  if (status === 0) return "clean";
  return status === 1 && /^[0-9a-f]{40,64}$/m.test(out.split("\n")[0]) ? "conflict" : "unknown";
};

/**
 * FLW-R6: the task marked as not following its base: why, the pair tried (`tip`: the branch's tip tried, the task's
 * recorded tip by default), one question. Still done, its recorded tip kept.
 */
export const notFollowing = (task, { base, reason, baseTip, now, tip = task.tip }) => ({
  ...task,
  notFollowing: {
    base,
    tip,
    baseTip,
    reason,
    question: `${task.branch} can't follow ${base}: ${reason}. Should it be merged by hand, or its base changed?`,
    at: now.toISOString(),
  },
});

/**
 * FLW-S2 (review, by: user, 2026-12-15): the tip of the task's own work: the one recorded at its last push of work
 * (a refresh never changes it), else its tip (a task pushed before S2). Once main has it, the task is merged.
 */
export const workTipOf = (task) => task.workTip ?? task.tip;

/** FLW-R4: the task once its branch follows: its new tip, its mark gone, and any upkeep left due (FLW-R5). */
export const followed = (task, { tip, now }) => {
  const { notFollowing: _earlier, upkeep: _due, ...rest } = task;
  return { ...rest, tip, followedAt: now.toISOString() };
};
