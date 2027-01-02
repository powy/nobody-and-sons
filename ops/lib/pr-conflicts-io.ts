// The merges that tell which branches of a batch conflict (spec docs/specs/SND-send-without-typing.md, SND-R13, SND-D11),
// made in the user's staging repo without a checkout: only objects are written, in a folder of their own that is removed
// at the end. Nothing of the branches is run or tested.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { inWords } from "./limited-run.ts";
import { committedMerge, mergeNamingFiles } from "./merge-check-io.mjs";
import { checkedBranches } from "./pr-check-plan.ts";
import type { BatchFacts } from "./pr-check-plan.ts";
import { conflictIn, mergeStacks } from "./pr-conflicts-plan.ts";
import type { MergeFacts, Unmergeable } from "./pr-conflicts-plan.ts";
import { checkingGit } from "./pr-io.mjs";

// In the staging repo, so that it goes with it. One name: a killed run's is found and removed by the next.
const OBJECTS = "nbs-merge-objects";

/** What all the merges of a run get together: the branches are the VM's, and the sync's lock is held meanwhile. */
const MERGES_LIMIT_MS = 2 * 60 * 1000;

type Git = ReturnType<typeof checkingGit>;

/** git for the merges, its objects written in `objects`; once limitMs have passed since now, each command fails, saying so. */
const mergingGit = (staging: string, objects: string, limitMs: number): Git => {
  const deadline = Date.now() + limitMs;
  const env = { GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: join(staging, "objects") };
  const late = new Error(`the merges of this run took more than ${inWords(limitMs)}`);
  return (args) => {
    const left = deadline - Date.now();
    // Not started: a limit of 0 would be none.
    if (left <= 0) return { pid: 0, output: [], stdout: "", stderr: "", status: null, signal: null, error: late };
    const result = checkingGit(staging, { env, timeoutMs: left })(args);
    // A signal with an error: ended by its limit.
    return result.error && result.signal ? { ...result, error: late } : result;
  };
};

/** The merges so far. head: main with `merged` in it, in that order. */
type Merged = { head: string; merged: string[]; unmergeable: Map<string, Unmergeable> };

/** The commits merged: each branch's tip, and the mailbox's main. */
type Commits = { main: string; tipOf: (branch: string) => string };

/** SND-R13: the first that conflicts with the branch alone, main, then each branch merged before it; else all of them together. */
const conflictOf = (git: Git, { main, tipOf }: Commits, { merged }: Merged, branch: string, files: string[]): Unmergeable => {
  for (const [name, commit] of [["main", main], ...merged.map((other) => [other, tipOf(other)])] as Array<[string, string]>) {
    const alone = mergeNamingFiles(git, [commit, tipOf(branch)]);
    if (alone.files) return conflictIn(name, alone.files);
    // Not known: never "none alone".
    if (alone.error !== undefined) return { error: alone.error };
  }
  return conflictIn(null, files);
};

/** One branch merged into what is merged so far, with the branches `brought` under it; or why it couldn't be. */
const mergeBranch = (git: Git, commits: Commits, before: Merged, branch: string, brought: string[] = []): Merged => {
  const tip = commits.tipOf(branch);
  const result = mergeNamingFiles(git, [before.head, tip]);
  const unmergeableFor = (why: Unmergeable): Merged => ({ ...before, unmergeable: new Map([...before.unmergeable, [branch, why]]) });
  if (result.files) return unmergeableFor(conflictOf(git, commits, before, branch, result.files));
  if (result.tree === undefined) return unmergeableFor({ error: result.error });
  const made = committedMerge(git, result.tree, [before.head, tip]);
  if (made.commit === undefined) return unmergeableFor({ error: made.error });
  return { ...before, head: made.commit, merged: [...before.merged, ...brought, branch] };
};

/**
 * SND-R13: a stack merged once, by its top; when that fails, from its bottom, up to the first branch that can't be
 * merged: those above it have no line of their own, their base isn't ready. In the stack of a ready branch, what was
 * merged above the last ready one is dropped then: a base already sent waits for the others' turn (SND-Q10).
 * A stack that holds a branch known not to merge: nothing of a ready one, else what is under that branch.
 */
const mergeStack = (git: Git, commits: Commits, ready: Set<string>, before: Merged, stack: string[]): Merged => {
  const failed = stack.findIndex((branch) => before.unmergeable.has(branch));
  if (failed !== -1 && ready.has(stack.at(-1) ?? "")) return before;
  // In the others' turn, what is under the one that failed is still merged: a base already sent may be in no other stack.
  const pending = (failed === -1 ? stack : stack.slice(0, failed)).filter((branch) => !before.merged.includes(branch));
  const top = pending.at(-1);
  if (top === undefined) return before;
  const whole = mergeBranch(git, commits, before, top, pending.slice(0, -1));
  if (pending.length === 1 || !whole.unmergeable.has(top)) return whole;
  let [kept, sofar] = [before, before];
  for (const branch of pending) {
    sofar = mergeBranch(git, commits, sofar, branch);
    if (sofar.unmergeable.has(branch)) return { ...kept, unmergeable: sofar.unmergeable };
    if (ready.has(branch) || !ready.has(top)) kept = sofar;
  }
  return sofar;
};

/**
 * SND-R13: the branches of a batch that can't be merged one after the other into the mailbox's main. The caller holds
 * the sync's lock. main: null when the mailbox has none. limitMs: the limit of the run's commands; all the merges get it
 * together, 2 minutes at most, and a branch not merged by then is one that git can't merge. Throws when the folder of the merges can't be made or removed.
 */
export const readMerges = (staging: string, facts: BatchFacts & { main: string | null }, limitMs = MERGES_LIMIT_MS): MergeFacts => {
  const ready = new Set(checkedBranches(facts).filter(({ notReady }) => !notReady.length).map(({ branch }) => branch));
  const stacks = mergeStacks(facts.bases.map(({ name, base }) => ({ branch: name, base, ready: ready.has(name) })));
  const { main, tips } = facts;
  if (!stacks.length) return {};
  if (main === null) return { mergesSkipped: "the mailbox has no main" };

  const objects = join(staging, OBJECTS);
  rmSync(objects, { recursive: true, force: true });
  mkdirSync(objects, { mode: 0o700 });
  try {
    const git = mergingGit(staging, objects, Math.min(limitMs, MERGES_LIMIT_MS));
    if (mergeNamingFiles(git, [main, main]).tooOld) return { mergesSkipped: "this git is too old for it (git merge-tree --write-tree, from git 2.38)" };
    const tipOf = (branch: string): string => tips.get(branch) ?? "";
    const start: Merged = { head: main, merged: [], unmergeable: new Map() };
    return { unmergeable: stacks.reduce((sofar, stack) => mergeStack(git, { main, tipOf }, ready, sofar, stack), start).unmergeable };
  } finally {
    rmSync(objects, { recursive: true, force: true });
  }
};
