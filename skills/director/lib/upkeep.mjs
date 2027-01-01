// FLW-S3: the upkeep session (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R5, R6, FLW-D18). A refresh
// whose merge conflicts or whose check fails gets one session on the upkeep role's model, in the corrector's worktree (ROL-R8), at the merge.
// Pure: the loop runs git, the gate, claude, the check and the push.
import { followed, listed, notFollowing } from "./follow.mjs";
import { fullCheckAdvice } from "./full-check.mjs";
import { judgeSession } from "./tasks.mjs";

/** What the refresh found, in words: the conflicting files, or the check's failure. */
const failureText = (failure) => (failure.kind === "conflict" ? `merge conflict in ${listed(failure.files)}` : failure.reason);

/**
 * FLW-R5: the task once its refresh needs a session: `upkeep` {state "due", base, tip (the branch's tip tried),
 * baseTip, failure ({kind "conflict", files} or {kind "check", reason}), at}. It waits there for the quota gate.
 */
export const upkeepDue = (task, { base, tip, baseTip, failure, now }) => ({ ...task, upkeep: { state: "due", base, tip, baseTip, failure, at: now.toISOString() } });

/** FLW-R5: whether a task's upkeep can start: due, its branch delivered and unmerged, its pair of tips still the mailbox's. */
export const isUpkeepDue = (task, tips, merged) =>
  task.state === "done" && task.upkeep?.state === "due" && !merged.has(task.id) && tips.get(task.branch) === task.upkeep.tip && tips.get(task.upkeep.base) === task.upkeep.baseTip;

/**
 * FLW-R5, FLW-D18: the task whose upkeep session starts next, if any: the one due longest, unmerged, whose pair of
 * tips is still the mailbox's (`tips`: branch → tip; `merged`: the merged tasks' ids).
 */
export const nextUpkeep = (tasks, tips, merged) =>
  Object.values(tasks)
    .filter((task) => isUpkeepDue(task, tips, merged))
    .sort((a, b) => a.upkeep.at.localeCompare(b.upkeep.at))[0];

// FLW-D25: how a short session ends for a long one to come next.
const FALLS_BACK = new Set(["failed", "blocked"]);
/** FLW-D25: a session's kind and its conflict's size; nothing for one started before they were recorded. */
const kindAndSize = ({ kind, size }) => ({ ...(kind ? { kind } : {}), ...(size ? { size } : {}) });

/**
 * FLW-R5: the task once its upkeep session started: `upkeep` state "running", with the session's log name, its pid and
 * identity (startTicks, bootId), when it started, the folder it runs in (`checkout`, as an attempt's; absent: the project's
 * checkout, for a session of a loop before ROL-S3), what that folder goes back to (`returnTo`: {branch, sha}) and where
 * each local branch was (`localBranches`: branch → commit). FLW-D25: its `kind`, "short" or "long", the conflict's `size`
 * ({files, lines}) when it has one, and for a short one the `minutes` it is given and the `conflictedFiles`
 * by their raw names (those of `failure.files` are as git displays them).
 */
export const upkeepStarted = (task, { now, session, pid, identity = {}, returnTo, checkout, localBranches, kind, size, minutes, conflictedFiles }) => ({
  ...task,
  upkeep: { ...task.upkeep, state: "running", session, pid, startTicks: identity.startTicks, bootId: identity.bootId, startedAt: now.toISOString(), returnTo, ...(checkout ? { checkout } : {}), ...(localBranches ? { localBranches } : {}), ...kindAndSize({ kind, size }), ...(minutes ? { minutes } : {}), ...(conflictedFiles ? { conflictedFiles } : {}) },
});

/** FLW-D25: whether a short session already failed, or asked, on the pair of tips the task's upkeep is due for: the next one is long. */
export const wasShortTried = ({ upkeep, upkeeps = [] }) =>
  upkeeps.some((ended) => ended.kind === "short" && FALLS_BACK.has(ended.result) && ended.tip === upkeep.tip && ended.baseTip === upkeep.baseTip);

/** FLW-D25: the status file's `upkeep`: the task's running session, else its last one: its kind, how it stands, and how long it took. */
export const upkeepStatus = ({ id, branch, upkeep, upkeeps = [] }) => {
  const isRunning = upkeep?.state === "running";
  const { kind, startedAt, endedAt, result } = isRunning ? upkeep : upkeeps.at(-1);
  const common = { task: id, branch, kind, state: isRunning ? "running" : result, startedAt };
  return isRunning ? common : { ...common, seconds: Math.round((new Date(endedAt) - new Date(startedAt)) / 1000) };
};

