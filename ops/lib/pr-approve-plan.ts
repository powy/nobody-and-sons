// Whether a prepared plan may still be sent by nbs pr --approve (spec docs/specs/SND-send-without-typing.md, SND-R7,
// SND-D1): its file read back, its age, and what moved since it was made. Pure: pr-approve-io.ts reads the file and the
// present state.
import { documentPullRequest } from "./pr-check-plan.ts";
import type { BatchFacts, DocumentBranch, HeadPlace, OpenPullRequest } from "./pr-check-plan.ts";
import { CHECKS_WORDS } from "./pr-checks-plan.ts";
import type { ChecksState } from "./pr-checks-plan.ts";
import { branchRefusal, isOid, PR_BODY_MAX, titleRefusal } from "./pr-plan.mjs";
import { shownValue } from "./pr-problems-plan.ts";
import { planDigest } from "./pr-send-plan.ts";
import type { Json, PlanEntry, PlannedBranch, SendPlan } from "./pr-send-plan.ts";

/** What a plan is compared with: the facts of a batch of its branches, read now. main: null when the mailbox has none. */
export type PresentState = Pick<BatchFacts, "tips" | "nothing" | "pullRequests" | "checks" | "vmWork"> & { main: string | null; entries: PlanEntry[] };

/** SND-Q1: how long a plan may be approved. */
const LIFE_MINUTES = 30;
const MINUTE_MS = 60_000;
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** The command that prepares a send of these branches again. */
export const prepareAgain = (project: string, names: string[]): string => `nbs pr ${[project, ...names].join(" ")} --prepare`;

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";
const isBranch = (value: unknown): value is string => typeof value === "string" && branchRefusal(value) === null;
const isChecksState = (value: unknown): value is ChecksState => typeof value === "string" && Object.hasOwn(CHECKS_WORDS, value);

/** A pull request of a plan's file; undefined when it is no such value. */
const parsePullRequest = (value: unknown): DocumentBranch["pullRequest"] | undefined => {
  if (value === null) return null;
  if (!isFields(value)) return undefined;
  const { number, url, head } = value;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1 || !isTextOrNull(url) || !isTextOrNull(head) || (head !== null && !isOid(head))) return undefined;
  return { number, url, head };
};

/** A branch of a plan's file; undefined when a field isn't what --prepare writes. */
const parseBranch = (value: unknown): PlannedBranch | undefined => {
  if (!isFields(value) || !isFields(value.checks) || !Array.isArray(value.vmWork)) return undefined;
  const { branch, tip, base, title, description, checks, vmWork } = value;
  const [pullRequest, basePullRequest] = [parsePullRequest(value.pullRequest), parsePullRequest(value.basePullRequest)];
  if (!isBranch(branch) || typeof tip !== "string" || !isOid(tip) || (base !== "main" && !isBranch(base))) return undefined;
  if (typeof title !== "string" || title === "" || titleRefusal(title) !== null) return undefined;
  if (typeof description !== "string" || description.length > PR_BODY_MAX) return undefined;
  if (pullRequest === undefined || basePullRequest === undefined) return undefined;
  if (!isChecksState(checks.state) || !isTextOrNull(checks.at) || !vmWork.every((text) => typeof text === "string")) return undefined;
  return { branch, tip, base, title, description, pullRequest, basePullRequest, checks: { state: checks.state, at: checks.at }, vmWork };
};

