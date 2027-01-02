// What nbs pr --check prints (spec docs/specs/SND-send-without-typing.md, SND-R2, SND-R3, SND-R4): one value per branch,
// and its two forms, the lines and the JSON document. What the checks of a batch find (BatchFacts) is described here for
// every form of nbs pr. Pure: pr-batch-io.mjs makes the checks (readBatch).
import { checksText, copyAgeText } from "./pr-checks-plan.ts";
import type { BranchChecks, BranchRecordFacts, ChecksState } from "./pr-checks-plan.ts";
import { conflictText, documentConflicts, mergesSkippedLines } from "./pr-conflicts-plan.ts";
import type { Conflict, MergeFacts, Unmergeable } from "./pr-conflicts-plan.ts";
import { titleTypeNote } from "./pr-plan.mjs";
import { problemTexts, realProblems, shownValue } from "./pr-problems-plan.ts";
import type { Problem } from "./pr-problems-plan.ts";
import { notReadyReasons } from "./pr-ready-plan.ts";
import type { LastPullRequest } from "./pr-ready-plan.ts";
import { documentSuite, suiteText } from "./pr-suite-plan.ts";
import type { BranchSuite, DocumentSuite } from "./pr-suite-plan.ts";
import { unreadTasksLines } from "./pr-vm-work-plan.ts";
import type { VmWork, VmWorkFacts } from "./pr-vm-work-plan.ts";
import { oneLine } from "./review-report-plan.mjs";

/**
 * Where an open pull request's head stands against the mailbox's tip. elsewhere: a commit neither the mailbox nor the
 * checkout has; unknown: GitHub gave no head.
 */
export type HeadPlace = "same" | "behind" | "ahead" | "diverged" | "elsewhere" | "unknown";

export type OpenPullRequest = { number: number; url: string | null; head: string | null; place: HeadPlace };

/** What the checks of a batch found (pr-batch-io.mjs, readBatch). */
export type BatchFacts = BranchRecordFacts & VmWorkFacts & MergeFacts & {
  /** the branches named, or every branch of the mailbox not in its main */
  names: string[];
  problems: Problem[];
  /** the branches whose title could be read */
  entries: Array<{ name: string; title: string }>;
  /** the branches to send; base null: not known */
  bases: Array<{ name: string; base: string | null }>;
  /** the branches already in main */
  nothing: Array<{ name: string }>;
  tips: Map<string, string>;
  /** the open pull requests, those of the bases left out of the names included */
  pullRequests: Map<string, OpenPullRequest>;
  /** the last pull request of each branch without an open one */
  lastPullRequests: Map<string, LastPullRequest>;
};

/**
 * One branch as the check found it. tip null: not in the mailbox; base and title null: not known, or not usable;
 * checks null: nothing to send (in main, or not in the mailbox).
 */
export type CheckedBranch = {
  branch: string;
  tip: string | null;
  base: string | null;
  title: string | null;
  pullRequest: OpenPullRequest | null;
  problems: Problem[];
  checks: BranchChecks | null;
  /** SND-R3: null as checks, or when the project names no suite, or its loop doesn't know it */
  suite: BranchSuite | null;
  /** SND-R9: the work its VM still has on it; empty without any */
  vmWork: VmWork[];
  /** SND-R13: why it can't be merged after the branches before it; null: it can, or wasn't tried */
  unmergeable: Unmergeable | null;
  inMain: boolean;
  /** SND-R5: why it isn't ready, one line each; empty when it is */
  notReady: string[];
};

/** SND-R2: the facts of a batch, branch by branch, in the order of the names. */
export const checkedBranches = ({ names, problems, entries, bases, nothing, tips, pullRequests, lastPullRequests, checks, suites, vmWork, unmergeable }: BatchFacts): CheckedBranch[] => {
  const branches = names.map((branch) => ({
    branch,
    tip: tips.get(branch) ?? null,
    base: bases.find(({ name }) => name === branch)?.base ?? null,
    title: entries.find(({ name }) => name === branch)?.title ?? null,
    pullRequest: pullRequests.get(branch) ?? null,
    problems: problems.filter((found) => found.branch === branch),
    checks: checks.get(branch) ?? null,
    suite: suites?.get(branch) ?? null,
    vmWork: vmWork.get(branch) ?? [],
    unmergeable: unmergeable?.get(branch) ?? null,
    inMain: nothing.some(({ name }) => name === branch),
  }));
  const reasons = notReadyReasons(branches, { pullRequests, lastPullRequests });
  return branches.map((branch) => ({ ...branch, notReady: reasons.get(branch.branch) ?? [] }));
};

/** Each place of a pull request's head, in words. */
export const PLACES: Record<HeadPlace, string> = {
  same: "at the mailbox's tip",
  behind: "behind the mailbox's tip",
  ahead: "with commits the mailbox's branch lacks",
  diverged: "each holding commits the other lacks",
  elsewhere: "with commits the mailbox's branch lacks",
  unknown: "its head not given by GitHub",
};

const branchLine = ({ branch, tip, base, title }: CheckedBranch): string => {
  if (tip === null) return shownValue(branch);
  const start = `${shownValue(branch)}  ${tip.slice(0, 7)} -> `;
  // The title whole: one longer than GitHub's 256 characters is a problem, never a title.
  return base === null ? `${start}(base not known)` : `${start}${shownValue(base)}  ${title === null ? "(no usable title)" : oneLine(title)}`;
};

