// The merges that tell which branches of a batch conflict (spec docs/specs/SND-send-without-typing.md, SND-R13, SND-D11),
// made in the user's staging repo without a checkout: only objects are written, in a folder of their own that is removed
// at the end. Nothing of the branches is run or tested.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { committedMerge, mergeNamingFiles } from "./merge-check-io.mjs";
import { checkedBranches } from "./pr-check-plan.ts";
import type { BatchFacts } from "./pr-check-plan.ts";
import { conflictIn, mergeStacks } from "./pr-conflicts-plan.ts";
import type { MergeFacts, Unmergeable } from "./pr-conflicts-plan.ts";
import { checkingGit } from "./pr-io.mjs";

// In the staging repo, so that it goes with it. One name: a killed run's is found and removed by the next.
const OBJECTS = "nbs-merge-objects";

type Git = ReturnType<typeof checkingGit>;

/** The merges so far. head: main with `merged` in it, in that order. */
type Merged = { head: string; merged: string[]; unmergeable: Map<string, Unmergeable> };

/** The commits merged: each branch's tip, and the mailbox's main. */
type Commits = { main: string; tipOf: (branch: string) => string };

/** SND-R13: the first that conflicts with the branch alone, main, then each branch merged before it; else all of them together. */
const conflictOf = (git: Git, { main, tipOf }: Commits, { merged }: Merged, branch: string, files: string[]): Unmergeable => {
  for (const [name, commit] of [["main", main], ...merged.map((other) => [other, tipOf(other)])] as Array<[string, string]>) {
    const alone = mergeNamingFiles(git, [commit, tipOf(branch)]);
    if (alone.files) return conflictIn(name, alone.files);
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
 * merged: those above it have no line of their own, their base isn't ready.
 */
const mergeStack = (git: Git, commits: Commits, before: Merged, stack: string[]): Merged => {
  if (stack.some((branch) => before.unmergeable.has(branch))) return before;
  const pending = stack.filter((branch) => !before.merged.includes(branch));
  const top = pending.at(-1);
  if (top === undefined) return before;
  const whole = mergeBranch(git, commits, before, top, pending.slice(0, -1));
  if (pending.length === 1 || !whole.unmergeable.has(top)) return whole;
  return pending.reduce((sofar, branch) => (sofar.unmergeable.size > before.unmergeable.size ? sofar : mergeBranch(git, commits, sofar, branch)), before);
};

/**
 * SND-R13: the branches of a batch that can't be merged one after the other into the mailbox's main. The caller holds
 * the sync's lock. main: null when the mailbox has none. Throws when the folder of the merges can't be made or removed.
 */
export const readMerges = (staging: string, facts: BatchFacts & { main: string | null }): MergeFacts => {
  const ready = new Set(checkedBranches(facts).filter(({ notReady }) => !notReady.length).map(({ branch }) => branch));
  const stacks = mergeStacks(facts.bases.map(({ name, base }) => ({ branch: name, base, ready: ready.has(name) })));
  const { main, tips } = facts;
  if (!stacks.length) return {};
  if (main === null) return { mergesSkipped: "the mailbox has no main" };

  const objects = join(staging, OBJECTS);
  rmSync(objects, { recursive: true, force: true });
  mkdirSync(objects, { mode: 0o700 });
  try {
    const git = checkingGit(staging, { GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: join(staging, "objects") });
    if (mergeNamingFiles(git, [main, main]).tooOld) return { mergesSkipped: "this git is too old for it (git merge-tree --write-tree, from git 2.38)" };
    const tipOf = (branch: string): string => tips.get(branch) ?? "";
    const start: Merged = { head: main, merged: [], unmergeable: new Map() };
    return { unmergeable: stacks.reduce((sofar, stack) => mergeStack(git, { main, tipOf }, sofar, stack), start).unmergeable };
  } finally {
    rmSync(objects, { recursive: true, force: true });
  }
};
