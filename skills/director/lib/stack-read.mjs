// What the director's folder and the mailbox, as last fetched, say of the delivered branches: their stacks, what the big
// tests must know of them, and which check a branch needs (spec docs/specs/CHK-full-checks.md, CHK-D8, CHK-D10, CHK-D13).
// Reads only: I/O, shared by the loop, a session's full check and the request for the big tests (CHK-D12). `paths`: { folder (the director's), tasks (its task files' folder), checkout }.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checksRecordPath } from "./checks-record.mjs";
import { parseCorrectionName } from "./corrections.mjs";
import { changedPaths, changesOnlyDocuments } from "./documents.mjs";
import { readIfPresent, readTasks } from "./files.mjs";
import { followBase, followDue, followOrder } from "./follow.mjs";
import { git } from "./git.mjs";
import { contains, mergedTasks } from "./merged.mjs";
import { fullVerdict, isDocumentsRecord, stacksOf } from "./stack-check.mjs";
import { suiteRecordPath, suiteVerdict } from "./suite.mjs";

/** The mailbox's branches and their tips, as last fetched; null when git can't read them. */
const readFetchedTips = (checkout) => {
  const refs = git(checkout, "for-each-ref", "--format=%(refname:lstrip=3) %(objectname)", "refs/remotes/origin/");
  if (refs.status !== 0) return null;
  return new Map(refs.out.split("\n").filter(Boolean).map((line) => line.split(" ")).filter(([name]) => name !== "HEAD"));
};

/** The mailbox's branches and their tips, as last fetched: none when git can't read them. */
export const fetchedTips = (checkout) => readFetchedTips(checkout) ?? new Map();

/** The checks record of a branch as the director's folder holds it; undefined when missing or unreadable. */
export const readChecksRecord = (paths, branch) => {
  try {
    return JSON.parse(readIfPresent(join(paths.folder, checksRecordPath(branch))) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
};

/** CHK-D13: the paths a commit changes against its branch's base, as last fetched, both sides of a rename; null when git can't tell. */
const readChangedPaths = (checkout, base, commit) => {
  const diff = git(checkout, "diff", "--name-status", "--no-renames", "--ignore-submodules=none", "-z", `origin/${base}...${commit}`);
  return diff.status === 0 ? changedPaths(diff.out) : null;
};

/**
 * CHK-D13: the check a commit of a branch needs before it is delivered: { level, name, settings }: "full", or "documents" when it
 * changes only documents against `base`; `name`: what that check is called; `settings`: the project's, whose full check is
 * then its light one. Without a light check, every branch needs the full one.
 */
export const checkNeeded = (checkout, settings, { base, commit }) => {
  const { checkCommand, fullCheckCommand, documentPaths } = settings;
  const isDocumentsOnly = checkCommand !== null && fullCheckCommand !== null && changesOnlyDocuments(readChangedPaths(checkout, base, commit), documentPaths);
  return isDocumentsOnly ? { level: "documents", name: "light check", settings: { ...settings, fullCheckCommand: checkCommand } } : { level: "full", name: "full check", settings };
};

/**
 * CHK-D8: the done, unmerged tasks as their stacks' checks need them: { tasks, tips, stacks (stacksOf's), recordOf(id),
 * verdictOf(id), isDocumentsOnly(id) (CHK-D13) }, their records read now.
 */
export const readStacks = (paths, tips, merged) => {
  const tasks = readTasks(paths.tasks);
  const order = followOrder(tasks, merged);
  const records = new Map(order.map((id) => [id, readChecksRecord(paths, tasks[id].branch)]));
  const bases = new Map(order.map((id) => [id, followBase(tasks[id], tasks, merged)]));
  const recordOf = (id) => records.get(id);
  return {
    tasks,
    tips,
    stacks: stacksOf({ order, tasks, bases, tips, contains: (lower, upper) => contains(paths.checkout, lower, upper) }),
    recordOf,
    verdictOf: (id) => fullVerdict(recordOf(id), tips.get(tasks[id].branch)),
    isDocumentsOnly: (id) => isDocumentsRecord(recordOf(id), tips.get(tasks[id].branch)),
  };
};

/** followDue on this checkout's commits; `tips` is updated after each push, so a branch sees its base's new tip. */
export const followDueIn = (checkout, tips, task, base) => followDue(task, base, { tips, contains: (lower, upper) => contains(checkout, lower, upper) });

export const correctionsFolder = (paths) => join(paths.folder, "corrections");

/** FLW-D19: the pending corrections' names: the files of corrections/ itself (done/ and refused/ are folders). */
export const pendingCorrections = (paths) => {
  const folder = correctionsFolder(paths);
  return existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile() && !entry.name.startsWith(".")).map((entry) => entry.name) : [];
};

/** The record of a branch's big tests; undefined when there is none or it can't be read. */
export const readSuiteRecord = (paths, branch) => {
  try {
    return JSON.parse(readIfPresent(join(paths.folder, suiteRecordPath(branch))) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
};

/**
 * CHK-D10, CHK-D11: the delivered branches as their big tests need them (what suite.mjs knows a stack by), with `merged`, the
 * merged tasks' ids, and `records`: each stacked task's record of its big tests, by id. Null when
 * the mailbox's branches can't be read: that is no mailbox without branches. Nothing is fetched.
 */
export const readSuiteView = (paths, { suiteWhen }) => {
  const { checkout } = paths;
  const fetched = readFetchedTips(checkout);
  if (fetched === null) return null;
  const merged = mergedTasks(checkout, readTasks(paths.tasks), { fetch: false });
  const { tasks, tips, stacks, verdictOf: fullVerdictOf, isDocumentsOnly } = readStacks(paths, fetched, merged);
  const records = new Map([...new Set(stacks.flat())].map((id) => [id, readSuiteRecord(paths, tasks[id].branch)]));
  const suiteVerdictOf = (id) => suiteVerdict(records.get(id), tips.get(tasks[id].branch));
  const followsSoon = (id) => followDueIn(checkout, tips, tasks[id], followBase(tasks[id], tasks, merged)).decision === "refresh";
  const pending = new Set(pendingCorrections(paths).map((name) => parseCorrectionName(name)?.id));
  const correctionPending = (id) => pending.has(id);
  const hasOpenBase = (id) => followBase(tasks[id], tasks, merged) !== "main";
  const failsBelow = (id) => {
    const base = followBase(tasks[id], tasks, merged);
    const baseTip = tips.get(base);
    return base !== "main" && suiteVerdict(readSuiteRecord(paths, base), baseTip) === "failed" && contains(checkout, baseTip, tips.get(tasks[id].branch));
  };
  return { stacks, tasks, tips, when: suiteWhen, merged, records, suiteVerdictOf, fullVerdictOf, followsSoon, correctionPending, hasOpenBase, failsBelow, isDocumentsOnly };
};
