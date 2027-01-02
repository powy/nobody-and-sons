// The plan nbs pr --prepare writes, and the digest that names it (spec docs/specs/SND-send-without-typing.md, SND-R6,
// SND-D1, SND-D5). Pure: pr-prepare-io.ts gathers the facts and writes the file.
import { createHash } from "node:crypto";
import { documentChecks, documentPullRequest } from "./pr-check-plan.ts";
import type { BatchFacts, DocumentBranch } from "./pr-check-plan.ts";
import { documentConflicts } from "./pr-conflicts-plan.ts";
import { documentSuite } from "./pr-suite-plan.ts";

/** One branch as it would be sent. Its texts are the VM's or GitHub's: a reader of the file trusts none. */
export type PlannedBranch = Pick<DocumentBranch, "branch" | "pullRequest" | "checks" | "suite" | "vmWork" | "conflicts"> & {
  tip: string;
  base: string;
  title: string;
  /** the body a new pull request gets, whole, where the approval shows its first lines; an open one keeps its own */
  description: string;
  /** the open pull request of a base that is not in the plan */
  basePullRequest: DocumentBranch["pullRequest"];
};

/** A prepared send. main: the mailbox's main its bases were read against; branches: in the order they would go. */
export type SendPlan = { version: 1; kind: "send"; project: string; at: string; main: string; branches: PlannedBranch[] };

/** An open pull request with its base and its texts, as GitHub holds it. head: null when GitHub gave no commit id. */
export type GitHubPullRequest = NonNullable<DocumentBranch["pullRequest"]> & { base: string; title: string; description: string };

/** A branch whose open pull request takes these texts. replaces: those GitHub holds, whole (SND-R10). */
export type RetitledBranch = PlannedBranch & { pullRequest: NonNullable<PlannedBranch["pullRequest"]>; replaces: { title: string; description: string } };

/** A prepared retitle: one branch. */
export type RetitlePlan = Omit<SendPlan, "kind" | "branches"> & { kind: "retitle"; branches: [RetitledBranch] };

/** What --prepare writes and --approve reads back (SND-D10). */
export type PreparedPlan = SendPlan | RetitlePlan;

/** A branch that can go, as the approval shows it and sendBranch sends it (pr-batch-io.mjs, readEntries). */
export type PlanEntry = { name: string; base: string; title: string; body: string; commit: string };

/** The facts of a batch that its plan holds. */
type PlanFacts = Pick<BatchFacts, "pullRequests" | "checks" | "suites" | "vmWork" | "unmergeable">;

/** A send whose checks passed: what the approval would show (without its question), and what it was made from; main: null when the mailbox has none. */
export type CheckedSend = { entries: PlanEntry[]; lines: string[]; read: PlanFacts & { main: string | null } };

/** What --prepare shows and writes: the lines of an approval, without its question, and planOf, which gives the plan they come from once it is dated. */
export type CheckedPlan = { lines: string[]; main: string | null; planOf: (made: { project: string; at: string; main: string }) => PreparedPlan };

/** inPlan: the branches that go with it: a base among them needs no pull request yet. */
const plannedBranch = ({ name, base, title, body, commit }: PlanEntry, { pullRequests, checks, suites, vmWork, unmergeable }: PlanFacts, inPlan: Set<string>): PlannedBranch => ({
  branch: name,
  tip: commit,
  base,
  title,
  description: body,
  pullRequest: documentPullRequest(pullRequests.get(name)),
  basePullRequest: inPlan.has(base) ? null : documentPullRequest(pullRequests.get(base)),
  checks: documentChecks(checks.get(name)),
  ...documentSuite(suites?.get(name)),
  vmWork: (vmWork.get(name) ?? []).map(({ text }) => text),
  conflicts: documentConflicts(unmergeable?.get(name)),
});

/** SND-R6: the plan of these entries. at: when it is made (ISO 8601, UTC). */
export const sendPlan = (entries: PlanEntry[], { project, at, main, ...facts }: { project: string; at: string; main: string } & PlanFacts): SendPlan => {
  const planned = new Set(entries.map(({ name }) => name));
  return { version: 1, kind: "send", project, at, main, branches: entries.map((entry) => plannedBranch(entry, facts, planned)) };
};

/** SND-R10: a branch whose open pull request takes the entry's texts. github: that pull request, as GitHub holds it. */
export const retitledBranch = (entry: PlanEntry, facts: PlanFacts, { number, url, head, title, description }: GitHubPullRequest): RetitledBranch => ({
  ...plannedBranch(entry, facts, new Set()),
  pullRequest: { number, url, head },
  replaces: { title, description },
});

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** SND-R6: a value as canonical JSON: the keys of every object sorted, no optional space. */
export const canonicalJson = (value: Json): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const fields = Object.entries(value).toSorted(([one], [other]) => (one < other ? -1 : 1));
  return `{${fields.map(([key, field]) => `${JSON.stringify(key)}:${canonicalJson(field)}`).join(",")}}`;
};

/** SND-R6: the plan's approval digest: the SHA-256, in hexadecimal, of its canonical JSON. plan: a PreparedPlan, or what a file holds in its place. */
export const planDigest = (plan: Json): string => createHash("sha256").update(canonicalJson(plan), "utf8").digest("hex");

/** The plan's file in plans/. */
export const planFileName = (digest: string): string => `${digest}.json`;

/** The file a run writes before it renames it to planFileName; a killed run leaves it. */
export const unfinishedPlanName = (digest: string, pid: number): string => `.${digest}.${pid}.tmp`;

const OURS = /^(?:[0-9a-f]{64}\.json|\.[0-9a-f]{64}\.\d+\.tmp)$/;
const KEPT_MS = 24 * 60 * 60 * 1000;

/** SND-R6: the names of the plans, finished or not, older than a day. Times in milliseconds since 1970. */
export const outdatedPlanFiles = (files: Array<{ name: string; modifiedAt: number }>, now: number): string[] =>
  files.filter(({ name, modifiedAt }) => OURS.test(name) && now - modifiedAt > KEPT_MS).map(({ name }) => name);
