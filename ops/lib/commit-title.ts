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

/** Why a commit title (the commit's first line) breaks the rules, or null when it follows them. */
export const titleProblem = (title: string): string | null => {
  if (GIT_REVERT.test(title)) return null;
  const match = CONVENTIONAL.exec(title);
  if (!match)
    return `"${title}": the title must read <type>(<scope>): <what it does>, type one of ${COMMIT_TYPES.join(", ")}`;
  const subject = match[3].trim().toLowerCase().replace(/[.!]+$/, "");
  if (EMPTY_SUBJECTS.includes(subject)) return `"${title}": "${match[3]}" says nothing about the change`;
  return null;
};

/** The problems of a list of commits; empty when all follow the rules. */
export const titleProblems = (commits: readonly Commit[]): string[] =>
  commits
    .map(({ sha, title }) => ({ sha, problem: titleProblem(title) }))
    .flatMap(({ sha, problem }) => (problem === null ? [] : [`${sha.slice(0, 7)} ${problem}`]));
