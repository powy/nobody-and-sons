// Which branches nbs pr --ready sends, and why the others wait (spec docs/specs/SND-send-without-typing.md, SND-R5,
// SND-Q2, SND-Q8). Pure: pr-batch-io.mjs reads the facts, pr-ready-io.ts sends.
import type { CheckedBranch, HeadPlace, OpenPullRequest } from "./pr-check-plan.ts";
import { checksText, copyAgeText } from "./pr-checks-plan.ts";
import { counted, problemTexts, shownValue } from "./pr-problems-plan.ts";

/**
 * The last pull request of a branch without an open one. end: closed without a merge; merged, its head not in the
 * mailbox's main (a squash); merged into it, with no commit of the branch since but merges, or with work since.
 */
export type LastPullRequest = { number: number; end: "closed" | "notInMain" | "nothingSince" | "workedSince" };

/** A branch as the check found it, before it is judged ready or not. */
export type BranchToJudge = Omit<CheckedBranch, "notReady">;

/** The pull requests a branch's readiness depends on, by branch: the open ones (the bases' included), and the last ones. */
export type PullRequestFacts = { pullRequests: Map<string, OpenPullRequest>; lastPullRequests: Map<string, LastPullRequest> };

/** Why an open pull request leaves nothing to send; null: its head is behind the mailbox's tip. */
const openRefusal = ({ number, place }: OpenPullRequest): string | null => {
  const refusals: Record<HeadPlace, string | null> = {
    behind: null,
    same: `its pull request #${number} already has its tip`,
    ahead: `its pull request #${number} already has its tip`,
    diverged: `its pull request #${number} and the mailbox's branch each hold commits the other lacks`,
    elsewhere: `its pull request #${number}'s head is a commit neither the mailbox nor the checkout has`,
    unknown: `GitHub gave no head for its pull request #${number}`,
  };
  return refusals[place];
};

/** SND-Q8: why a branch whose last pull request has ended isn't sent again unless named; null: worked on since its merge. */
const endedRefusal = ({ number, end }: LastPullRequest): string | null => {
  const refusals: Record<LastPullRequest["end"], string | null> = {
    closed: `its pull request #${number} was closed`,
    notInMain: `its pull request #${number} was merged, its commits not in main`,
    nothingSince: `its pull request #${number} was merged, with no work since`,
    workedSince: null,
  };
  return refusals[end];
};

/** PRM-D21: a base that isn't ready counts only when its open pull request holds its tip in the mailbox; null: it does. */
const baseRefusal = (base: string, pullRequest: OpenPullRequest | undefined): string | null => {
  const notReady = `its base ${shownValue(base)} isn't ready`;
  if (!pullRequest) return notReady;
  if (pullRequest.place === "same" || pullRequest.place === "ahead") return null;
  return `${notReady}, and its pull request #${pullRequest.number} ${pullRequest.place === "behind" ? "lacks its last commits" : "isn't known to hold its tip"}`;
};

/** SND-R5: why each branch isn't ready, one line per reason; no reason: it is ready. */
export const notReadyReasons = (branches: BranchToJudge[], { pullRequests, lastPullRequests }: PullRequestFacts): Map<string, string[]> => {
  const byName = new Map(branches.map((branch) => [branch.branch, branch]));
  const refusalOfBase = (base: string | null): string | null => {
    if (base === null) return "its base is not known";
    const judged = byName.get(base);
    return base === "main" || (judged && !reasonsOf(judged).length) ? null : baseRefusal(base, pullRequests.get(base));
  };
  // A base is an ancestor of its branch: going from base to base always ends at main or at a branch not in the list.
  const reasonsOf = ({ branch, base, problems, checks, inMain }: BranchToJudge): string[] => {
    if (inMain) return ["its tip is already in main"];
    const found = problems.filter((candidate) => !candidate.notChecked).length;
    if (found) return [counted(found, "problem", "problems")];
    const [open, last] = [pullRequests.get(branch), lastPullRequests.get(branch)];
    return [
      checks?.state === "full-pass" ? null : "no full check at its tip",
      open ? openRefusal(open) : last ? endedRefusal(last) : null,
      refusalOfBase(base),
    ].filter((reason) => reason !== null);
  };
  return new Map(branches.map((branch) => [branch.branch, reasonsOf(branch)]));
};

const leftOutLines = ({ branch, notReady, checks, problems }: CheckedBranch): string[] => {
  const unproven = checks && checks.state !== "full-pass" && !problems.length ? ` (checks: ${checksText(checks)})` : "";
  // The first line says the problem; the commands to finish by hand have no place among what is approved.
  const said = problemTexts(problems.map((found) => ({ ...found, lines: found.lines.slice(0, 1) })));
  return [`    ${shownValue(branch)}: ${notReady.join("; ")}${unproven}`, ...said.map((line) => `    ${line}`)];
};

/** SND-R5: what the approval says of the choice: the age of the records it was made from, and each branch left out. */
export const choiceLines = (branches: CheckedBranch[], copyAge: number | null): string[] => {
  const leftOut = branches.filter(({ notReady }) => notReady.length);
  return [`  chosen by the checks records (${copyAgeText(copyAge)})`, ...(leftOut.length ? ["  left out, not ready:", ...leftOut.flatMap(leftOutLines)] : [])];
};

/** SND-R5: the one line of a run that finds nothing ready. branches: those of the mailbox not in its main. */
export const nothingReadyLine = (project: string, branches: CheckedBranch[], copyAge: number | null): string => {
  if (!branches.length) return "every branch of the mailbox is in its main: nothing to send";
  const none = branches.length === 1 ? "the 1 branch not in main is not ready" : `none of the ${branches.length} branches not in main is ready`;
  return `${none} (${copyAgeText(copyAge)}): nothing was pushed; nbs pr ${project} --check says why`;
};
