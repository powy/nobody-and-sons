// nbs pr <project> --prepare, with branches, --ready or --retitle <branch> (spec docs/specs/SND-send-without-typing.md,
// SND-R6, SND-R10), run as the user: the checks of a send or a retitle, then its plan written in the user's state folder
// instead of a question. It pushes, opens and edits nothing, and never waits for anybody: no prompt, a time limit on each
// command.
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { userStatePaths } from "./layout.mjs";
import { COMMAND_LIMIT_MS } from "./limited-run.ts";
import { runBatch } from "./pr-batch-io.mjs";
import { printable } from "./pr-plan.mjs";
import { reasonOf } from "./pr-problems-plan.ts";
import { runReady } from "./pr-ready-io.ts";
import { runRetitle } from "./pr-retitle-io.ts";
import { sendFolders } from "./pr-send-folders.ts";
import { outdatedPlanFiles, planDigest, planFileName, sendPlan, unfinishedPlanName } from "./pr-send-plan.ts";
import type { CheckedPlan, CheckedSend, PreparedPlan } from "./pr-send-plan.ts";
import { userStateRefusal } from "./user-state.mjs";

export type PrepareOptions = {
  dryRun: boolean;
  /** has factory write a fresh branches.bundle (ADR-0015's wrapper), within a time limit of its own */
  bundle: () => { ok: boolean; error?: string };
  factoryUid: number;
  /** the gh command */
  gh: string;
  /** PRM-R3's sync, first in every run (PRM-D21), that never waits either; its own dry run in a dry run */
  sync: (options: { dryRun: boolean }) => { ok: boolean; error?: string };
  /** one line for the user */
  say: (line: string) => void;
  /** the time each network command gets */
  timeoutMs?: number;
};

/** SND-R6: the plan whole or not at all: written aside, private, then renamed. Returns its path. */
const writePlan = (folder: string, plan: PreparedPlan,digest: string): string => {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const temporary = join(folder, unfinishedPlanName(digest, process.pid));
  const path = join(folder, planFileName(digest));
  try {
    writeFileSync(temporary, `${JSON.stringify(plan, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  return path;
};

/** SND-R6: the plans older than a day removed. One that can't be is no failure: it is only said. */
const removeOutdatedPlans = (folder: string, say: (line: string) => void): void => {
  try {
    if (!lstatSync(folder, { throwIfNoEntry: false })) return;
    const files = readdirSync(folder).flatMap((name) => {
      const stat = lstatSync(join(folder, name), { throwIfNoEntry: false });
      return stat?.isFile() ? [{ name, modifiedAt: stat.mtimeMs }] : [];
    });
    for (const name of outdatedPlanFiles(files, Date.now())) rmSync(join(folder, name), { force: true });
  } catch (error) {
    say(`the plans older than a day can't be removed: ${reasonOf(error)}`);
  }
};

type Result = { ok: boolean; error?: string };
/** The options of a run that asks nothing, and what takes its checked plan. */
type PreparingOptions = PrepareOptions & { prepare: (checked: CheckedPlan) => Result; confirm: () => boolean };

/**
 * SND-R6: one run that ends with a plan instead of a question: the old plans removed, then run(options) makes its checks
 * and gives the plan to options.prepare, which shows it and writes it under its digest, the last line said. A dry run
 * shows it and writes nothing.
 */
const preparing = (config: object, project: string, { dryRun, say: sayRaw, timeoutMs = COMMAND_LIMIT_MS, ...given }: PrepareOptions, run: (options: PreparingOptions) => Result): Result => {
  const say = (line: string): void => sayRaw(printable(line));
  const refusal = userStateRefusal(config);
  if (refusal) return { ok: false, error: `${refusal} (nothing was pushed)` };
  const { plans: folder } = sendFolders(userStatePaths(config, process.env, homedir()).sent, project);
  if (!dryRun) removeOutdatedPlans(folder, say);
  const prepare = ({ lines, main, plan: planOf }: CheckedPlan): Result => {
    if (main === null) return { ok: false, error: "the mailbox has no main to prepare a plan against: nothing was pushed" };
    lines.forEach(say);
    if (dryRun) {
      say(`a run without --dry-run writes this plan, named by its digest, in ${folder}; it pushes nothing`);
      return { ok: true };
    }
    const plan = planOf({ project, at: new Date().toISOString(), main });
    const digest = planDigest(plan);
    try {
      say(`nothing was pushed; the plan, its descriptions whole: ${writePlan(folder, plan, digest)}`);
    } catch (error) {
      return { ok: false, error: printable(`the plan can't be written: ${reasonOf(error)}`) };
    }
    say(`digest: ${digest}`);
    return { ok: true };
  };
  return run({ ...given, dryRun, say, timeoutMs, prepare, confirm: () => false });
};

/**
 * SND-R6: the plan of a send of `branches`, or of every ready branch (null), written and shown as the approval would
 * show it. With a problem, or nothing to send, none is written. Returns {ok, error?}.
 */
export const runPrepare = (config: object, project: string, branches: string[] | null, options: PrepareOptions): Result =>
  preparing(config, project, options, ({ prepare, timeoutMs, ...given }) => {
    const sending = { ...given, timeoutMs, prepare: ({ entries, lines, read }: CheckedSend) => prepare({ lines, main: read.main, plan: (made) => sendPlan(entries, { ...read, ...made }) }) };
    return branches ? runBatch(config, project, branches, sending) : runReady(config, project, sending);
  });

/** SND-R10: the plan of a retitle of `branch`, written and shown the same way. With nothing to change, none is written. */
export const runPrepareRetitle = (config: object, project: string, branch: string, options: PrepareOptions): Result =>
  preparing(config, project, options, (given) => runRetitle(config, project, branch, given));
