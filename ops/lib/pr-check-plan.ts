// What nbs pr --check prints (spec docs/specs/SND-send-without-typing.md, SND-R2): one value per branch, and its lines.
// Pure: pr-check-io.ts makes the checks.
import type { Problem } from "./pr-problems-plan.ts";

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

export const checkedBranches = (_facts: BatchFacts): CheckedBranch[] => [];

export const checkLines = (_branches: CheckedBranch[]): string[] => [];
