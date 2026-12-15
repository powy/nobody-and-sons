// FLW-S3: the upkeep session (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R5, R6, FLW-D18). A refresh
// whose merge conflicts or whose check fails gets one session on the upkeep role's model, in the checkout, at the merge.
// Pure: the loop runs git, the gate, claude, the check and the push.

const NOT_BUILT = "FLW-S3: not built yet";

/**
 * FLW-R5: the task once its refresh needs a session: `upkeep` {state "due", base, tip (the branch's tip tried),
 * baseTip, failure ({kind "conflict", files} or {kind "check", reason}), at}. It waits there for the quota gate.
 */
export const upkeepDue = (_task, { base: _base, tip: _tip, baseTip: _baseTip, failure: _failure, now: _now }) => {
  throw new Error(NOT_BUILT);
};

/**
 * FLW-R5: the task once its upkeep session started: `upkeep` state "running", with the session's log name, its pid and
 * identity (startTicks, bootId), when it started, and what the checkout had before (`returnTo`: {branch, sha}).
 */
export const upkeepStarted = (_task, { now: _now, session: _session, pid: _pid, identity: _identity, returnTo: _returnTo }) => {
  throw new Error(NOT_BUILT);
};

/**
 * FLW-R5: how the running upkeep session stands, as DIR-R11 judges an attempt: null while it lives within taskHours;
 * else {result: stopped | failed | quota | done | blocked, reason, question?}.
 */
export const judgeUpkeep = (_args) => {
  throw new Error(NOT_BUILT);
};

/**
 * FLW-R5: why what a session left in the checkout can't be pushed, or null: the merge still in progress, changes not
 * committed, or a commit that lacks the branch's tip or the base's tip.
 */
export const resultProblem = (_args) => {
  throw new Error(NOT_BUILT);
};

/**
 * FLW-R5, R6, FLW-D18: the task once its upkeep session ended, `upkeep` gone and the session added to `upkeeps`:
 * done (`pushed`: the tip pushed): following, its tip and work tip the pushed one (FLW-D12); blocked or failed: marked
 * as not following that pair (FLW-R6), the session's question when it asked one; stopped or quota: unmarked, the pair
 * tried again later.
 */
export const upkeepEnded = (_task, { now: _now, result: _result, reason: _reason, question: _question, pushed: _pushed }) => {
  throw new Error(NOT_BUILT);
};

/** FLW-R5: the upkeep session's prompt: what was merged, what failed, resolve that and nothing else, how to answer. */
export const upkeepPrompt = (_args) => {
  throw new Error(NOT_BUILT);
};