const linesOf = (checked: CheckedBranch): string[] => {
  const { pullRequest, checks, suite, notReady, unmergeable } = checked;
  const typeNote = checked.title === null ? null : titleTypeNote(checked.branch, checked.title);
  // A branch in main has nothing to send; it can still have a problem of the checkout (checked out there).
  const first = checked.inMain ? `${shownValue(checked.branch)}'s tip is already in main: nothing to send` : branchLine(checked);
  return [first, ...(typeNote === null ? [] : [`  ${typeNote}`]), ...(pullRequest ? [`  pull request #${pullRequest.number} open, ${PLACES[pullRequest.place]}`] : []), ...problemTexts(checked.problems), ...(checks ? [`  checks: ${checksText(checks)}`] : []), ...(suite ? [`  suite: ${suiteText(suite)}`] : []), ...checked.vmWork.map(({ text }) => `  vm: ${text}`), ...(unmergeable ? [`  ${conflictText(unmergeable)}`] : []), ...(checked.inMain ? [] : [notReady.length ? `  not ready: ${notReady.join("; ")}` : "  ready"])];
};

/** SND-R5: how many branches are ready, not ready, and with problems, those in main aside; none: no line. */
const countLines = (branches: CheckedBranch[]): string[] => {
  const toSend = branches.filter(({ inMain }) => !inMain);
  const withProblems = toSend.filter(({ problems }) => realProblems(problems).length).length;
  const ready = toSend.filter(({ notReady }) => !notReady.length).length;
  const counts: Array<[number, string]> = [
    [ready, "ready"],
    [toSend.length - ready - withProblems, "not ready"],
    [withProblems, "with problems"],
  ];
  return toSend.length ? [counts.filter(([count]) => count).map(([count, what]) => `${count} ${what}`).join(", ")] : [];
};

/**
 * SND-R2, SND-R3, SND-R5: the list: the state copy's age, when a branch's checks are said; each branch with its title's
 * type when it isn't the branch's (SND-R8), its pull request, its problems, its checks, its suite when the project has
 * one, the work in its VM (SND-R9), what it conflicts with (SND-R13), and whether it is ready or why not; then the count.
 * tasksUnread: some task files of the copy weren't read; mergesSkipped: why no conflict was looked for.
 */
export const checkLines = (branches: CheckedBranch[], copyAge: number | null, { tasksUnread, mergesSkipped }: Pick<BatchFacts, "tasksUnread" | "mergesSkipped"> = {}): string[] => {
  if (!branches.length) return ["every branch of the mailbox is in its main: nothing to check"];
  return [...(branches.some(({ checks }) => checks) ? [copyAgeText(copyAge), ...unreadTasksLines(tasksUnread)] : []), ...mergesSkippedLines(mergesSkipped), ...branches.flatMap(linesOf), ...countLines(branches)];
};

/** SND-R4, SND-D5: one branch of the document. Every text may come from the VM or GitHub: its reader trusts none. */
export type DocumentBranch = {
  branch: string;
  tip: string | null;
  base: string | null;
  title: string | null;
  /** one line each, the checks that couldn't run included */
  problems: string[];
  checks: { state: ChecksState; at: string | null };
  /** absent when the project names no suite, when its loop doesn't know it, or when the branch has nothing to send */
  suite?: DocumentSuite;
  vmWork: string[];
  ready: boolean;
  notReady: string[];
  /** SND-R13: one at most; the files named as git names them */
  conflicts: Conflict[];
  pullRequest: { number: number; url: string | null; head: string | null } | null;
};

/** The document of nbs pr --check --json: under one version a field may be added, never removed or given another meaning. */
export type CheckDocument = { version: 1; project: string; at: string; copyAge: number | null; branches: DocumentBranch[] };

/** A problem's first line: the others are commands to finish by hand. */
const problemLine = ({ lines: [first], notChecked }: Problem): string => `${notChecked ? "not checked: " : ""}${oneLine(first)}`;

/** An open pull request as a document or a prepared plan gives it; null without one. */
export const documentPullRequest = (pullRequest: OpenPullRequest | null | undefined): DocumentBranch["pullRequest"] =>
  pullRequest ? { number: pullRequest.number, url: pullRequest.url, head: pullRequest.place === "unknown" ? null : pullRequest.head } : null;

/** A branch's checks, given the same way; none without a record. */
export const documentChecks = (checks: BranchChecks | null | undefined): DocumentBranch["checks"] => ({ state: checks?.state ?? "none", at: checks?.at ?? null });

const documentBranch = ({ branch, tip, base, title, problems, checks, suite, vmWork, notReady, unmergeable, pullRequest }: CheckedBranch): DocumentBranch => ({
  // The names and the title as they are, never cut: the reader finds a branch by its name, and JSON escapes them.
  branch,
  tip,
  base,
  title,
  problems: problems.map(problemLine),
  checks: documentChecks(checks),
  ...documentSuite(suite),
  vmWork: vmWork.map(({ text }) => text),
  ready: !notReady.length,
  notReady,
  conflicts: documentConflicts(unmergeable),
  pullRequest: documentPullRequest(pullRequest),
});

/** SND-R4: the same branches as checkLines prints, as one document. at: when the check was made (ISO 8601, UTC). */
export const checkDocument = (branches: CheckedBranch[], { project, at, copyAge }: { project: string; at: string; copyAge: number | null }): CheckDocument => ({
  version: 1,
  project,
  at,
  copyAge,
  branches: branches.map(documentBranch),
});
