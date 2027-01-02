// A project's big tests, its suite (`suiteCommand`), one run at a time in their queue (spec docs/specs/CHK-full-checks.md,
// CHK-R2, CHK-R4, CHK-D10): what enters the queue, what runs next, what a run's end says and what is recorded; then, down a
// stack that fails, the branch at fault (CHK-R5, CHK-D11). Pure: suite-run.mjs starts and ends the runs, the loop reads and
// writes the files.
//
// An entry: { id, branch, tip, covers, queuedAt }, the branch to run on and the branches a pass stands for, { id, branch,
// tip } each, bottom first, itself last. `waits`: why it can't run yet; `notBefore` and `reason`: when it is tried again after
// a run that judged nothing, and why; `asked`: when the user last asked for it (CHK-D12, suite-request.mjs); `run`: the run
// under way.
import { NOT_NEEDED } from "./documents.mjs";
import { ENVIRONMENT_EXIT, flakyNote, flakyPart, runsAgain } from "./full-check.mjs";
import { checkedStacks, codeBranches, stackPlan, stackWaits } from "./stack-check.mjs";

const HOUR_MS = 3_600_000;

/** The queue, in the director's folder: { entries }. The loop's own, committed there. */
export const SUITE_QUEUE = "suite-queue.json";
/** The folder of the results; it is there as soon as the loop knows the big tests, which the host reads as a sign (CHK-D10, Contracts). */
export const SUITES = "suites";
/** Where a branch's result goes in the director's folder: suites/<type>/<slug>.json. */
export const suiteRecordPath = (branch) => `${SUITES}/${branch}.json`;
/** How long an entry whose run judged nothing waits, so that it doesn't hold the tasks again and again. */
export const RETRY_MS = HOUR_MS;

const isEntry = (value) => typeof value?.branch === "string" && typeof value.tip === "string" && Array.isArray(value.covers);

/** The entries of the queue's file (undefined: no file); none when it can't be read: what is wanted enters again. */
export const parseQueue = (text) => {
  try {
    const entries = JSON.parse(text)?.entries;
    return Array.isArray(entries) && entries.every(isEntry) ? entries : [];
  } catch {
    return [];
  }
};

/** What a branch's record says at `tip`: "passed", "failed" (being corrected or not), or undefined when it says nothing of it. */
export const suiteVerdict = (record, tip) => {
  if (record?.sha !== tip) return undefined;
  if (record.state === "passed") return "passed";
  return ["failed", "correcting", "failing"].includes(record.state) ? "failed" : undefined;
};

// What a stack is known by, for its big tests (wantedSuites, suiteFaults): `stacks`: stacksOf's; `suiteVerdictOf(id)`,
// `fullVerdictOf(id)`: each branch's verdicts at its tip; `followsSoon(id)`: whether its branch is about to be refreshed;
// `correctionPending(id)`: whether a correction of it is still to run; `hasOpenBase(id)`: whether it is built on an unmerged branch;
// `failsBelow(id)`: whether that branch, whose tip it holds, is already known to fail; `isDocumentsOnly(id)`: whether it changes only
// documents (CHK-D13): the big tests are never for it, and it only counts for what may move the code above it.

/** Why a stack waits whose full check has not been run at its tips. */
export const FULL_CHECK_FIRST = "its stack's full check comes first";

/** Why a stack's big tests can't run yet: its tips are about to change, or its full check comes first; undefined when they can. */
export const whyWaits = (stack, { tasks, fullVerdictOf, followsSoon, correctionPending, isDocumentsOnly }) => {
  if (stackWaits(stack, tasks)) return "a session may move its stack";
  if (stack.some(correctionPending)) return "a correction of its stack comes first";
  if (stack.some(followsSoon)) return "its stack follows its base first";
  return stackPlan(stack, fullVerdictOf, isDocumentsOnly).run === undefined ? undefined : FULL_CHECK_FIRST;
};

/** CHK-D13: the stacks the big tests are for (checkedStacks): one about to move doesn't stand for another that isn't. */
export const suiteStacks = (view) => checkedStacks(view.stacks, view.isDocumentsOnly, (stack) => ![undefined, FULL_CHECK_FIRST].includes(whyWaits(stack, view)));

/** The part of a stack the big tests are for: its code branches, up to the highest that passes the full check. */
export const testedPart = (stack, { fullVerdictOf, isDocumentsOnly }) => {
  const code = codeBranches(stack, isDocumentsOnly);
  return code.slice(0, code.map(fullVerdictOf).lastIndexOf("pass") + 1);
};

const AS_FULL_CHECK = { passed: "pass", failed: "fail" };
/**
 * CHK-D11: what the failures of a stack, in its `tested` part (testedPart), call for: { run }, the branch to run next, by halves as
 * its full check is traced (stackPlan); { fault }, the lowest that fails, once known; or {}, none fails. Up to its highest failure: a
 * branch added above it says nothing of it, and a pass above doesn't clear a branch that fails by itself. {} too when the branch the
 * stack is built on, in no stack (its task is blocked), is known to fail and none passes since: the failure is that one's.
 */
