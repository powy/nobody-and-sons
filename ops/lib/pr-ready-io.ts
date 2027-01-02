// nbs pr <project> --ready (spec docs/specs/SND-send-without-typing.md, SND-R5), run as the user: the ready branches of
// the mailbox, found by the checks of a batch (pr-batch-io.mjs), then sent like one, after one approval.
import { readBatch, sayDryRun, sendApproved, sendRefusal, syncFirst, underSyncLock } from "./pr-batch-io.mjs";
import { approvalLines, sendLines } from "./pr-batch-plan.mjs";
import { checkedBranches } from "./pr-check-plan.ts";
import type { BatchFacts } from "./pr-check-plan.ts";
import { conflictNotes } from "./pr-conflicts-plan.ts";
import { printable } from "./pr-plan.mjs";
import { choiceLine, leftOutLines, nothingReadyLine } from "./pr-ready-plan.ts";
import type { CheckedSend, PlanEntry } from "./pr-send-plan.ts";
import { vmWorkLines } from "./pr-vm-work-plan.ts";

export type ReadyOptions = {
  dryRun: boolean;
  /** has factory write a fresh branches.bundle (ADR-0015's wrapper) */
  bundle: () => { ok: boolean; error?: string };
  factoryUid: number;
  /** the gh command */
  gh: string;
  /** shows the lines and returns the user's answer (true: approved) */
  confirm: (lines: string[]) => boolean;
  /** PRM-R3's sync, first in every run (PRM-D21); its own dry run in a dry run */
  sync: (options: { dryRun: boolean }) => { ok: boolean; error?: string };
  /** one line for the user */
  say: (line: string) => void;
  /** SND-R6: takes the checked branches instead of the question and the send, in a dry run too */
  prepare?: (send: CheckedSend) => { ok: boolean; error?: string };
  /** the time each network command gets; none: no limit */
  timeoutMs?: number;
};

/** A branch that can go, as the approval shows it and sendBranch sends it (pr-batch-io.mjs, readEntries). */
type Entry = PlanEntry & { basePr?: number; openPr?: number };
type ReadFacts = Omit<BatchFacts, "entries"> & { entries: Entry[]; main: string | null; error?: undefined };

const stop = (error: string): { ok: false; error: string } => ({ ok: false, error: printable(error) });

/**
 * SND-R5: sends every ready branch of the mailbox, bases first, after one approval that also names those left out and
 * why. A branch left out, for a problem or anything else, is no failure, nor is finding nothing ready.
 */
export const runReady = (config: object, project: string, { dryRun, bundle, factoryUid, gh, confirm, sync, say: sayRaw, prepare, timeoutMs }: ReadyOptions): { ok: boolean; error?: string } => {
  const say = (line: string): void => sayRaw(printable(line));
  const stopped = sendRefusal(config, sync) ?? syncFirst(config, project, { dryRun, sync, say, promptless: prepare !== undefined, timeoutMs });
  if (stopped) return stop(stopped);
  const read: { error: string } | ReadFacts = underSyncLock(config, project, () => readBatch(config, project, null, { bundle, factoryUid, gh, timeoutMs, judging: true }));
  if (read.error !== undefined) return stop(read.error);
  const branches = checkedBranches(read);
  const ready = new Set(branches.filter(({ notReady }) => !notReady.length).map(({ branch }) => branch));
  if (!ready.size) {
    say(nothingReadyLine(project, branches, read.copyAge));
    return { ok: true };
  }
  const leftOut = leftOutLines(project, branches);
  // SND-Q9: a ready branch can still have something to say of its VM (it can't follow its base).
  const sending = read.entries.map(({ name }) => name).filter((name) => ready.has(name));
  const notes = [choiceLine(read.copyAge), ...vmWorkLines(sending, read), ...conflictNotes(sending, read)];
  if (dryRun && !prepare) {
    [...leftOut, ...notes].forEach(say);
    return sayDryRun(config, project, [...ready], { problems: [], bases: read.bases.filter(({ name }) => ready.has(name)), nothing: [] }, say);
  }
  // PRM-D21: a base that doesn't go with them is shown with its open pull request.
  const entries = read.entries
    .filter(({ name }) => ready.has(name))
    .map((entry) => {
      const basePr = ready.has(entry.base) ? undefined : read.pullRequests.get(entry.base)?.number;
      return basePr === undefined ? entry : { ...entry, basePr };
    });
  if (prepare) return prepare({ entries, lines: [...leftOut, ...sendLines(project, entries, notes)], read });
  return sendApproved(config, project, entries, [...leftOut, ...approvalLines(project, entries, notes)], { gh, confirm, say });
};
