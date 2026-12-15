// FLW-S3: the upkeep session (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R5, R6, FLW-D18). A refresh
// whose merge conflicts or whose check fails gets one session on the upkeep role's model, in the checkout, at the merge.
// Pure: the loop runs git, the gate, claude, the check and the push.
import { followed, notFollowing } from "./follow.mjs";
import { readAnswer } from "./tasks.mjs";

const HOUR_MS = 3_600_000;
const UPKEEP_RULES = "~/.claude/skills/director/SKILL.md";

/** Paths for a line: the first 20, then how many more. */
const listed = (paths) => (paths.length > 20 ? `${paths.slice(0, 20).join(", ")} and ${paths.length - 20} more` : paths.join(", "));

/** What the refresh found, in words: the conflicting files, or the check's failure. */
const failureText = (failure) => (failure.kind === "conflict" ? `merge conflict in ${listed(failure.files)}` : failure.reason);

/**
 * FLW-R5: the task once its refresh needs a session: `upkeep` {state "due", base, tip (the branch's tip tried),
 * baseTip, failure ({kind "conflict", files} or {kind "check", reason}), at}. It waits there for the quota gate.
 */
export const upkeepDue = (task, { base, tip, baseTip, failure, now }) => ({ ...task, upkeep: { state: "due", base, tip, baseTip, failure, at: now.toISOString() } });

/**
 * FLW-R5: the task once its upkeep session started: `upkeep` state "running", with the session's log name, its pid and
 * identity (startTicks, bootId), when it started, and what the checkout had before (`returnTo`: {branch, sha}).
 */
export const upkeepStarted = (task, { now, session, pid, identity = {}, returnTo }) => ({
  ...task,
  upkeep: { ...task.upkeep, state: "running", session, pid, startTicks: identity.startTicks, bootId: identity.bootId, startedAt: now.toISOString(), returnTo },
});

/**
 * FLW-R5: how the running upkeep session stands, as DIR-R11 judges an attempt: null while it lives within taskHours;
 * else {result: stopped | failed | quota | done | blocked, reason, question?}.
 */
export const judgeUpkeep = ({ upkeep, now, alive, taskHours, quotaRefused, stopRequested, outcomeText }) => {
  if (stopRequested && alive) return { result: "stopped", reason: "a stop was requested" };
  if (alive && now - new Date(upkeep.startedAt) > taskHours * HOUR_MS) return { result: "failed", reason: `the session ran past ${taskHours} hours` };
  if (alive) return null;
  const { reviewTime: _unused, ...answer } = readAnswer(outcomeText);
  if (quotaRefused && answer.result === "failed") return { result: "quota", reason: "the subscription's limit ended the session" };
  return answer;
};

/**
 * FLW-R5: why what a session left in the checkout can't be pushed, or null: the merge still in progress, changes not
 * committed, or a commit that lacks the branch's tip or the base's tip.
 */
export const resultProblem = ({ mergeInProgress, dirty, hasTip, hasBaseTip }) => {
  if (mergeInProgress) return "the session left the merge in progress, not concluded";
  if (dirty) return "the session left changes not committed";
  if (!hasTip) return "the session's commit lacks the branch's tip: its own work";
  if (!hasBaseTip) return "the session's commit lacks the base's tip it was to merge";
  return null;
};

/**
 * FLW-R5, R6, FLW-D18: the task once its upkeep session ended, `upkeep` gone and the session added to `upkeeps`:
 * done (`pushed`: the tip pushed): following, its tip and work tip the pushed one (FLW-D12); blocked or failed: marked
 * as not following that pair (FLW-R6), the session's question when it asked one; stopped or quota: unmarked, the pair
 * tried again later.
 */
export const upkeepEnded = (task, { now, result, reason, question, pushed }) => {
  const { upkeep, ...rest } = task;
  const record = {
    base: upkeep.base,
    tip: upkeep.tip,
    baseTip: upkeep.baseTip,
    failure: upkeep.failure,
    session: upkeep.session,
    startedAt: upkeep.startedAt,
    endedAt: now.toISOString(),
    result,
    reason,
    ...(pushed ? { pushed } : {}),
  };
  const recorded = { ...rest, upkeeps: [...(task.upkeeps ?? []), record] };
  if (result === "done") return { ...followed(recorded, { tip: pushed, now }), workTip: pushed };
  if (result === "stopped" || result === "quota") return recorded;
  const marked = notFollowing(recorded, { base: upkeep.base, reason: `${failureText(upkeep.failure)}; the upkeep session: ${reason}`, baseTip: upkeep.baseTip, tip: upkeep.tip, now });
  return question ? { ...marked, notFollowing: { ...marked.notFollowing, question } } : marked;
};

/** FLW-R5: the upkeep session's prompt: what was merged, what failed, resolve that and nothing else, how to answer. */
export const upkeepPrompt = ({ project, task, upkeep, outcomePath, checkCommand, checkLog }) => {
  const merged = `origin/${upkeep.base} (${upkeep.baseTip.slice(0, 12)}) was merged into ${task.branch} (${upkeep.tip.slice(0, 12)})`;
  const what =
    upkeep.failure.kind === "conflict"
      ? `${merged} and conflicts in ${listed(upkeep.failure.files)}. The merge is in progress, HEAD detached at the branch's tip: resolve the conflicts and conclude the merge commit (git commit --no-edit).`
      : `${merged} cleanly (the merge commit is HEAD, detached), then the check failed: ${upkeep.failure.reason}. Its output is in ${checkLog}. Make \`${checkCommand}\` pass again, in a commit on top of the merge.`;
  return [
    `You are an upkeep session of the director of ${project}, working unattended: the branch ${task.branch} (task ${task.id}) is being brought up to ${upkeep.base}. Follow the project's AGENTS.md; the director's rules are in ${UPKEEP_RULES}.`,
    what,
    "Resolve that and nothing else: no new feature, no refactoring, no change the merge doesn't need. Keep both sides' intent. A merge commit, never a rebase; don't switch branch, don't reset, don't push: the loop checks, pushes and records your result.",
    `Before you end, write ${outcomePath} as JSON: {"outcome": "done", "summary": "<what you resolved and how>"} when the merge is concluded and committed, or {"outcome": "blocked", "summary": "<where it stands>", "question": "<one question for the user, with your recommended answer>"} when it needs the user's judgment (two designs that can't both stand, say).`,
  ].join("\n\n");
};
