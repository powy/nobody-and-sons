// nbs pr <project> --retitle <branch> (spec docs/specs/SND-send-without-typing.md, SND-R10, SND-R11), run as the user: the
// title and description of a branch's open pull request shown beside those its report gives now, then replaced, after one
// approval: the terminal's here, or a prepared plan's digest (pr-approve-io.ts calls approveRetitle). It pushes no commit.
import { workspacePaths } from "./layout.mjs";
import { shellLine } from "./nbs-steps.mjs";
import { prepareAgain } from "./pr-approve-plan.ts";
import { openPullRequest, sendRefusal, syncFirst, underSyncLock } from "./pr-batch-io.mjs";
import type { HeadPlace, OpenPullRequest } from "./pr-check-plan.ts";
import { branchTitle, editPullRequest, freshStaging, ghList, pullRequestsByName } from "./pr-io.mjs";
import { branchRefusal, fitBody, ghEditWords, isOid, prBody, printable } from "./pr-plan.mjs";
import type { PrepareOptions } from "./pr-prepare-io.ts";
import { reasonOf, shownValue } from "./pr-problems-plan.ts";
import { changesNothing, retitleDifferences, retitleLines, shownDifferences } from "./pr-retitle-plan.ts";
import { retitledBranch } from "./pr-send-plan.ts";
import type { CheckedPlan, GitHubPullRequest, PlanEntry, RetitledBranch, RetitlePlan } from "./pr-send-plan.ts";
import { logSend } from "./pr-sent-io.ts";
import { readBranchChecks, readVmWork } from "./state-copy-io.ts";

type Result = { ok: boolean; error?: string };
type GhOptions = Pick<PrepareOptions, "gh" | "timeoutMs">;
type ReadOptions = GhOptions & Pick<PrepareOptions, "bundle" | "factoryUid">;

export type RetitleOptions = PrepareOptions & {
  /** shows the lines and returns the user's answer (true: approved) */
  confirm: (lines: string[]) => boolean;
  /** SND-R6: takes what was checked instead of the question and the edit, in a dry run too */
  prepare?: (checked: CheckedPlan) => Result;
};

const stop = (error: string): { ok: false; error: string } => ({ ok: false, error: printable(error) });

/** What gh pr list gives of a pull request, its texts included. */
type Listed = { number: number; url?: string; title?: string; body?: string; headRefName: string; headRefOid?: string; baseRefName?: string };
const FIELDS = "number,title,body,url,headRefName,headRefOid,baseRefName,headRepositoryOwner";

/** The branch's open pull request, read from GitHub now; listed undefined: none is open. */
const readOpen = (config: object, project: string, branch: string, { gh, timeoutMs }: GhOptions): { error: string } | { error?: undefined; listed: Listed | undefined } => {
  const read = ghList(config, project, gh, ["--head", branch, "--state", "open", "--json", FIELDS], { timeoutMs });
  if (read.error) return { error: `${read.error}: nothing was edited` };
  const prs: Listed[] = read.prs ?? [];
  return { listed: prs.find(({ headRefName }) => headRefName === branch) };
};

const asGitHubHolds = ({ number, url, title, body, headRefOid }: Listed): GitHubPullRequest => ({
  number,
  url: url ?? null,
  head: isOid(headRefOid) ? (headRefOid ?? null) : null,
  title: title ?? "",
  description: body ?? "",
});

/** What a retitle is made from. place: where the pull request's head stands against the mailbox's tip. */
type RetitleFacts = { error?: undefined; main: string | null; entry: PlanEntry; github: GitHubPullRequest; planned: RetitledBranch; place: HeadPlace };

/**
 * SND-R10: the branch's open pull request and the texts its report gives at the mailbox's tip, read against the pull
 * request's own base; or why it can't be retitled. Under the sync's lock (SND-Q11).
 */
const readRetitle = (config: object, project: string, branch: string, { bundle, factoryUid, gh, timeoutMs }: ReadOptions): { error: string } | RetitleFacts => {
  let refs: Map<string, string>;
  try {
    refs = freshStaging(workspacePaths(config, project), { bundle, factoryUid });
  } catch (error) {
    return { error: reasonOf(error) };
  }
  const commit = refs.get(`refs/heads/${branch}`);
  if (commit === undefined) return { error: `the mailbox has no branch ${branch}: nothing was edited` };
  const open = readOpen(config, project, branch, { gh, timeoutMs });
  if (open.error !== undefined) return open;
  const { listed } = open;
  if (!listed) return { error: `${branch} has no open pull request: nothing was edited` };
  const base = listed.baseRefName ?? "";
  if (!refs.has(`refs/heads/${base}`)) return { error: `${branch}'s pull request #${listed.number} goes against ${shownValue(base)}, which the mailbox doesn't have: its texts can't be read against it, nothing was edited` };

  const prsOf = pullRequestsByName(config, project, gh, { timeoutMs });
  const titled = branchTitle(config, project, branch, { base, gh, commit, prsOf });
  // A send's own error goes on with the commands to push and open by hand, which are no help here.
  if (titled.lines) return { error: `${branch} has no kit report and no commit titled "${branch.split("/")[0]}(<scope>): …" (PRM-R2): there is no title to give pull request #${listed.number}, nothing was edited` };
  if (titled.content === undefined) return { error: titled.error };
  const basePrs: { error?: string; prs?: Listed[] } = base === "main" ? {} : prsOf(base, "open");
  if (basePrs.error !== undefined) return { error: `${basePrs.error}: nothing was edited` };
  const basePr = basePrs.prs?.[0];

  const placed = (pr: Listed, name: string): OpenPullRequest => openPullRequest(config, project, pr, refs.get(`refs/heads/${name}`));
  const entry: PlanEntry = { name: branch, base, title: titled.title, body: fitBody(prBody(titled.content)), commit };
  const github = asGitHubHolds(listed);
  const facts = {
    pullRequests: new Map(basePr ? [[base, placed(basePr, base)]] : []),
    ...readBranchChecks(config, project, [{ name: branch, tip: commit }]),
    ...readVmWork(config, project, [branch]),
  };
  return { main: refs.get("refs/heads/main") ?? null, entry, github, planned: retitledBranch(entry, facts, github), place: placed(listed, branch).place };
};

