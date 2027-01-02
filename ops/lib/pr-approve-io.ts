// nbs pr <project> --approve <digest> (spec docs/specs/SND-send-without-typing.md, SND-R7, SND-R10, SND-R12, SND-D1), run
// as the user: the plan --prepare wrote, compared with the present state after every check of a send, then sent as it is
// written, once; a retitle's plan goes to pr-retitle-io.ts. It asks nothing and never waits for anybody: no prompt, a
// time limit on each command.
import { existsSync, lstatSync, mkdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readPlainFile } from "./host.mjs";
import { checkoutPath, userStatePaths } from "./layout.mjs";
import { COMMAND_LIMIT_MS } from "./limited-run.ts";
import { NOTHING_DONE, planDifferences, prepareAgain, readPlan } from "./pr-approve-plan.ts";
import type { PresentState } from "./pr-approve-plan.ts";
import { readBatch, sendEntries, sendRefusal, syncFirst, underSyncLock } from "./pr-batch-io.mjs";
import { sendLines } from "./pr-batch-plan.mjs";
import type { BatchFacts } from "./pr-check-plan.ts";
import { unprovenLines } from "./pr-checks-plan.ts";
import { conflictNotes } from "./pr-conflicts-plan.ts";
import { printable } from "./pr-plan.mjs";
import type { PrepareOptions } from "./pr-prepare-io.ts";
import { problemLines, reasonOf } from "./pr-problems-plan.ts";
import { stop } from "./pr-result.ts";
import type { Result } from "./pr-result.ts";
import { approveRetitle } from "./pr-retitle-io.ts";
import { planFileName } from "./pr-send-plan.ts";
import type { PlannedBranch, PreparedPlan, SendPlan } from "./pr-send-plan.ts";
import { sendFolders } from "./pr-send-folders.ts";
import type { SendFolders } from "./pr-send-folders.ts";
import { sentAt } from "./pr-sent-io.ts";
import { suiteNotPassedLines } from "./pr-suite-plan.ts";
import { promptlessEnvFor } from "./pr-sync-io.mjs";
import { vmWorkLines } from "./pr-vm-work-plan.ts";
import { userStateRefusal } from "./user-state.mjs";

type ReadFacts = BatchFacts & PresentState & { error?: undefined };

// A plan holds each description whole, at most 65,000 characters: this leaves room for hundreds of branches.
const PLAN_MAX = 32 * 1024 * 1024;

/** SND-R7: what a used plan is answered, dated by its line in the log. at: null without one (a send interrupted, or not logged). */
const usedRefusal = (at: string | null): string => `this plan was used${at === null ? "" : ` on ${at.slice(0, 10)} at ${at.slice(11, 16)} UTC`}: a plan is used once; prepare another`;

/** The plan's text, or why there is none to read. A used one is looked for first: a copy put back is used all the same. */
const readPlanText = ({ plans, sent, log }: SendFolders, project: string, digest: string): { text: string } | { error: string } => {
  if (existsSync(join(sent, planFileName(digest)))) return { error: usedRefusal(sentAt(log, digest)) };
  const path = join(plans, planFileName(digest));
  const text = readPlainFile(path, PLAN_MAX);
  if (typeof text === "string") return { text };
  const exists = lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  return { error: exists ? `the plan ${path} can't be read (not a regular file, over ${PLAN_MAX / 1024 / 1024} MiB, or no access): nothing was sent` : `no plan ${digest} for ${project}: run ${prepareAgain(project, ["<branch>..."])}` };
};

/**
 * SND-R7: the plan moved to sent/, which makes it used: of two runs, only the one whose rename succeeds sends. Returns
 * why this one may not, or null.
 */
const claimPlan = ({ plans, sent, log }: SendFolders, digest: string, kind: PreparedPlan["kind"]): string | null => {
  const used = join(sent, planFileName(digest));
  try {
    mkdirSync(sent, { recursive: true, mode: 0o700 });
    renameSync(join(plans, planFileName(digest)), used);
    return null;
  } catch (error) {
    return existsSync(used) ? usedRefusal(sentAt(log, digest)) : `the plan can't be moved to ${sent}: ${reasonOf(error)}: ${NOTHING_DONE[kind]}`;
  }
};

/** A planned branch as the list shows it and sendEntries sends it: the plan's own words, nothing read again. */
const entryOf = ({ branch, tip, base, title, description, pullRequest, basePullRequest }: PlannedBranch) => ({ name: branch, base, title, body: description, commit: tip, basePr: basePullRequest?.number, openPr: pullRequest?.number });