/**
 * FLW-R5: how the running upkeep session stands, as DIR-R11 judges an attempt: null while it lives within its time
 * (taskHours, or a short one's minutes); else {result: stopped | failed | quota | done | blocked, reason, question?}.
 */
export const judgeUpkeep = ({ upkeep, ...rest }) => {
  const judged = judgeSession({ ...rest, startedAt: upkeep.startedAt, minutes: upkeep.minutes, answerFile: "tasks/<id>.upkeep.outcome.json" });
  if (judged === null) return null;
  const { reviewTime: _unused, ...answer } = judged;
  return answer;
};

/**
 * FLW-R5: the upkeep session's answer's file name, in tasks/: a `*.outcome.json`, which the readers of the task files
 * (the loop's, the host's review report) skip.
 */
export const upkeepAnswerName = (id) => `${id}.upkeep.outcome.json`;

const short = (sha) => sha.slice(0, 12);

/**
 * FLW-R5, R11: the local branches a session changed: {branch, from, to} each, `from` null for one it made, `to` null
 * for one it deleted. `before` undefined (a session started by a loop that didn't record them): none known.
 */
export const branchChanges = (before, after) => {
  if (before === undefined) return [];
  const movedOrDeleted = Object.entries(before)
    .filter(([branch, from]) => after[branch] !== from)
    .map(([branch, from]) => ({ branch, from, to: after[branch] ?? null }));
  const made = Object.entries(after)
    .filter(([branch]) => before[branch] === undefined)
    .map(([branch, to]) => ({ branch, from: null, to }));
  return [...movedOrDeleted, ...made];
};

/** One change of a local branch, in words. */
export const branchChangeText = ({ branch, from, to }) => {
  if (from === null) return `${branch} made at ${short(to)}`;
  return to === null ? `${branch} deleted (was at ${short(from)})` : `${branch} moved from ${short(from)} to ${short(to)}`;
};

/** FLW-R5, R11: why a result is refused, in one line: its own problem (null: none) and the local branches the session changed; null for neither. */
export const refusal = (problem, changed) => {
  const branches = changed.length ? `the session changed local branches: ${listed(changed.map(branchChangeText))}` : null;
  return [problem, branches].filter((reason) => reason !== null).join("; ") || null;
};

/** Merge commits ({sha, parents}) in words, each with its parents. */
export const mergesText = (merges) => listed(merges.map(({ sha, parents }) => `${short(sha)} (parents ${parents.map(short).join(", ")})`));

/**
 * FLW-R5: why the commits a session's result adds to both tips (`commits`: {sha, parents} each, its merges at least)
 * aren't the merge asked, or null. No merge among them is right too: a commit holding both tips without one means the
 * base already held the branch's tip, and the merge asked was a fast-forward.
 */
const mergeProblem = ({ tip, baseTip, commits }) => {
  const merges = commits.filter(({ parents }) => parents.length > 1);
  const isAsked = ({ parents }) => parents.length === 2 && parents[0] === tip && parents[1] === baseTip;
  const others = merges.filter((merge) => !isAsked(merge));
  if (others.length === 0) return null;
  return others.length === merges.length
    ? `the session's merge isn't the one asked, of ${short(baseTip)} into ${short(tip)}: found ${mergesText(others)}`
    : `the session also merged something else: ${mergesText(others)}`;
};

/** The problem of the commit an upkeep session left, or null. */
const commitProblem = ({ mergeInProgress, dirty, hasTip, hasBaseTip, tip, baseTip, commits = [] }) => {
  if (mergeInProgress) return "the session left the merge in progress, not concluded";
  if (dirty) return "the session left changes not committed";
  if (!hasTip) return "the session's commit lacks the branch's tip: its own work";
  if (!hasBaseTip) return "the session's commit lacks the base's tip it was to merge";
  return mergeProblem({ tip, baseTip, commits });
};

/**
 * FLW-R5: why what a session left in its folder can't be pushed, or null: the merge still in progress, changes not
 * committed, a commit that lacks the branch's tip or the base's tip, another merge than the one asked, or local
 * branches changed (`changed`: branchChanges').
 */
export const resultProblem = ({ changed = [], ...left }) => refusal(commitProblem(left), changed);

/**
 * FLW-R5, R6, FLW-D18: the task once its upkeep session ended, `upkeep` gone and the session added to `upkeeps`:
 * done (`pushed`: the tip pushed): following, its tip and work tip the pushed one (FLW-D12); blocked or failed: marked
 * as not following that pair (FLW-R6), the session's question when it asked one; stopped or quota: unmarked, the pair
 * tried again later. FLW-D25: a short one that asked or failed leaves the upkeep due as it was, for a long one;
 * not one without a pid, which may still run, unrecorded: a second session would start beside it.
 */