const suiteTrace = (stack, tested, { suiteVerdictOf, failsBelow }) => {
  const verdicts = tested.map(suiteVerdictOf);
  const failing = tested.slice(0, verdicts.lastIndexOf("failed") + 1);
  if (failing.length === 0 || (failsBelow(stack[0]) && !verdicts.slice(0, failing.length).includes("passed"))) return {};
  const { run, fault } = stackPlan(failing, (id) => AS_FULL_CHECK[suiteVerdictOf(id)]);
  return run === undefined ? { fault } : { run };
};

/**
 * CHK-D11: the lowest branch that fails of each stack where it is known, and that isn't about to move: their ids, each once. Not
 * the lowest of a stack cut from its unmerged base (whose task is blocked, or that it can't follow): the fault may be below.
 */
export const suiteFaults = (view) => {
  const faultOf = (stack) => {
    if (whyWaits(stack, view) !== undefined) return undefined;
    const tested = testedPart(stack, view);
    const { fault } = suiteTrace(stack, tested, view);
    return fault === tested[0] && view.hasOpenBase(stack[0]) ? undefined : fault;
  };
  return [...new Set(suiteStacks(view).map(faultOf).filter((id) => id !== undefined))];
};

/**
 * CHK-D10: what the queue should hold, by `suiteWhen`: [{ id, branch, tip, covers, waits? }]. A stack is run on its highest branch
 * that passes the full check; one that failed, on the next branch of its trace (CHK-D11), whatever `when` says; with `branch`, each
 * has its own run anyway.
 */
export const wantedSuites = (view) => {
  const { tasks, tips, when, suiteVerdictOf, fullVerdictOf, isDocumentsOnly } = view;
  const memberOf = (id) => ({ id, branch: tasks[id].branch, tip: tips.get(tasks[id].branch) });
  /** The runs of a stack, each the ids it covers. */
  const runsOf = (stack, waits) => {
    const tested = waits === undefined ? testedPart(stack, view) : codeBranches(stack, isDocumentsOnly);
    if (when === "branch") return tested.filter((id) => waits !== undefined || fullVerdictOf(id) === "pass").map((id) => [id]);
    const traced = waits === undefined ? suiteTrace(stack, tested, view).run : undefined;
    if (traced !== undefined) return [tested.slice(0, tested.indexOf(traced) + 1)];
    return when === "asked" || tested.length === 0 ? [] : [tested];
  };
  const wanted = suiteStacks(view).flatMap((stack) => {
    const waits = whyWaits(stack, view);
    return runsOf(stack, waits)
      .filter((ids) => suiteVerdictOf(ids.at(-1)) === undefined)
      .map((ids) => ({ ...memberOf(ids.at(-1)), covers: ids.map(memberOf), ...(waits === undefined ? {} : { waits }) }));
  });
  return wanted.filter(({ id }, index) => wanted.findIndex((other) => other.id === id) === index);
};

/** Whether two entries are for the same run: the same branch at the same tip. */
export const isSame = (one, other) => one.branch === other.branch && one.tip === other.tip;
const shareABranch = (one, other) => one.covers.some(({ id }) => other.covers.some((member) => member.id === id));

/**
 * CHK-D10: the queue once it holds what is `wanted`: the running entry stays; one still wanted keeps its place; one whose
 * stack moved gives it to the stack's new top; the others leave, and what is new comes last. CHK-D12: what was asked for goes
 * before the rest, and isn't put off by a run that judged nothing before it was asked, nor by a full check once it has passed.
 */
export const queueAfter = (entries, wanted, now) => {
  const askedAt = (entry) => wanted.find((one) => isSame(entry, one))?.asked;
  const running = entries.filter((entry) => entry.run !== undefined).map((entry) => (askedAt(entry) === undefined ? entry : { ...entry, asked: askedAt(entry) }));
  const waiting = entries.filter((entry) => entry.run === undefined);
  const open = wanted.filter((one) => !running.some((entry) => isSame(entry, one)));
  const isQueued = (one) => waiting.some((entry) => isSame(entry, one));
  const { kept, left } = waiting.reduce(
    ({ kept, left }, entry) => {
      const same = left.find((one) => isSame(one, entry));
      const next = same ?? left.find((one) => !isQueued(one) && shareABranch(one, entry));
      if (next === undefined) return { kept, left };
      const isAskedSince = next.asked !== undefined && entry.notBefore !== undefined && Date.parse(next.asked) > Date.parse(entry.notBefore) - RETRY_MS;
      const isCheckedSince = entry.waits === FULL_CHECK_FIRST && next.waits !== FULL_CHECK_FIRST;
      const held = same !== undefined && entry.notBefore !== undefined && !isAskedSince && !isCheckedSince ? { notBefore: entry.notBefore, reason: entry.reason } : {};
      return { kept: [...kept, { ...next, queuedAt: entry.queuedAt, ...held }], left: left.filter((one) => one !== next) };
    },
    { kept: [], left: open },
  );
  const next = [...kept, ...left.map((one) => ({ ...one, queuedAt: now.toISOString() }))];
  return [...running, ...next.filter(({ asked }) => asked !== undefined), ...next.filter(({ asked }) => asked === undefined)];
};