/** SND-R7: a send that stopped half-way: what went, what didn't, and how to send the rest. */
const failureText = (project: string, names: string[], { reached, sent, failure }: { reached: Array<{ branch: string }>; sent: string[]; failure: { name: string; error: string } }): string => {
  const pushedOnly = reached.map(({ branch }) => branch).filter((name) => !sent.includes(name));
  const notSent = names.filter((name) => !sent.includes(name) && !pushedOnly.includes(name));
  return [
    `${failure.name}: ${failure.error}`,
    `  sent: ${sent.length ? sent.join(", ") : "none"}`,
    ...(pushedOnly.length ? [`  pushed without its pull request: ${pushedOnly.join(", ")}`] : []),
    ...(notSent.length ? [`  not sent: ${notSent.join(", ")}`] : []),
    `  this plan is used; for the rest: ${prepareAgain(project, [...pushedOnly, ...notSent])}`,
  ].join("\n");
};

/** SND-R1, SND-R7: what the checks made again find wrong, and what moved since the plan; null: it may be sent. */
const presentRefusal = (project: string, plan: SendPlan, names: string[], read: ReadFacts): string | null => {
  const differences = planDifferences(plan, read);
  if (!differences.length && !read.problems.length) return null;
  return [`the plan no longer holds: nothing was sent; prepare it again: ${prepareAgain(project, names)}`, ...differences.map((difference) => `  ${difference}`), ...problemLines(names, read.problems)].join("\n");
};

/**
 * SND-R7: the plan of this digest sent exactly as it is written, bases first, or refused, nothing sent, when it is
 * missing, used, too old or changed, when a check of a send finds a problem, or when anything it showed has moved. A
 * retitle's plan is applied under the same rules (SND-R10).
 * digest: as the command line checked it, 64 hexadecimal characters. A dry run stops before the plan is moved.
 */
export const runApprove = (config: object, project: string, digest: string, { dryRun, bundle, factoryUid, gh, sync, say: sayRaw, timeoutMs = COMMAND_LIMIT_MS }: PrepareOptions): Result => {
  const say = (line: string): void => sayRaw(printable(line));
  const refusal = userStateRefusal(config) ?? sendRefusal(config, sync);
  if (refusal) return stop(refusal);
  const folders = sendFolders(userStatePaths(config, process.env, homedir()).sent, project);
  const file = readPlanText(folders, project, digest);
  if ("error" in file) return stop(file.error);
  const held = readPlan(file.text, { digest, project, now: Date.now() });
  if ("error" in held) return stop(held.error);
  const { plan } = held;
  const names = plan.branches.map(({ branch }) => branch);

  const stopped = syncFirst(config, project, { dryRun, sync, say, promptless: true, timeoutMs });
  if (stopped) return stop(stopped);
  if (plan.kind === "retitle") return approveRetitle(config, project, plan, { digest, claim: () => claimPlan(folders, digest, plan.kind), dryRun, bundle, factoryUid, gh, say, timeoutMs });
  const shownBases = plan.branches.flatMap(({ base, basePullRequest }) => (basePullRequest ? [{ name: base, pullRequest: basePullRequest.number }] : []));
  const read: { error: string } | ReadFacts = underSyncLock(config, project, () => readBatch(config, project, names, { bundle, factoryUid, gh, timeoutMs, shownBases }));
  if (read.error !== undefined) return stop(read.error);
  const moved = presentRefusal(project, plan, names, read);
  if (moved) return stop(moved);

  const entries = plan.branches.map(entryOf);
  // The plan's conflicts: the same tips on the same main conflict the same way, so they aren't looked for again.
  const unmergeable = new Map(plan.branches.flatMap(({ branch, conflicts: [conflict] }) => (conflict ? [[branch, conflict] as const] : [])));
  const lines = sendLines(project, entries, [...unprovenLines(names, read), ...suiteNotPassedLines(names, read), ...vmWorkLines(names, read), ...conflictNotes(names, { unmergeable })]);
  if (dryRun) {
    [...lines, `a run without --dry-run moves the plan to ${folders.sent}, then sends these`].forEach(say);
    return { ok: true };
  }
  const notClaimed = claimPlan(folders, digest, plan.kind);
  if (notClaimed) return stop(notClaimed);
  lines.forEach(say);
  const { failure, ...done } = sendEntries(config, project, entries, { approved: digest, gh, say, gitEnv: promptlessEnvFor(checkoutPath(config, project)), timeoutMs });
  return failure ? stop(failureText(project, names, { ...done, failure })) : { ok: true };
};
