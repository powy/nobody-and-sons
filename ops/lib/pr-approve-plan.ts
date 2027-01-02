// Whether a prepared plan may still be approved by nbs pr --approve (spec docs/specs/SND-send-without-typing.md, SND-R7,
// SND-D1): its file read back, its age, and what moved since it was made; for a retitle, pr-retitle-plan.ts adds what
// moved on GitHub. Pure: pr-approve-io.ts reads the file and the present state.
import { documentPullRequest } from "./pr-check-plan.ts";
import type { BatchFacts, DocumentBranch, HeadPlace, OpenPullRequest } from "./pr-check-plan.ts";
import { CHECKS_WORDS, UTC_TIME } from "./pr-checks-plan.ts";
import type { ChecksState } from "./pr-checks-plan.ts";
import type { Conflict } from "./pr-conflicts-plan.ts";
import { branchRefusal, isOid, PR_BODY_MAX, titleRefusal } from "./pr-plan.mjs";
import { shownValue } from "./pr-problems-plan.ts";
import { HOLDING_TIP } from "./pr-ready-plan.ts";
import { planDigest } from "./pr-send-plan.ts";
import type { Json, PlanEntry, PlannedBranch, PreparedPlan, RetitledBranch, SendPlan } from "./pr-send-plan.ts";
import { parseDocumentSuite, suiteWords } from "./pr-suite-plan.ts";
import type { BranchSuite } from "./pr-suite-plan.ts";
import { isObject } from "./review-plan.ts";

/** What a plan is compared with: the facts of a batch of its branches, read now. main: null when the mailbox has none. */
export type PresentState = Pick<BatchFacts, "tips" | "nothing" | "pullRequests" | "checks" | "suites" | "vmWork"> & { main: string | null; entries: PlanEntry[] };

/** SND-Q1: how long a plan may be approved. */
const LIFE_MINUTES = 30;
const MINUTE_MS = 60_000;

/** What the refusal of a plan says of what it would have done, by its kind. */
export const NOTHING_DONE: Record<PreparedPlan["kind"], string> = { send: "nothing was sent", retitle: "nothing was edited" };

/** The command that prepares a plan again. words: what followed the project: the branches, or --retitle and its branch. */
export const prepareAgain = (project: string, words: string[]): string => `nbs pr ${[project, ...words].join(" ")} --prepare`;

const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";
const isBranch = (value: unknown): value is string => typeof value === "string" && branchRefusal(value) === null;
const isChecksState = (value: unknown): value is ChecksState => typeof value === "string" && Object.hasOwn(CHECKS_WORDS, value);

/** A pull request of a plan's file; undefined when it is no such value. */
const parsePullRequest = (value: unknown): DocumentBranch["pullRequest"] | undefined => {
  if (value === null) return null;
  if (!isObject(value)) return undefined;
  const { number, url, head } = value;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1 || !isTextOrNull(url) || !isTextOrNull(head) || (head !== null && !isOid(head))) return undefined;
  return { number, url, head };
};

const isConflict = (value: unknown): value is Conflict =>
  isObject(value) &&
  (value.with === null || value.with === "main" || isBranch(value.with)) &&
  Array.isArray(value.files) &&
  value.files.every((file) => typeof file === "string") &&
  typeof value.more === "number" &&
  Number.isSafeInteger(value.more) &&
  value.more >= 0;

/** A branch of a plan's file; undefined when a field isn't what --prepare writes. */
const parseBranch = (value: unknown): PlannedBranch | undefined => {
  if (!isObject(value) || !isObject(value.checks) || !Array.isArray(value.vmWork) || !Array.isArray(value.conflicts) || !value.conflicts.every(isConflict)) return undefined;
  const { branch, tip, base, title, description, checks, vmWork, conflicts } = value;
  const [pullRequest, basePullRequest] = [parsePullRequest(value.pullRequest), parsePullRequest(value.basePullRequest)];
  if (!isBranch(branch) || typeof tip !== "string" || !isOid(tip) || (base !== "main" && !isBranch(base))) return undefined;
  if (typeof title !== "string" || title === "" || titleRefusal(title) !== null) return undefined;
  if (typeof description !== "string" || description.length > PR_BODY_MAX) return undefined;
  if (pullRequest === undefined || basePullRequest === undefined) return undefined;
  if (!isChecksState(checks.state) || !isTextOrNull(checks.at) || !vmWork.every((text) => typeof text === "string")) return undefined;
  // No field: the project had no suite (SND-D21).
  const suite = value.suite === undefined ? null : parseDocumentSuite(value.suite);
  if (suite === undefined) return undefined;
  return { branch, tip, base, title, description, pullRequest, basePullRequest, checks: { state: checks.state, at: checks.at }, ...(suite ? { suite } : {}), vmWork, conflicts };
};

