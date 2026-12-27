// What nbs pr --check prints (spec docs/specs/SND-send-without-typing.md, SND-R2): one value per branch, and its lines.
// Pure: pr-check-io.ts makes the checks.
import { problemTexts, shownValue } from "./pr-problems-plan.ts";
import type { Problem } from "./pr-problems-plan.ts";
import { oneLine } from "./review-report-plan.mjs";

/** Where an open pull request's head stands against the mailbox's tip; unknown: GitHub gave no head. */
export type HeadPlace = "same" | "behind" | "elsewhere" | "unknown";

export type OpenPullRequest = { number: number; url: string | null; head: string | null; place: HeadPlace };

/** What the checks of a batch found (pr-batch-io.mjs, readBatch). */
export type BatchFacts = {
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
  pullRequests: Map<string, OpenPullRequest>;
};

/** One branch as the check found it. tip null: not in the mailbox; base and title null: not known, or not usable. */
export type CheckedBranch = {
  branch: string;
  tip: string | null;
  base: string | null;
  title: string | null;
  pullRequest: OpenPullRequest | null;
  problems: Problem[];
  inMain: boolean;
};

/** SND-R2: the facts of a batch, branch by branch, in the order of the names. */
export const checkedBranches = ({ names, problems, entries, bases, nothing, tips, pullRequests }: BatchFacts): CheckedBranch[] =>
  names.map((branch) => ({
    branch,
    tip: tips.get(branch) ?? null,
    base: bases.find(({ name }) => name === branch)?.base ?? null,
    title: entries.find(({ name }) => name === branch)?.title ?? null,
    pullRequest: pullRequests.get(branch) ?? null,
    problems: problems.filter((found) => found.branch === branch),
    inMain: nothing.some(({ name }) => name === branch),
  }));

const PLACES: Record<HeadPlace, string> = {
  same: "at the mailbox's tip",
  behind: "behind the mailbox's tip",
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
  const { pullRequest } = checked;
  // A branch in main has nothing to send; it can still have a problem of the checkout (checked out there).
  const first = checked.inMain ? `${shownValue(checked.branch)}'s tip is already in main: nothing to send` : branchLine(checked);
  return [first, ...(pullRequest ? [`  pull request #${pullRequest.number} open, ${PLACES[pullRequest.place]}`] : []), ...problemTexts(checked.problems)];
};

/** SND-R2: the list: each branch with its pull request and its problems; then, without a problem, how many were checked. */
export const checkLines = (branches: CheckedBranch[]): string[] => {
  if (!branches.length) return ["every branch of the mailbox is in its main: nothing to check"];
  const lines = branches.flatMap(linesOf);
  const checked = branches.filter(({ inMain }) => !inMain).length;
  const clean = branches.every(({ problems }) => !problems.length);
  return clean && checked ? [...lines, `no problem in ${checked} ${checked === 1 ? "branch" : "branches"}: nothing was pushed`] : lines;
};
