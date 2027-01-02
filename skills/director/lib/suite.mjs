// A project's big tests, its suite (`suiteCommand`), one run at a time in their queue (spec docs/specs/CHK-full-checks.md,
// CHK-R2, CHK-R4, CHK-D10): what enters the queue, what runs next, what a run's end says and what is recorded. Pure:
// suite-run.mjs starts and ends the runs, the loop reads and writes the files.
//
// An entry: { id, branch, tip, covers, queuedAt }, the branch to run on and the branches a pass stands for, { id, branch,
// tip } each, bottom first, itself last. `waits`: why it can't run yet; `notBefore` and `reason`: when it is tried again after
// a run that judged nothing, and why; `run`: the run under way.
import { ENVIRONMENT_EXIT, flakyNote, flakyPart, runsAgain } from "./full-check.mjs";
import { stackPlan, stackWaits } from "./stack-check.mjs";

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

/**
 * CHK-D10: what the queue should hold, by `suiteWhen`: [{ id, branch, tip, covers, waits? }]. `stacks`: stacksOf's;
 * `suiteVerdictOf(id)`, `fullVerdictOf(id)`: each branch's verdicts at its tip; `followsSoon(id)`: whether its branch is about to
 * be refreshed. A stack is run on its highest branch that passes the full check.
 */
export const wantedSuites = ({ stacks, tasks, tips, when, suiteVerdictOf, fullVerdictOf, followsSoon }) => {
  if (when === "asked") return [];
  const memberOf = (id) => ({ id, branch: tasks[id].branch, tip: tips.get(tasks[id].branch) });
  const whyWaits = (stack) => {
    if (stackWaits(stack, tasks)) return "a session may move its stack";
    if (stack.some(followsSoon)) return "its stack follows its base first";
    return stackPlan(stack, fullVerdictOf).run === undefined ? undefined : "its stack's full check comes first";
  };
  const wanted = stacks.flatMap((stack) => {
    const waits = whyWaits(stack);
    const tested = waits === undefined ? stack.slice(0, stack.map(fullVerdictOf).lastIndexOf("pass") + 1) : stack;
    const runs = when === "branch" ? tested.filter((id) => waits !== undefined || fullVerdictOf(id) === "pass").map((id) => [id]) : [tested].filter((ids) => ids.length > 0);
    return runs
      .filter((ids) => suiteVerdictOf(ids.at(-1)) === undefined)
      .map((ids) => ({ ...memberOf(ids.at(-1)), covers: ids.map(memberOf), ...(waits === undefined ? {} : { waits }) }));
  });
  return wanted.filter(({ id }, index) => wanted.findIndex((other) => other.id === id) === index);
};

const isSame = (one, other) => one.branch === other.branch && one.tip === other.tip;
const shareABranch = (one, other) => one.covers.some(({ id }) => other.covers.some((member) => member.id === id));

/**
 * CHK-D10: the queue once it holds what is `wanted`: the running entry stays; one still wanted keeps its place; one whose
 * stack moved gives it to the stack's new top; the others leave, and what is new comes last.
 */
export const queueAfter = (entries, wanted, now) => {
  const running = entries.filter((entry) => entry.run !== undefined);
  const waiting = entries.filter((entry) => entry.run === undefined);
  const open = wanted.filter((one) => !running.some((entry) => isSame(entry, one)));
  const isQueued = (one) => waiting.some((entry) => isSame(entry, one));
  const { kept, left } = waiting.reduce(
    ({ kept, left }, entry) => {
      const same = left.find((one) => isSame(one, entry));
      const next = same ?? left.find((one) => !isQueued(one) && shareABranch(one, entry));
      if (next === undefined) return { kept, left };
      const held = same !== undefined && entry.notBefore !== undefined ? { notBefore: entry.notBefore, reason: entry.reason } : {};
      return { kept: [...kept, { ...next, queuedAt: entry.queuedAt, ...held }], left: left.filter((one) => one !== next) };
    },
    { kept: [], left: open },
  );
  return [...running, ...kept, ...left.map((one) => ({ ...one, queuedAt: now.toISOString() }))];
};

/** CHK-D10: the entry to run now, or undefined: none while one runs; only of the stacks holding one of `ids`, when given. */
export const nextEntry = (entries, { now, ids }) => {
  if (entries.some((entry) => entry.run !== undefined)) return undefined;
  const isReady = ({ waits, notBefore }) => waits === undefined && (notBefore === undefined || Date.parse(notBefore) <= now.getTime());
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

/** CHK-D10: the status file's `suite`: what runs and since when, what waits and why, the tips that failed (absent when none). */
export const suiteStatus = ({ when, entries, failed }) => {
  const running = entries.find((entry) => entry.run !== undefined);
  const whyOf = ({ waits, notBefore, reason }) => waits ?? (notBefore === undefined ? undefined : `${reason}: tried again after ${notBefore}`);
  const waiting = entries
    .filter((entry) => entry.run === undefined)
    .map((entry) => ({ branch: entry.branch, tip: entry.tip, since: entry.queuedAt, ...(whyOf(entry) === undefined ? {} : { why: whyOf(entry) }) }));
  return {
    when,
    ...(running === undefined ? {} : { running: { branch: running.branch, tip: running.tip, since: running.run.startedAt, run: running.run.number } }),
    waiting,
    ...(failed.length > 0 ? { failed } : {}),
  };
};
