// Prepare review on demand (spec docs/specs/PRV-prepare-review.md, PRV-S1): whether nbs review prepare starts the
// hourly pass first (PRV-R2, PRV-D2, PRV-D4), what its dry run says (PRV-R8), the summary line of each project with its
// exit status (PRV-R6, PRV-Q3, PRV-Q5, PRV-D5), and the report file's first line when its copy wasn't refreshed (PRV-D5). Pure.
import { hourlyNowCommands } from "./hourly-units.mjs";
import { copyAge } from "./review-plan.ts";

export type CopyStep = { start: boolean; why: string | null };
export type Counts = { ready: number; notReady: number; toSettle: number };

const oneLine = (text: string) => text.replace(/[\r\n\t]+/g, " ");

/**
 * PRV-R2: the hourly pass is started first, unless --no-copy (which wins: the user asked for no copy), or LOGS-D6's
 * refusal (its reason); PRV-D4: never on the timer's --new run, which runs right after a pass and says nothing of it.
 */
export const copyStep = ({ noCopy, onlyNew, refusal }: { noCopy: boolean; onlyNew: boolean; refusal: string | null }): CopyStep => {
  if (onlyNew) return { start: false, why: null };
  if (noCopy) return { start: false, why: "--no-copy" };
  if (refusal) return { start: false, why: refusal };
  return { start: true, why: null };
};

/** PRV-R8: the dry run's line about the pass, with the command the real run would run; null when there is nothing to say. */
export const dryRunCopyLine = (step: CopyStep, { interactive }: { interactive: boolean }): string | null => {
  if (step.start) return `would start the hourly pass and wait for it (${hourlyNowCommands("inactive", { interactive })[0].join(" ")}), then prepare from its copy`;
  if (step.why === null) return null;
  return `would not start the hourly pass (${oneLine(step.why)}): would prepare from the last copy`;
};

/** PRV-R6: what the report lists: its ready branches, the others, and what waits for the user's answer (REV-R7). */
export const reportCounts = (entries: Array<{ state: string }>, settle: unknown[]): Counts => {
  const ready = entries.filter((entry) => entry.state === "ready").length;
  return { ready, notReady: entries.length - ready, toSettle: settle.length };
};

/**
 * PRV-R6, PRV-Q3, PRV-D5: one line per project: the report, the copy's age and, when the copy wasn't refreshed, why;
 * then the counts. Never text from the VM.
 */
export const summaryLine = ({ project, report, copyAt, now, counts, notRefreshed }: { project: string; report: string; copyAt: string | null; now: string; counts: Counts; notRefreshed: string | null }): string => {
  const copy = `copy ${copyAge(copyAt, now)}${notRefreshed ? `, not refreshed (${oneLine(notRefreshed)})` : ""}`;
  return `${project}: ${report}; ${copy}; ${counts.ready} ready, ${counts.notReady} not ready, ${counts.toSettle} waiting for your answer`;
};

/** PRV-D5: the report file's first line when its copy wasn't refreshed (a report opened later says it may be stale); null when it was. */
export const staleCopyLine = ({ copyAt, now, notRefreshed }: { copyAt: string | null; now: string; notRefreshed: string | null }): string | null =>
  notRefreshed ? `Copy not refreshed: ${oneLine(notRefreshed)}, ${copyAge(copyAt, now)}.` : null;

/** PRV-R6, PRV-Q5: 0 when every report was written, even from an old copy; 1 when one wasn't. */
export const prepareExitCode = (results: Array<{ ok: boolean }>): number => (results.every((result) => result.ok) ? 0 : 1);

// ---- PRV-S2: every project, one pass for all (PRV-R3); one prepare at a time (PRV-R5, PRV-D6) ----

/** PRV-R5: a second prepare refused (as the hourly pass's exit for a live lock, LOGS-S3a). */
export const PREPARE_BUSY = 75;
/** PRV-D6: the lock's name in the reports' folder (<state>/reviews/, PRV-R9). */
export const PREPARE_LOCK = ".prepare.lock";

/**
 * PRV-D9: the review reports still under their old name (<state>/meetings, there): a real run (prepare or push) would
 * make reviews/ beside them, and their rename (nbs factory update's review-timer step) would be refused for good. The
 * reason, or null when there is nothing under the old name; a dry run says it and goes on (it writes nothing).
 */
export const oldReportsRefusal = (rename: { from: string; to: string } | null, there: boolean): string | null =>
  rename && there ? `${rename.from} holds the review reports under their old name: run nbs factory update (its review-timer step renames it ${rename.to}), then again` : null;

/** PRV-R5, PRV-Q4: the running prepare named, with when it started. */
export const preparingMessage = (holder: { what: string; pid: number | string; started: string }): string =>
  `another review is being prepared (${holder.what}, PID ${holder.pid}, since ${holder.started}): run again when it is done`;

export type CopyPlan = { start: boolean; why: Record<string, string | null> };

/**
 * PRV-R2, R3: one pass serves every project: started when at least one project would be refreshed by it; each project
 * keeps its own reason not to be (--no-copy, the installed engine not declaring it, the timer held).
 */
export const copyPlan = (projects: string[], { noCopy, onlyNew, refusals }: { noCopy: boolean; onlyNew: boolean; refusals: Record<string, string | null> }): CopyPlan => {
  const steps = projects.map((project) => [project, copyStep({ noCopy, onlyNew, refusal: refusals[project] ?? null })] as const);
  return { start: steps.some(([, step]) => step.start), why: Object.fromEntries(steps.map(([project, step]) => [project, step.why])) };
};

/** PRV-R2: a pass that failed leaves every project it would have refreshed not refreshed, with its reason. */
export const afterPass = (plan: CopyPlan, failure: string | null): Record<string, string | null> =>
  plan.start && failure ? Object.fromEntries(Object.entries(plan.why).map(([project, why]) => [project, why ?? failure])) : plan.why;