/** The send plan a value is, whatever its project and age; undefined when it is none. */
const parsePlan = (value: unknown): SendPlan | undefined => {
  if (!isFields(value) || value.version !== 1 || value.kind !== "send" || !Array.isArray(value.branches)) return undefined;
  const { project, at, main } = value;
  if (typeof project !== "string" || typeof at !== "string" || !UTC_TIME.test(at) || Number.isNaN(Date.parse(at)) || typeof main !== "string" || !isOid(main)) return undefined;
  const branches = value.branches.map(parseBranch).filter((branch) => branch !== undefined);
  const whole = branches.length > 0 && branches.length === value.branches.length && new Set(branches.map(({ branch }) => branch)).size === branches.length;
  return whole ? { version: 1, kind: "send", project, at, main, branches } : undefined;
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
 * SND-R7: the plan a file holds, when it may still be approved: its content gives its digest, it is a send of this
 * project that this version knows, and it is at most 30 minutes old. Otherwise why not. now: milliseconds since 1970.
 */
export const readSendPlan = (text: string, { digest, project, now }: { digest: string; project: string; now: number }): { plan: SendPlan } | { error: string } => {
  const value = sealedValue(text, digest);
  if (value === undefined) return { error: "the plan's content does not give its digest: nothing was sent; prepare it again" };
  const plan = parsePlan(value);
  if (plan === undefined || plan.project !== project) return { error: `this is not a plan of a send of ${project} that this nbs can read: nothing was sent; prepare it again` };
  const again = `nothing was sent; prepare it again: ${prepareAgain(project, plan.branches.map(({ branch }) => branch))}`;
  const age = now - Date.parse(plan.at);
  if (age < 0) return { error: `the plan is dated ahead of this host's clock: ${again}` };
  // Rounded up: a plan refused is never said to be 30 min old.
  if (age > LIFE_MINUTES * MINUTE_MS) return { error: `the plan is ${Math.ceil(age / MINUTE_MS)} min old (${LIFE_MINUTES} at most): ${again}` };
  return { plan };
};

const short = (commit: string | null): string => (commit === null ? "not known" : commit.slice(0, 7));
const thenAndNow = (then: string, now: string): string => `(${then} then, ${now} now)`;

/**
 * What changed of a pull request the plan shows, or would have shown. held: where a head that moved may stand against
 * its branch's tip without being a difference.
 */
const pullRequestDifferences = (branch: string, then: DocumentBranch["pullRequest"], now: OpenPullRequest | undefined, held: HeadPlace[]): string[] => {
  if (then === null) return now ? [`${branch}'s pull request #${now.number} was opened since the plan`] : [];
  if (!now) return [`${branch}'s pull request #${then.number} is no longer open`];
  if (now.number !== then.number) return [`${branch}'s open pull request changed since the plan ${thenAndNow(`#${then.number}`, `#${now.number}`)}`];
  const head = documentPullRequest(now)?.head ?? null;
  return head === then.head || held.includes(now.place) ? [] : [`${branch}'s pull request #${now.number} moved since the plan ${thenAndNow(short(then.head), short(head))}`];
};

/** What changed of one branch of the plan. inPlan: the branches that go with it. */
const branchDifferences = (planned: PlannedBranch, { tips, nothing, entries, pullRequests, checks, vmWork }: PresentState, inPlan: Set<string>): string[] => {
  const { branch } = planned;
  if (nothing.some(({ name }) => name === branch)) return [`${branch} is in main now`];
  const tip = tips.get(branch);
  const moved = tip === undefined || tip === planned.tip ? [] : [`${branch} moved since the plan ${thenAndNow(short(planned.tip), short(tip))}`];
  const entry = entries.find(({ name }) => name === branch);
  // A problem of the branch, which the run lists too, or a branch the mailbox no longer has.
  if (!entry) return [...moved, `${branch} can't be sent as the plan says`];
  const checksNow = checks.get(branch)?.state ?? "none";
  const sameBase = entry.base === planned.base;
  return [
    ...moved,
    ...(sameBase ? [] : [`${branch}'s base changed since the plan ${thenAndNow(planned.base, entry.base)}`]),
    ...(entry.title === planned.title ? [] : [`${branch}'s title is now: ${shownValue(entry.title)}`]),
    ...(entry.body === planned.description ? [] : [`${branch}'s description changed since the plan`]),
    // FLW-R14: the timer pushes merges to open pull requests: fine while the approved commit holds them.
    ...pullRequestDifferences(branch, planned.pullRequest, pullRequests.get(branch), ["same", "behind"]),
    // PRM-D21: a base's pull request must hold the base's tip, or the new one would show commits that aren't the branch's.
    ...(sameBase && !inPlan.has(planned.base) ? pullRequestDifferences(planned.base, planned.basePullRequest, pullRequests.get(planned.base), ["same", "ahead"]) : []),
    ...(checksNow === planned.checks.state || checksNow === "full-pass" ? [] : [`${branch}'s checks changed since the plan: ${CHECKS_WORDS[planned.checks.state]} then, ${CHECKS_WORDS[checksNow]} now`]),
    ...(vmWork.get(branch) ?? []).filter(({ text }) => !planned.vmWork.includes(text)).map(({ text }) => `${branch} has new work in its VM: ${shownValue(text)}`),
  ];
};

/** SND-R7: everything that differs from what the plan showed, one line each; none: it may be sent. */
export const planDifferences = (plan: SendPlan, present: PresentState): string[] => {
  const inPlan = new Set(plan.branches.map(({ branch }) => branch));
  const main = present.main === plan.main ? [] : [`the mailbox's main moved since the plan ${thenAndNow(short(plan.main), short(present.main))}`];
  // A set: two branches built on the same base give the same line about it.
  return [...new Set([...main, ...plan.branches.flatMap((planned) => branchDifferences(planned, present, inPlan))])];
};