/** SND-R10: the branch of a retitle's file; undefined when it lacks the pull request or the texts it replaces. */
const parseRetitledBranch = (value: unknown): RetitledBranch | undefined => {
  const branch = parseBranch(value);
  if (!branch?.pullRequest || !isObject(value) || !isObject(value.replaces)) return undefined;
  const { title, description } = value.replaces;
  if (typeof title !== "string" || typeof description !== "string") return undefined;
  return { ...branch, pullRequest: branch.pullRequest, replaces: { title, description } };
};

/** The plan a value is, whatever its project and age; undefined when it is none. */
const parsePlan = (value: unknown): PreparedPlan | undefined => {
  if (!isObject(value) || value.version !== 1 || !Array.isArray(value.branches)) return undefined;
  const { project, at, main, kind } = value;
  if (typeof project !== "string" || typeof at !== "string" || !UTC_TIME.test(at) || Number.isNaN(Date.parse(at)) || typeof main !== "string" || !isOid(main)) return undefined;
  if (kind === "retitle") {
    const only = value.branches.length === 1 ? parseRetitledBranch(value.branches[0]) : undefined;
    return only && { version: 1, kind, project, at, main, branches: [only] };
  }
  if (kind !== "send") return undefined;
  const branches = value.branches.map(parseBranch).filter((branch) => branch !== undefined);
  const whole = branches.length > 0 && branches.length === value.branches.length && new Set(branches.map(({ branch }) => branch)).size === branches.length;
  return whole ? { version: 1, kind, project, at, main, branches } : undefined;
};

/** What the text holds when it gives the digest; undefined otherwise, as for a text that is no JSON, or is nested too deep to be a plan. */
const sealedValue = (text: string, digest: string): Json | undefined => {
  try {
    const value: Json = JSON.parse(text);
    return planDigest(value) === digest ? value : undefined;
  } catch {
    return undefined;
  }
};

/**
 * SND-R7: the plan a file holds, when it may still be approved: its content gives its digest, it is a send or a retitle
 * of this project that this version knows, and it is at most 30 minutes old. Otherwise why not. now: milliseconds since
 * 1970.
 */
export const readPlan = (text: string, { digest, project, now }: { digest: string; project: string; now: number }): { plan: PreparedPlan } | { error: string } => {
  const value = sealedValue(text, digest);
  if (value === undefined) return { error: "the plan's content does not give its digest: nothing was sent; prepare it again" };
  const plan = parsePlan(value);
  if (plan === undefined || plan.project !== project) return { error: `this is not a plan of ${project} that this nbs can read: nothing was sent; prepare it again` };
  const names = plan.branches.map(({ branch }) => branch);
  const again = `${NOTHING_DONE[plan.kind]}; prepare it again: ${prepareAgain(project, plan.kind === "retitle" ? ["--retitle", ...names] : names)}`;
  const age = now - Date.parse(plan.at);
  if (age < 0) return { error: `the plan is dated ahead of this host's clock: ${again}` };
  // Rounded up: a plan refused is never said to be 30 min old.
  if (age > LIFE_MINUTES * MINUTE_MS) return { error: `the plan is ${Math.ceil(age / MINUTE_MS)} min old (${LIFE_MINUTES} at most): ${again}` };
  return { plan };
};

/** A commit as a line about what moved names it. */
export const short = (commit: string | null): string => (commit === null ? "not known" : commit.slice(0, 7));
/** How a line about what moved ends: the value shown, then the present one, both already fit to print. */
export const thenAndNow = (then: string, now: string): string => `(${then} then, ${now} now)`;

const tipDifferences = ({ branch, tip }: PlannedBranch, now: string): string[] => (now === tip ? [] : [`${branch} moved since the plan ${thenAndNow(short(tip), short(now))}`]);

