// Which branches nbs pr --ready sends, and why the others wait (spec docs/specs/SND-send-without-typing.md, SND-R5,
// SND-Q2, SND-Q8). Pure: pr-batch-io.mjs reads the facts, pr-ready-io.ts sends.
import type { CheckedBranch, HeadPlace, OpenPullRequest } from "./pr-check-plan.ts";
import { checksText, copyAgeText } from "./pr-checks-plan.ts";
import { conflictDetail, conflictReason } from "./pr-conflicts-plan.ts";
import { newestPr } from "./pr-merged-plan.mjs";
import { counted, problemTexts, realProblems, shownValue } from "./pr-problems-plan.ts";
import { askForSuite, lacksSuitePass, suiteText } from "./pr-suite-plan.ts";

/**
 * The last pull request of a branch without an open one. end: closed without a merge; merged, its head not in the
 * mailbox's main (a squash); merged into it, with no commit of the branch since but merges, or with work since.
 */
export type LastPullRequest = { number: number; end: "closed" | "notInMain" | "nothingSince" | "workedSince" };

/** A branch as the check found it, before it is judged ready or not. */
type BranchToJudge = Omit<CheckedBranch, "notReady">;

/** The pull requests a branch's readiness depends on, by branch: the open ones (the bases' included), and the last ones. */
type PullRequestFacts = { pullRequests: Map<string, OpenPullRequest>; lastPullRequests: Map<string, LastPullRequest> };

/** A pull request as gh lists it, in what tells how it ended. */
type ListedPullRequest = { number: number; state: string; headRefOid?: string };

/** SND-Q8: the last pull request of a branch without an open one, among those of the branch; undefined without one. */
export const lastEndedPr = (prs: ListedPullRequest[]): ListedPullRequest | undefined => newestPr(prs.filter(({ state }) => state === "CLOSED" || state === "MERGED"));

/** SND-Q8: how it ended. headInMain: its head is in the mailbox's main; worked: the branch has a commit not in main, merges aside. */
export const endOf = ({ state }: ListedPullRequest, { headInMain, worked }: { headInMain: boolean; worked: boolean }): LastPullRequest["end"] => {
  if (state === "CLOSED") return "closed";
  if (!headInMain) return "notInMain";
  return worked ? "workedSince" : "nothingSince";
};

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

const baseNotReady = (base: string): string => `its base ${shownValue(base)} isn't ready`;

/** PRM-D21: where the head of a base's open pull request stands when it holds the base's tip in the mailbox. */
export const HOLDING_TIP: readonly HeadPlace[] = ["same", "ahead"];

/** PRM-D21: a base that isn't ready counts only when its open pull request holds its tip in the mailbox; null: it does. */
const baseRefusal = (base: string, pullRequest: OpenPullRequest | undefined): string | null => {
  const notReady = baseNotReady(base);
  if (!pullRequest) return notReady;
  if (HOLDING_TIP.includes(pullRequest.place)) return null;
  return `${notReady}, and its pull request #${pullRequest.number} ${pullRequest.place === "behind" ? "lacks its last commits" : "isn't known to hold its tip"}`;
};

