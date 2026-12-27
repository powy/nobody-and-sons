// The problems of a batch of nbs pr as one list, each under its branch (spec docs/specs/SND-send-without-typing.md,
// SND-R1, SND-D9). Pure: pr-batch-io.mjs makes the checks and prints the list.

/**
 * One problem of one branch: its text, on one line, or several for the commands to finish by hand. skipped: not a
 * problem of its own, but checks that couldn't run because of one.
 */
export type Problem = { branch: string; lines: string[]; skipped: boolean };

export const problem = (branch: string, text: string | string[]): Problem => ({ branch, lines: [], skipped: false });

/** SND-R1: checks that an earlier problem of the branch kept from running: said, never guessed. */
export const notChecked = (branch: string, checks: string, why: string): Problem => ({ branch, lines: [], skipped: true });

/** SND-R1: the names the gate refuses: nothing else can be checked of them. */
export const nameProblems = (names: string[]): Problem[] => [];

/** SND-R1: how many problems, in how many branches: what the run stops on. */
export const problemsHeadline = (problems: Problem[]): string => "";

/** SND-R1: every problem under its branch, the branches in the order named. No value makes a line of its own. */
export const problemLines = (names: string[], problems: Problem[]): string[] => [];
