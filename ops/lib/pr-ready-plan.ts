// Which branches nbs pr --ready sends, and why the others wait (spec docs/specs/SND-send-without-typing.md, SND-R5,
// SND-Q2, SND-Q8). Pure: pr-batch-io.mjs reads the facts, pr-ready-io.ts sends.
import type { CheckedBranch, OpenPullRequest } from "./pr-check-plan.ts";

/**
 * The last pull request of a branch without an open one. end: closed without a merge; merged, its head not in the
 * mailbox's main (a squash); merged into it, with no commit of the branch since but merges, or with work since.
 */
export type LastPullRequest = { number: number; end: "closed" | "notInMain" | "nothingSince" | "workedSince" };

/** A branch as the check found it, before it is judged ready or not. */
export type BranchToJudge = Omit<CheckedBranch, "notReady">;

/** The pull requests a branch's readiness depends on, by branch: the open ones (the bases' included), and the last ones. */
export type PullRequestFacts = { pullRequests: Map<string, OpenPullRequest>; lastPullRequests: Map<string, LastPullRequest> };

/** SND-R5: why each branch isn't ready, one line per reason; no reason: it is ready. */
export const notReadyReasons = (_branches: BranchToJudge[], _facts: PullRequestFacts): Map<string, string[]> => new Map();

/** SND-R5: what the approval says of the choice: the age of the records it was made from, and each branch left out. */
export const choiceLines = (_branches: CheckedBranch[], _copyAge: number | null): string[] => [];

/** SND-R5: the one line of a run that finds nothing ready. */
export const nothingReadyLine = (_project: string, _branches: CheckedBranch[], _copyAge: number | null): string => "";