/** SND-R5: why each branch isn't ready, one line per reason; no reason: it is ready. */
export const notReadyReasons = (branches: BranchToJudge[], { pullRequests, lastPullRequests }: PullRequestFacts): Map<string, string[]> => {
  const byName = new Map(branches.map((branch) => [branch.branch, branch]));
  // SND-R13: no open pull request makes up for it: nothing above that branch can be merged before it.
  const cantBeMerged = (base: string | null): boolean => {
    const judged = base === null ? undefined : byName.get(base);
    return judged !== undefined && (judged.unmergeable !== null || cantBeMerged(judged.base));
  };
  const refusalOfBase = (base: string | null): string | null => {
    if (base === null) return "its base is not known";
    if (cantBeMerged(base)) return baseNotReady(base);
    const judged = byName.get(base);
    return base === "main" || (judged && !reasonsOf(judged).length) ? null : baseRefusal(base, pullRequests.get(base));
  };
  // A base is an ancestor of its branch: going from base to base always ends at main or at a branch not in the list.
  const reasonsOf = ({ branch, base, problems, checks, suite, vmWork, unmergeable, inMain }: BranchToJudge): string[] => {
    if (inMain) return ["its tip is already in main"];
    const found = realProblems(problems).length;
    if (found) return [counted(found, "problem", "problems")];
    const [open, last] = [pullRequests.get(branch), lastPullRequests.get(branch)];
    return [
      checks?.state === "full-pass" ? null : "no full check at its tip",
      lacksSuitePass(suite) ? "no suite passed at its tip" : null,
      vmWork.some(({ moves }) => moves) ? "work waiting in its VM" : null,
      unmergeable ? conflictReason(unmergeable) : null,
      open ? openRefusal(open) : last ? endedRefusal(last) : null,
      refusalOfBase(base),
    ].filter((reason) => reason !== null);
  };
  return new Map(branches.map((branch) => [branch.branch, reasonsOf(branch)]));
};

/**
 * One branch left out: its reasons, with what its checks, its suite (and the line that asks for it), its VM's work and
 * its conflict say, then the first line of its first problem.
 */
const leftOutBranch = (project: string, { branch, notReady, checks, suite, vmWork, unmergeable, problems }: CheckedBranch): string[] => {
  const unproven = checks && checks.state !== "full-pass" && !problems.length ? ` (checks: ${checksText(checks)})` : "";
  const suiteNotPassed = lacksSuitePass(suite) && !problems.length ? ` (suite: ${suiteText(suite)}; to ask for it: ${askForSuite(project)} ${shownValue(branch)})` : "";
  const atWork = vmWork.length && !problems.length ? ` (vm: ${vmWork.map(({ text }) => text).join("; ")})` : "";
  const detail = unmergeable && !problems.length ? conflictDetail(unmergeable) : null;
  const conflict = detail === null ? "" : ` (${detail})`;
  const [first] = problemTexts([...realProblems(problems), ...problems]);
  return [`    ${shownValue(branch)}: ${notReady.join("; ")}${unproven}${suiteNotPassed}${atWork}${conflict}`, ...(first === undefined ? [] : [`    ${first}`])];
};

/**
 * SND-R5: each branch left out, with its reasons; none: no line. They come before the list of what is sent, and give one
 * problem each, so that nothing of the VM's comes between that list and the question, or fills the screen.
 */
export const leftOutLines = (project: string, branches: CheckedBranch[]): string[] => {
  const leftOut = branches.filter(({ notReady }) => notReady.length);
  if (!leftOut.length) return [];
  const cut = leftOut.some(({ problems }) => problemTexts(problems).length > 1);
  return ["  left out, not ready:", ...leftOut.flatMap((branch) => leftOutBranch(project, branch)), ...(cut ? [`    nbs pr ${project} --check says the rest of these problems`] : [])];
};

/** SND-R5: what the approval says of the choice: how old the records it was made from are. */
export const choiceLine = (copyAge: number | null): string => `  chosen by the checks records (${copyAgeText(copyAge)})`;

/**
 * SND-R5: the one line of a run that finds nothing ready, with the command that asks for the suite when a branch lacks
 * it. branches: those of the mailbox not in its main.
 */
export const nothingReadyLine = (project: string, branches: CheckedBranch[], copyAge: number | null): string => {
  if (!branches.length) return "every branch of the mailbox is in its main: nothing to send";
  const none = branches.length === 1 ? "the 1 branch not in main is not ready" : `none of the ${branches.length} branches not in main is ready`;
  const ask = branches.some(({ suite }) => lacksSuitePass(suite)) ? `; ${askForSuite(project)} asks for the suite` : "";
  return `${none} (${copyAgeText(copyAge)}): nothing was pushed; nbs pr ${project} --check says why${ask}`;
};
