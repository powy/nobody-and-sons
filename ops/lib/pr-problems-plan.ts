// The problems of a batch of nbs pr as one list, each under its branch (spec docs/specs/SND-send-without-typing.md,
// SND-R1, SND-D9). Pure: pr-batch-io.mjs makes the checks and prints the list.
import { branchRefusal } from "./pr-plan.mjs";
import { oneLine } from "./review-report-plan.mjs";

/**
 * One problem of one branch: its text, on one line, or several for the commands to finish by hand. skipped: not a
 * problem of its own, but checks that couldn't run because of one.
 */
export type Problem = { branch: string; lines: string[]; skipped: boolean };

const VALUE_MAX = 200;
const cut = (text: string): string => (text.length > VALUE_MAX ? `${text.slice(0, VALUE_MAX)}…` : text);

/** SND's constraint: a value that may come from the mailbox or GitHub, as it is put in a line of the list. */
export const shownValue = (value: unknown): string => cut(oneLine(value));

export const problem = (branch: string, text: string | string[]): Problem => ({ branch, lines: [text].flat(), skipped: false });

/** SND-R1: checks that an earlier problem of the branch kept from running: said, never guessed. */
export const notChecked = (branch: string, checks: string, why: string): Problem => ({ branch, lines: [`${checks} (${why})`], skipped: true });

/** What can't be checked of a branch that the mailbox doesn't hold. */
export const ALL_CHECKS = "its commits, base, title and pull request";

/** SND-R1: the names the gate refuses: nothing else can be checked of them. */
export const nameProblems = (names: string[]): Problem[] =>
  names.flatMap((name) => {
    // A cut name is still refused: the gate accepts no "…".
    const refusal = branchRefusal(name) === null ? null : branchRefusal(cut(name));
    return refusal === null ? [] : [problem(name, refusal), notChecked(name, ALL_CHECKS, "the gate refuses its name")];
  });

const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** SND-R1: how many problems, in how many branches: what the run stops on. */
export const problemsHeadline = (problems: Problem[]): string => {
  const real = problems.filter(({ skipped }) => !skipped);
  return `${counted(real.length, "problem", "problems")} in ${counted(new Set(real.map(({ branch }) => branch)).size, "branch", "branches")}: nothing was pushed`;
};

/** SND-R1: every problem under its branch, the branches in the order named. No value makes a line of its own. */
export const problemLines = (names: string[], problems: Problem[]): string[] =>
  names.flatMap((name) => {
    const own = problems.filter(({ branch }) => branch === name);
    if (!own.length) return [];
    const texts = own.flatMap(({ lines: [first, ...rest], skipped }) => [`  ${skipped ? "not checked" : "problem"}: ${oneLine(first)}`, ...rest.map((line) => `    ${oneLine(line)}`)]);
    return [shownValue(name), ...texts];
  });
