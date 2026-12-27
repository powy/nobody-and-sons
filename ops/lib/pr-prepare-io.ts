// nbs pr <project> <branch>... --prepare, or --ready --prepare (spec docs/specs/SND-send-without-typing.md, SND-R6), run
// as the user: the checks of a send, then its plan written in the user's state folder instead of a question. It pushes
// and opens nothing, and never waits for anybody: no prompt, a time limit on each command.
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { userStatePaths } from "./layout.mjs";
import { COMMAND_LIMIT_MS } from "./limited-run.ts";
import { runBatch } from "./pr-batch-io.mjs";
import type { BatchFacts } from "./pr-check-plan.ts";
import { printable } from "./pr-plan.mjs";
import { runReady } from "./pr-ready-io.ts";
import { outdatedPlanFiles, planDigest, planFileName, sendPlan, unfinishedPlanName } from "./pr-send-plan.ts";
import type { PlanEntry, SendPlan } from "./pr-send-plan.ts";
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

/** A send whose checks passed: what the approval would show (without its question), and what it was made from. */
export type CheckedSend = { entries: PlanEntry[]; lines: string[]; read: Pick<BatchFacts, "pullRequests" | "checks" | "vmWork"> & { main: string | null } };

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** SND-R6: the plan whole or not at all: written aside, private, then renamed. Returns its path. */
const writePlan = (folder: string, plan: SendPlan, digest: string): string => {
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

/**
 * SND-R6: the plan of a send of `branches`, or of every ready branch (null), written under its digest and shown as the
 * approval would show it; the digest is the last line said. With a problem, or nothing to send, none is written. A dry
 * run shows it and writes nothing. Returns {ok, error?}.
 */
export const runPrepare = (config: object, project: string, branches: string[] | null, { dryRun, bundle, factoryUid, gh, sync, say: sayRaw, timeoutMs = COMMAND_LIMIT_MS }: PrepareOptions): { ok: boolean; error?: string } => {
  const say = (line: string): void => sayRaw(printable(line));
  const refusal = userStateRefusal(config);
  if (refusal) return { ok: false, error: `${refusal} (nothing was pushed)` };
  const folder = join(userStatePaths(config, process.env, homedir()).sent, project, "plans");
  if (!dryRun) removeOutdatedPlans(folder, say);
  const prepare = ({ entries, lines, read }: CheckedSend): { ok: boolean; error?: string } => {
    const { main } = read;
    if (main === null) return { ok: false, error: "the mailbox has no main to prepare a send against: nothing was pushed" };
    lines.forEach(say);
    if (dryRun) {
      say(`a run without --dry-run writes this plan, named by its digest, in ${folder}; it pushes nothing`);
      return { ok: true };
    }
    const plan = sendPlan(entries, { ...read, project, at: new Date().toISOString(), main });
    const digest = planDigest(plan);
    try {
      say(`nothing was pushed; the plan, its descriptions whole: ${writePlan(folder, plan, digest)}`);
    } catch (error) {
      return { ok: false, error: printable(`the plan can't be written: ${reasonOf(error)}`) };
    }
    say(`digest: ${digest}`);
    return { ok: true };
  };
  const options = { dryRun, bundle, factoryUid, gh, sync, say, timeoutMs, prepare, confirm: () => false };
  return branches ? runBatch(config, project, branches, options) : runReady(config, project, options);
};
