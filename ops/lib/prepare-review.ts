// Prepare review on demand (spec docs/specs/PRV-prepare-review.md, PRV-S1): whether nbs review prepare starts the
// hourly pass first (PRV-R2, PRV-D2, PRV-D4), what its dry run says (PRV-R8), and the summary line of each project with
// its exit status (PRV-R6, PRV-Q3, PRV-Q5, PRV-D5). Pure.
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

/** PRV-R6, PRV-Q5: 0 when every report was written, even from an old copy; 1 when one wasn't. */
export const prepareExitCode = (results: Array<{ ok: boolean }>): number => (results.every((result) => result.ok) ? 0 : 1);