/** What changed of the branch itself: its tip, its base, and the title and description its commits give. */
export const entryDifferences = (planned: PlannedBranch, { commit, base, title, body }: PlanEntry): string[] => {
  const { branch } = planned;
  return [
    ...tipDifferences(planned, commit),
    ...(base === planned.base ? [] : [`${branch}'s base changed since the plan ${thenAndNow(planned.base, base)}`]),
    ...(title === planned.title ? [] : [`${branch}'s title is now: ${shownValue(title)}`]),
    ...(body === planned.description ? [] : [`${branch}'s description changed since the plan`]),
  ];
};

/** What changed of the mailbox's main. now: null when the mailbox has none. */
export const mainDifferences = (plan: PreparedPlan, now: string | null): string[] =>
  now === plan.main ? [] : [`the mailbox's main moved since the plan ${thenAndNow(short(plan.main), short(now))}`];

/**
 * What changed of a pull request the plan shows, or would have shown. held: where a head that moved may stand against
 * its branch's tip without being a difference.
 */
const pullRequestDifferences = (branch: string, then: DocumentBranch["pullRequest"], now: OpenPullRequest | undefined, held: readonly HeadPlace[]): string[] => {
  if (then === null) return now ? [`${branch}'s pull request #${now.number} was opened since the plan`] : [];
  if (!now) return [`${branch}'s pull request #${then.number} is no longer open`];
  if (now.number !== then.number) return [`${branch}'s open pull request changed since the plan ${thenAndNow(`#${then.number}`, `#${now.number}`)}`];
  const head = documentPullRequest(now)?.head ?? null;
  return head === then.head || held.includes(now.place) ? [] : [`${branch}'s pull request #${now.number} moved since the plan ${thenAndNow(short(then.head), short(head))}`];
};

/** SND-D21: a suite that says another thing than the plan did, unless it has passed since, or is no longer asked for. */
const suiteDifferences = ({ branch, suite: then }: PlannedBranch, now: BranchSuite | undefined): string[] =>
  !now || now.state === "passed" || now.state === then?.state ? [] : [`${branch}'s suite changed since the plan: ${then ? suiteWords(then) : "none named"} then, ${suiteWords(now)} now`];

/** What changed of one branch of the plan. inPlan: the branches that go with it. */
const branchDifferences = (planned: PlannedBranch, { tips, nothing, entries, pullRequests, checks, suites, vmWork }: PresentState, inPlan: Set<string>): string[] => {
  const { branch } = planned;
  if (nothing.some(({ name }) => name === branch)) return [`${branch} is in main now`];
  const entry = entries.find(({ name }) => name === branch);
  // A problem of the branch, which the run lists too, or a branch the mailbox no longer has.
  if (!entry) return [...tipDifferences(planned, tips.get(branch) ?? planned.tip), `${branch} can't be sent as the plan says`];
  const checksNow = checks.get(branch)?.state ?? "none";
  const sameBase = entry.base === planned.base;
  return [
    ...entryDifferences(planned, entry),
    // FLW-R14: the timer pushes merges to open pull requests: fine while the approved commit holds them.
    ...pullRequestDifferences(branch, planned.pullRequest, pullRequests.get(branch), ["same", "behind"]),
    // PRM-D21: a base's pull request must hold the base's tip, or the new one would show commits that aren't the branch's.
    ...(sameBase && !inPlan.has(planned.base) ? pullRequestDifferences(planned.base, planned.basePullRequest, pullRequests.get(planned.base), HOLDING_TIP) : []),
    ...(checksNow === planned.checks.state || checksNow === "full-pass" ? [] : [`${branch}'s checks changed since the plan: ${CHECKS_WORDS[planned.checks.state]} then, ${CHECKS_WORDS[checksNow]} now`]),
    ...suiteDifferences(planned, suites?.get(branch)),
    ...(vmWork.get(branch) ?? []).filter(({ text }) => !planned.vmWork.includes(text)).map(({ text }) => `${branch}'s work in its VM changed since the plan: ${shownValue(text)}`),
  ];
};

/** SND-R7: everything that differs from what the plan showed, one line each; none: it may be sent. */
export const planDifferences = (plan: SendPlan, present: PresentState): string[] => {
  const inPlan = new Set(plan.branches.map(({ branch }) => branch));
  // A set: two branches built on the same base give the same line about it.
  return [...new Set([...mainDifferences(plan, present.main), ...plan.branches.flatMap((planned) => branchDifferences(planned, present, inPlan))])];
};
