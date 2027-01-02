// The big tests asked for by the user, `nbs director suite` (spec docs/specs/CHK-full-checks.md, CHK-R2, CHK-D12): the
// request's file, the queue entries it asks for, and when it is over. Pure: director-suite.mjs writes the request, the loop
// runs what it asks for and removes it.
//
// A request: { at, branch? }, its time and the branch asked for, every stack without one. No other state is kept: what it
// still asks for is read from the results, judged before it or since.
import { wasDelivered } from "./delivered.mjs";
import { taskOfBranch } from "./follow.mjs";
import { isRetired } from "./retire.mjs";
import { checkedPart, codeBranches } from "./stack-check.mjs";
import { FULL_CHECK_FIRST, isPutOff, isSame, nextEntry, suiteStacks, testedPart, whyWaits } from "./suite.mjs";

/** How the requests' names start, in the director's folder: one file each, so that none replaces another. An .nbs- name: never committed. */
export const SUITE_REQUEST = ".nbs-suite-request-";
export const suiteRequestName = (date, pid) => `${SUITE_REQUEST}${date.getTime()}-${pid}`;
export const suiteRequestText = (request) => `${JSON.stringify(request)}\n`;

/** A request from its file's text, its time as toISOString writes it, since times are compared as text; or null, for one later than `now` too. */
export const parseSuiteRequest = (text, now) => {
  try {
    const { at, branch } = JSON.parse(text);
    // NaN is not below now either.
    if (typeof at !== "string" || !(Date.parse(at) <= now.getTime()) || !["string", "undefined"].includes(typeof branch)) return null;
    return { at: new Date(at).toISOString(), ...(branch === undefined ? {} : { branch }) };
  } catch {
    return null;
  }
};

/** What a request is for, in words. */
export const requestTarget = ({ branch }) => branch ?? "every stack";

/** Whether a delivered branch is in no stack only while its task works on it again (a correction). */
const comesBack = (task, merged) => wasDelivered(task) && !isRetired(task) && !merged.has(task.id) && ["running", "waiting"].includes(task.state);

/** Why a branch that is in no stack can't be run, or undefined when it is waited for. */
const whyGone = (branch, { tasks, merged }) => {
  const task = taskOfBranch(tasks, branch);
  if (task === undefined) return `${branch}: no task has this branch`;
  if (isRetired(task) || merged.has(task.id)) return `${branch} is merged`;
  if (!wasDelivered(task)) return `${branch} is not delivered yet`;
  if (task.state === "blocked") return `the task of ${branch} is blocked: it waits for an answer`;
  return comesBack(task, merged) ? undefined : `${branch} is not in the mailbox`;
};

/**
 * What a request asks of a stack (the part up to the branch asked for): { entry }, a queue entry as wantedSuites makes them,
 * with `asked`, the request's time; or { why }, nothing. Its top alone says whether it lacks a pass; one that failed before the
 * request is run again.
 */
const askedOf = (upToAsked, request, view) => {
  const { tasks, tips, records, suiteVerdictOf, isDocumentsOnly } = view;
  const branchOf = (id) => tasks[id].branch;
  // CHK-D13: the code below the documents asked for.
  const stack = checkedPart(upToAsked, isDocumentsOnly);
  if (stack.length === 0) return { why: `${branchOf(upToAsked.at(-1))}: documents only, no big tests are needed` };
  const waits = whyWaits(stack, view);
  const tested = waits === undefined ? testedPart(stack, view) : codeBranches(stack, isDocumentsOnly);
  if (tested.length === 0) return { why: `no branch of the stack of ${branchOf(stack.at(-1))} passes the full check` };
  const top = tested.at(-1);
  const verdict = suiteVerdictOf(top);
  if (verdict === "passed") return { why: `${branchOf(top)} has its pass` };
  if (verdict === "failed" && records.get(top).at >= request.at) return { why: `${branchOf(top)} failed since it was asked for` };
  const memberOf = (id) => ({ id, branch: branchOf(id), tip: tips.get(branchOf(id)) });
  return { entry: { ...memberOf(top), covers: tested.map(memberOf), ...(waits === undefined ? {} : { waits }), asked: request.at } };
};

/** The stacks a request is for, each up to the branch asked for, and the branches it is for in no stack. */
const scopeOf = ({ branch }, view) => {
  const { stacks, tasks, merged } = view;
  if (branch === undefined) return { stacks: suiteStacks(view), awaited: Object.values(tasks).filter((task) => comesBack(task, merged)).map((task) => task.branch) };
  // Under two tops, the same stack up to it.
  const stack = stacks.find((ids) => ids.some((id) => tasks[id].branch === branch));
  return stack === undefined ? { stacks: [], awaited: [branch] } : { stacks: [stack.slice(0, stack.findIndex((id) => tasks[id].branch === branch) + 1)], awaited: [] };
};

/**
 * CHK-D12: what each request still asks for, on the stacks as readSuiteView gives them: { request, entries, awaited, isOver,
 * why, isGone? }: its queue entries; the branches whose task works on them again; whether nothing is left, and why then;
 * `isGone`: whether that is because the branch asked for can't be run.
 */
export const askedSuites = (view, requests) =>
  requests.map((request) => {
    const scope = scopeOf(request, view);
    const gone = request.branch === undefined || scope.awaited.length === 0 ? undefined : whyGone(request.branch, view);
    if (gone !== undefined) return { request, entries: [], awaited: [], isOver: true, why: gone, isGone: true };
    const answers = scope.stacks.map((stack) => askedOf(stack, request, view));
    const entries = answers.flatMap(({ entry }) => entry ?? []);
    const isOver = entries.length === 0 && scope.awaited.length === 0;
    const whys = [...new Set(answers.flatMap(({ why }) => why ?? []))];
    return { request, entries, awaited: scope.awaited, isOver, ...(isOver ? { why: ["nothing is left to run", ...whys].join("; ") } : {}) };
  });

/** The queue entries of every request (askedSuites), each run once, asked at the latest time. */
export const askedEntries = (answers) => {
  const all = answers.flatMap(({ entries }) => entries);
  const latest = (one) => all.filter((other) => isSame(one, other)).map(({ asked }) => asked).sort().at(-1);
  return all.filter((one, index) => all.findIndex((other) => isSame(one, other)) === index).map((one) => ({ ...one, asked: latest(one) }));
};

/** What the queue should hold: what was asked for, then what suiteWhen wants (wantedSuites), each tip once. */
export const withAsked = (wanted, asked) => [...asked, ...wanted.filter((one) => !asked.some((other) => isSame(one, other)))];

/**
 * CHK-D12: what the requests call for before any new item: { run }, the entry to run; { checkFirst }, the ids of the stacks whose
 * full check comes before, unless it is put off; or null, nothing that can be done now.
 */
export const askedNext = (entries, now) => {
  if (entries.some((entry) => entry.run !== undefined)) return null;
  const asked = entries.filter((entry) => entry.asked !== undefined);
  const run = nextEntry(asked, { now });
  if (run !== undefined) return { run };
  const checkFirst = asked.filter(({ waits, notBefore }) => waits === FULL_CHECK_FIRST && !isPutOff(notBefore, now)).flatMap(({ covers }) => covers.map(({ id }) => id));
  return checkFirst.length > 0 ? { checkFirst } : null;
};