/** The refusal when what was shown no longer holds. again: what to run next. */
const noLongerHolds = (differences: string[], again: string): string => [`what was shown no longer holds: nothing was edited; ${again}`, ...differences.map((difference) => `  ${difference}`)].join("\n");

/**
 * SND-R10, SND-R11: the approved texts given to the pull request, once GitHub is read again and still holds what was
 * shown, then the act's line in the log. approved: "terminal", or the plan's digest, with claim, which makes that plan
 * used (or says why it can't be). again: what to run next after a refusal.
 */
const editApproved = (config: object, project: string, planned: RetitledBranch, { approved, claim, again, say, gh, timeoutMs }: GhOptions & { approved: string; claim?: () => string | null; again: string; say: (line: string) => void }): Result => {
  const { branch, tip, base, title, description, pullRequest } = planned;
  const open = readOpen(config, project, branch, { gh, timeoutMs });
  if (open.error !== undefined) return stop(open.error);
  const differences = shownDifferences(planned, open.listed ? asGitHubHolds(open.listed) : null);
  if (differences.length) return stop(noLongerHolds(differences, again));
  const notClaimed = claim?.() ?? null;
  if (notClaimed !== null) return stop(notClaimed);

  const edited: Result = editPullRequest(config, project, pullRequest.number, { title, body: description, gh, say, timeoutMs });
  const unwritten = logSend(config, project, {
    kind: "retitle",
    approved,
    ...(edited.ok ? { branches: [{ branch, tip, base, pullRequest: pullRequest.number }], result: "edited" } : { branches: [], result: "failed" }),
  });
  if (unwritten) say(unwritten);
  if (!edited.ok) return stop(`${edited.error}${claim ? `; this plan is used: ${again}` : ""}`);
  say(`${branch}'s pull request #${pullRequest.number} has its new title and description`);
  return { ok: true };
};

const editLine = ({ pullRequest, title }: RetitledBranch): string => shellLine(ghEditWords(pullRequest.number, title));

/**
 * SND-R10: the title and description of the branch's open pull request replaced by those its report gives, after one
 * approval. Nothing to change: one line, and nothing is asked. A dry run shows both and edits nothing.
 */
export const runRetitle = (config: object, project: string, branch: string, { dryRun, bundle, factoryUid, gh, confirm, sync, say: sayRaw, prepare, timeoutMs }: RetitleOptions): Result => {
  const say = (line: string): void => sayRaw(printable(line));
  const stopped = sendRefusal(config, sync) ?? branchRefusal(branch) ?? syncFirst(config, project, { dryRun, sync, say, promptless: prepare !== undefined, timeoutMs });
  if (stopped) return stop(stopped);
  const read: { error: string } | RetitleFacts = underSyncLock(config, project, () => readRetitle(config, project, branch, { bundle, factoryUid, gh, timeoutMs }));
  if (read.error !== undefined) return stop(read.error);
  const { planned, main, place } = read;
  const { number } = planned.pullRequest;
  if (changesNothing(planned)) {
    say(`${branch}'s pull request #${number} already has the title and description its branch gives: nothing to change`);
    return { ok: true };
  }
  const lines = retitleLines(project, planned, place);
  if (prepare) return prepare({ lines, main, plan: (made) => ({ version: 1, kind: "retitle", ...made, branches: [planned] }) });
  if (dryRun) {
    [...lines, `a run without --dry-run asks once, then runs: ${editLine(planned)}`].forEach(say);
    return { ok: true };
  }
  if (!confirm([...lines, `Replace the title and description of pull request #${number} on GitHub, yes or no?`].map(printable))) return stop("not approved: nothing was edited");
  return editApproved(config, project, planned, { approved: "terminal", again: "run it again", gh, say, timeoutMs });
};

/**
 * SND-R10, SND-R7: a prepared retitle, main synced already, compared with the present state, then applied as it is
 * written. claim: makes the plan used, or says why it can't be; a dry run stops before it.
 */
export const approveRetitle = (config: object, project: string, plan: RetitlePlan, { digest, claim, dryRun, say, ...options }: ReadOptions & { digest: string; claim: () => string | null; dryRun: boolean; say: (line: string) => void }): Result => {
  const [planned] = plan.branches;
  const read: { error: string } | RetitleFacts = underSyncLock(config, project, () => readRetitle(config, project, planned.branch, options));
  if (read.error !== undefined) return stop(read.error);
  const again = `prepare it again: ${prepareAgain(project, ["--retitle", planned.branch])}`;
  const differences = retitleDifferences(plan, read);
  if (differences.length) return stop(noLongerHolds(differences, again));
  retitleLines(project, planned, read.place).forEach(say);
  if (dryRun) {
    say(`a run without --dry-run uses the plan, then runs: ${editLine(planned)}`);
    return { ok: true };
  }
  return editApproved(config, project, planned, { approved: digest, claim, again, say, gh: options.gh, timeoutMs: options.timeoutMs });
};