/** Whether an entry put off until `notBefore` still is. */
export const isPutOff = (notBefore, now) => notBefore !== undefined && Date.parse(notBefore) > now.getTime();

/** CHK-D10: the entry to run now, or undefined: none while one runs; only of the stacks holding one of `ids`, when given. */
export const nextEntry = (entries, { now, ids }) => {
  if (entries.some((entry) => entry.run !== undefined)) return undefined;
  const isReady = ({ waits, notBefore }) => waits === undefined && !isPutOff(notBefore, now);
  return entries.find((entry) => isReady(entry) && (ids === undefined || entry.covers.some(({ id }) => ids.includes(id))));
};

/** CHK-D10: what is left of suiteHours (`hours`) since the entry's first run started, in milliseconds: the same limit for its two runs. */
export const runTimeLeft = ({ startedAt, hours }, now) => Math.max(0, Math.round(Date.parse(startedAt) + hours * HOUR_MS - now.getTime()));

const WAS_KILLED_FROM_OUTSIDE = ["SIGTERM", "SIGINT"];

/**
 * CHK-D10: what the end of an entry's run says: { state, note } (a verdict), { again, reason } (run it once more), { merged }, or
 * { unjudged }, why it says nothing of the code. `answer`: the watcher's (director-watched-check), undefined when it
 * left none. A run past its time limit is a failure: unjudged, it would take as long again.
 */
export const runEnd = ({ number, runs, hours, log, firstLog }, answer) => {
  if (answer === undefined) return { unjudged: "it ended without an answer" };
  const { status, signal, timedOut, merged, stopped } = answer;
  if (merged) return { merged: true };
  const failed = (why) => ({ state: "failed", note: firstLog === undefined ? `suite: failed (${why})` : `suite: failed at both its runs (${why}; logs: ${firstLog}, then ${log})` });
  if (timedOut) return failed(`ended at its time limit, ${hours} h`);
  if (stopped || WAS_KILLED_FROM_OUTSIDE.includes(signal)) return { unjudged: "it was stopped" };
  if (status === ENVIRONMENT_EXIT) return { unjudged: `its environment failed (exit ${ENVIRONMENT_EXIT})` };
  if (status === 0) return { state: "passed", note: firstLog === undefined ? "suite: passed" : flakyNote(firstLog, "suite") };
  const why = status === null ? `killed, ${signal}` : `exit ${status}`;
  return number < runs && runsAgain({ status }) ? { again: true, reason: why } : failed(why);
};

/** What the log says of a verdict: its note, in words of its own. */
export const verdictText = ({ note }) => `the big tests ${note.slice("suite: ".length).replace(/^(failed[^(]*) \((.*)\)$/, "$1: $2")}`;

/**
 * CHK-D10: the records of a verdict, [{ branch, record }], the top's last: a failure's for the branch it ran on; a pass's for
 * every branch it covers that has no verdict at its tip, each with its own tip (`verdictOf(id)`). Written in this order, up to the first that can't be: without its record, the top
 * is run again, and the others with it.
 */
export const suiteRecords = ({ id, covers }, { state, note, at, command, log }, verdictOf) => {
  const top = covers.at(-1);
  const time = at.toISOString();
  const flaky = flakyPart(note) === undefined ? "" : `, ${flakyPart(note)}`;
  const recordOf = (member, said) => ({ branch: member.branch, record: { sha: member.tip, state, at: time, kind: command, log, note: said } });
  const below = state === "passed" ? covers.filter((member) => member.id !== id && verdictOf(member.id) === undefined) : [];
  return [...below.map((member) => recordOf(member, `suite: passed through ${top.branch} at ${time}${flaky}`)), recordOf(top, note)];
};

/** CHK-D13: the record of the big tests of a branch that changes only documents: none ran, none is needed. */
export const suiteNotNeeded = ({ tip, command, at }) => ({ sha: tip, state: "passed", at: at.toISOString(), kind: command, log: "", note: `suite: ${NOT_NEEDED}` });

/** CHK-D10: the status file's `suite`: what runs and since when, what waits and why, when each was asked for (CHK-D12), the tips that failed (absent when none), as given. */
export const suiteStatus = ({ when, entries, failed }) => {
  const running = entries.find((entry) => entry.run !== undefined);
  const whyOf = ({ waits, notBefore, reason }) => waits ?? (notBefore === undefined ? undefined : `${reason}: tried again after ${notBefore}`);
  const askedOf = ({ asked }) => (asked === undefined ? {} : { asked });
  const waiting = entries
    .filter((entry) => entry.run === undefined)
    .map((entry) => ({ branch: entry.branch, tip: entry.tip, since: entry.queuedAt, ...askedOf(entry), ...(whyOf(entry) === undefined ? {} : { why: whyOf(entry) }) }));
  return {
    when,
    ...(running === undefined ? {} : { running: { branch: running.branch, tip: running.tip, since: running.run.startedAt, run: running.run.number, ...askedOf(running) } }),
    waiting,
    ...(failed.length > 0 ? { failed } : {}),
  };
};