export const upkeepEnded = (task, { now, result, reason, question, pushed }) => {
  const { upkeep, ...rest } = task;
  const record = {
    base: upkeep.base,
    tip: upkeep.tip,
    baseTip: upkeep.baseTip,
    failure: upkeep.failure,
    ...kindAndSize(upkeep),
    session: upkeep.session,
    startedAt: upkeep.startedAt,
    endedAt: now.toISOString(),
    result,
    reason,
    ...(pushed ? { pushed } : {}),
  };
  const recorded = { ...rest, upkeeps: [...(task.upkeeps ?? []), record] };
  if (result === "done") return { ...followed(recorded, { tip: pushed, now }), workTip: pushed };
  // "merged": the branch was merged while the session ran; nothing pushed, the next step retires it.
  if (result === "stopped" || result === "quota" || result === "merged") return recorded;
  if (upkeep.kind === "short" && upkeep.pid !== undefined) return upkeepDue(recorded, { ...upkeep, now: new Date(upkeep.at) });
  const marked = notFollowing(recorded, { base: upkeep.base, reason: `${failureText(upkeep.failure)}; the upkeep session: ${reason}`, baseTip: upkeep.baseTip, tip: upkeep.tip, now });
  return question ? { ...marked, notFollowing: { ...marked.notFollowing, question } } : marked;
};

/** ROL-R8: what a session's prompt says of the corrector's worktree, its folder, and of the branch it works for. */
export const folderText = (folder, branch) => `Your folder is ${folder}, a worktree kept for this work, on no branch: work there, for ${branch}, and leave the project's own checkout alone.`;

/** ROL-Q16: what else it says to a session that runs the checks. */
export const INSTALL_TEXT = "What the checks need may not be installed in that folder yet: install it there, the way the project says.";

/** ROL-R9: how a conflict of `branch` with `base` reads in the corrector's worktree. */
export const conflictStyleText = (branch, base) => `Each conflict shows three texts: ${branch}'s after <<<<<<<, the one both sides started from after |||||||, ${base}'s after =======. Compare each side with the middle one to see what it changed.`;

/**
 * FLW-R5: the upkeep session's prompt: what was merged, what failed, resolve that and nothing else, how to answer.
 * FLW-D16: with --no-edit alone git keeps its "# Conflicts:" lines in the message, and the host then holds the merge.
 */
export const upkeepPrompt = ({ project, task, upkeep, outcomePath, checkCommand, fullCheckCommand = null, checkLog, folder, rules }) => {
  const merged = `origin/${upkeep.base} (${short(upkeep.baseTip)}) was merged into ${task.branch} (${short(upkeep.tip)})`;
  const what =
    upkeep.failure.kind === "conflict"
      ? `${merged} and conflicts in ${listed(upkeep.failure.files)}. The merge is in progress, HEAD detached at the branch's tip: resolve the conflicts and conclude the merge commit with exactly \`git commit --no-edit --cleanup=strip\` (its message must stay the one line prepared, without the conflicts git lists under it). ${conflictStyleText(task.branch, upkeep.base)}`
      : `${merged} cleanly (the merge commit is HEAD, detached), then the check failed: ${upkeep.failure.reason}. Its output is in ${checkLog}. Make \`${checkCommand}\` pass again, in a commit on top of the merge.`;
  return [
    `You are an upkeep session of the director of ${project}, working unattended: the branch ${task.branch} (task ${task.id}) is being brought up to ${upkeep.base}. Follow the project's AGENTS.md${rules ? `; the director's rules are in ${rules}` : ""}.`,
    `${folderText(folder, task.branch)} ${INSTALL_TEXT}`,
    what,
    "Resolve that and nothing else: no new feature, no refactoring, no change the merge doesn't need. Keep both sides' intent. A merge commit, never a rebase; don't switch branch, don't reset, don't push: the loop checks, pushes and records your result. It refuses a result with any other branch merged in, or when a local branch was made, moved or deleted: merge no other branch, and leave the local branches as they are.",
    fullCheckAdvice(fullCheckCommand),
    `Before you end, write ${outcomePath} as JSON: {"outcome": "done", "summary": "<what you resolved and how>"} when the merge is concluded and committed, or {"outcome": "blocked", "summary": "<where it stands>", "question": "<one question for the user, with your recommended answer>"} when it needs the user's judgment (two designs that can't both stand, say).`,
  ]
    .filter(Boolean)
    .join("\n\n");
};
