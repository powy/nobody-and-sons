// Commit title rules of CONTRIBUTING.md ("Commits"), checked by CI on every commit of a PR (ADR-0017).
// Only what can be checked mechanically: the format and the empty subjects. Whether a message explains
// the change is the author's and the reviewer's job.
import { BRANCH_TYPES } from "../hooks/pre-receive.mjs";

/** The branch types, plus `style` (a standard Conventional Commits type, fine inside a branch). */
export const COMMIT_TYPES = [...BRANCH_TYPES, "style"];

const CONVENTIONAL = new RegExp(`^(${COMMIT_TYPES.join("|")})(\\([A-Za-z0-9][A-Za-z0-9./_-]*\\))?!?: (.+)$`);

/** Git's own titles for reverts: accepted as they are. */
const GIT_REVERT = /^Revert ".+"$/;

/** Subjects that say nothing about the change (CONTRIBUTING.md, "No empty titles"). */
export const EMPTY_SUBJECTS = [
  "fix",
  "fixes",
  "fix tests",
  "wip",
  "update",
  "updates",
  "change",
  "changes",
  "feedback",
  "review",
  "address review",
  "cleanup",
  "misc",
];

/** A commit as `git log` gives it: its hash and its first line. */
export type Commit = { sha: string; title: string };

/** What is wrong with a title: not the form <type>(<scope>): …, or a subject that says nothing. */
export type TitleFault = { kind: "form" } | { kind: "empty"; subject: string };

/** The rule a commit title (the commit's first line) breaks, or null when it follows them. */
export const titleFault = (title: string): TitleFault | null => {
  if (GIT_REVERT.test(title)) return null;
  const subject = CONVENTIONAL.exec(title)?.[3];
  if (subject === undefined) return { kind: "form" };
  return EMPTY_SUBJECTS.includes(subject.trim().toLowerCase().replace(/[.!]+$/, "")) ? { kind: "empty", subject } : null;
};

/** Why a commit title breaks the rules, in words, or null when it follows them. */
export const titleProblem = (title: string): string | null => {
  const fault = titleFault(title);
  if (fault === null) return null;
  return fault.kind === "form"
    ? `"${title}": the title must read <type>(<scope>): <what it does>, type one of ${COMMIT_TYPES.join(", ")}`
    : `"${title}": "${fault.subject}" says nothing about the change`;
};

/** The problems of a list of commits; empty when all follow the rules. */
export const titleProblems = (commits: readonly Commit[]): string[] =>
  commits
    .map(({ sha, title }) => ({ sha, problem: titleProblem(title) }))
    .flatMap(({ sha, problem }) => (problem === null ? [] : [`${sha.slice(0, 7)} ${problem}`]));
