// nbs pr <project> --check (spec docs/specs/SND-send-without-typing.md, SND-R2, SND-R4, SND-R12), run as the user: the checks
// of a batch (pr-batch-io.mjs) and their list. It asks nothing and sends nothing: only the user's copies of the mailbox
// (the bundle, the staging repo) are refreshed. It never waits for anybody: no prompt, a time limit on each command.
import { checkoutPath, usesWorkspaces } from "./layout.mjs";
import { COMMAND_LIMIT_MS } from "./limited-run.ts";
import { mainNote, readBatch, underSyncLock } from "./pr-batch-io.mjs";
import { checkDocument, checkLines, checkedBranches } from "./pr-check-plan.ts";
import type { BatchFacts, CheckDocument } from "./pr-check-plan.ts";
import { mergesSkippedLines } from "./pr-conflicts-plan.ts";
import { branchRefusal, printable } from "./pr-plan.mjs";
import { nameProblems, problemLines, problemsHeadline } from "./pr-problems-plan.ts";
import { syncChecks } from "./pr-sync-io.mjs";
import { unreadTasksLines } from "./pr-vm-work-plan.ts";
import { readBranchChecks } from "./state-copy-io.ts";

export type CheckOptions = {
  /** has factory write a fresh branches.bundle (ADR-0015's wrapper), within a time limit of its own */
  bundle: () => { ok: boolean; error?: string };
  factoryUid: number;
  /** the gh command */
  gh: string;
  /** one line for the user */
  say: (line: string) => void;
  /** SND-R4: given, it takes the list as one document, and say gets the notes only */
  sayDocument?: (document: CheckDocument) => void;
  /** the time each network command gets */
  timeoutMs?: number;
};

/** The facts of a check that looked nothing up: every name was refused. */
const NOTHING_READ: BatchFacts = { names: [], problems: [], entries: [], bases: [], nothing: [], tips: new Map(), pullRequests: new Map(), lastPullRequests: new Map(), checks: new Map(), copyAge: null, vmWork: new Map() };

const stop = (error: string): { ok: false; error: string } => ({ ok: false, error: printable(error) });

/**
 * SND-R2: the list of the problems of `branches`, or of every branch of the mailbox not in its main when none is named.
 * Returns {ok: true} when no branch has a problem; else {ok: false, error}: how many there are, or what stopped the
 * whole run before the list.
 */
export const runCheck = (config: object, project: string, branches: string[], { bundle, factoryUid, gh, say: sayRaw, sayDocument, timeoutMs = COMMAND_LIMIT_MS }: CheckOptions): { ok: boolean; error?: string } => {
  const say = (line: string): void => sayRaw(printable(line));
  if (!usesWorkspaces(config)) return stop("nbs pr needs the split layout: the bundles live in exchange/<project>/ (ADR-0015, PRM-D12)");
  const documentOf = (facts: BatchFacts): CheckDocument => checkDocument(checkedBranches(facts), { project, at: new Date().toISOString(), copyAge: facts.copyAge });
  const names = [...new Set(branches)];
  const refusedNames = nameProblems(names);
  const accepted = names.filter((name) => branchRefusal(name) === null);
  // Nothing to look up: no sudo.
  if (names.length && !accepted.length) {
    if (sayDocument) sayDocument(documentOf({ ...NOTHING_READ, ...readBranchChecks(config, project, []), names, problems: refusedNames }));
    else problemLines(names, refusedNames).forEach(say);
    return stop(problemsHeadline(refusedNames));
  }
  const refusal = syncChecks(config, project, checkoutPath(config, project));
  if (refusal) return stop(refusal);
  const note = mainNote(config, project, { promptless: true, timeoutMs });
  if (note) say(note);
  const read: { error: string } | (BatchFacts & { error?: undefined }) = underSyncLock(config, project, () => readBatch(config, project, names.length ? accepted : null, { bundle, factoryUid, gh, timeoutMs, judging: true }));
  if (read.error !== undefined) return stop(read.error);
  const problems = [...refusedNames, ...read.problems];
  const facts: BatchFacts = { ...read, names: names.length ? names : read.names, problems };
  if (sayDocument) {
    // The document has no field for them.
    [...unreadTasksLines(read.tasksUnread), ...mergesSkippedLines(read.mergesSkipped)].forEach((line) => say(line.trim()));
    sayDocument(documentOf(facts));
  } else checkLines(checkedBranches(facts), read.copyAge, read).forEach(say);
  return problems.length ? stop(problemsHeadline(problems)) : { ok: true };
};
