// The title and description nbs pr --retitle gives an open pull request (spec docs/specs/SND-send-without-typing.md,
// SND-R10): whether they change anything, how they are shown, and what moved since. Pure: pr-retitle-io.ts acts.
import type { HeadPlace } from "./pr-check-plan.ts";
import type { PlanEntry, RetitledBranch, RetitlePlan } from "./pr-send-plan.ts";

/** An open pull request as GitHub holds it now. head: null when GitHub gave no commit id. */
export type GitHubPullRequest = { number: number; url: string | null; head: string | null; title: string; description: string };

export const changesNothing = (_planned: RetitledBranch): boolean => false;
export const retitleLines = (_project: string, _planned: RetitledBranch, _place: HeadPlace): string[] => [];
export const shownDifferences = (_planned: RetitledBranch, _now: GitHubPullRequest | null): string[] => [];
export const retitleDifferences = (_plan: RetitlePlan, _present: { main: string | null; entry: PlanEntry; github: GitHubPullRequest }): string[] => [];
