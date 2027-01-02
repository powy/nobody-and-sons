// Which branches of a batch can't be merged one after the other (spec docs/specs/SND-send-without-typing.md, SND-R13,
// SND-Q10): in which order they are merged, and how a conflict is said. Pure: pr-conflicts-io.ts makes the merges.
import { counted, shownValue } from "./pr-problems-plan.ts";

/**
 * What a branch conflicts with: a branch, main, or null: the branches merged before it, none of which does alone.
 * files: the first five, as git names them; more: how many others.
 */
export type Conflict = { with: string | null; files: string[]; more: number };

/** Why a branch couldn't be merged after those before it: a conflict, or a merge that git couldn't make. */
export type Unmergeable = Conflict | { error: string };

/** What the merges of a batch found. Neither field: they weren't asked for. */
export type MergeFacts = {
  unmergeable?: Map<string, Unmergeable>;
  /** why no branch was merged, when none could be */
  mergesSkipped?: string;
};

const FILES_SHOWN = 5;

/** The conflict of a branch in these files. */
export const conflictIn = (other: string | null, files: string[]): Conflict => ({ with: other, files: files.slice(0, FILES_SHOWN), more: Math.max(0, files.length - FILES_SHOWN) });

/** A branch's conflicts as the document and a plan give them: one at most, and none for a merge that git couldn't make. */
export const documentConflicts = (unmergeable: Unmergeable | null | undefined): Conflict[] => (unmergeable && !("error" in unmergeable) ? [unmergeable] : []);

/** Why the branch isn't ready, without the files. */
export const conflictReason = (unmergeable: Unmergeable): string => {
  if ("error" in unmergeable) return "git can't merge it";
  return `conflicts with ${unmergeable.with === null ? "the branches before it" : shownValue(unmergeable.with)}`;
};

/** The files in conflict, the others counted; empty when git names none. */
const filesText = ({ files, more }: Conflict): string => `${files.map(shownValue).join(", ")}${more ? ` and ${more} more` : ""}`;

/** The reason with its details: the files, or git's own words. */
export const conflictText = (unmergeable: Unmergeable): string => {
  const reason = conflictReason(unmergeable);
  if ("error" in unmergeable) return `${reason}: ${shownValue(unmergeable.error)}`;
  return unmergeable.files.length ? `${reason} in ${filesText(unmergeable)}` : reason;
};

/** The details alone, for a line that gives the reason already; null without any. */
export const conflictDetail = (unmergeable: Unmergeable): string | null => {
  if ("error" in unmergeable) return `git: ${shownValue(unmergeable.error)}`;
  return unmergeable.files.length ? `files: ${filesText(unmergeable)}` : null;
};

/** The line of a list or an approval when no branch was merged, without its indent; none when they were. */
export const mergesSkippedLines = (why: string | undefined): string[] => (why === undefined ? [] : [`conflicts between branches not checked: ${why}`]);

/** SND-R13: what the list of a send says of the conflicts of `names`, the branches it sends. */
export const conflictNotes = (names: string[], { unmergeable, mergesSkipped }: MergeFacts): string[] => {
  const lines = names.flatMap((name) => {
    const found = unmergeable?.get(name);
    return found ? [`    ${shownValue(name)}: ${conflictText(found)}`] : [];
  });
  return [...(lines.length ? [`  ${counted(lines.length, "branch", "branches")} can't be merged after the others:`, ...lines] : []), ...mergesSkippedLines(mergesSkipped).map((line) => `  ${line}`)];
};

/** A branch to merge. base: null when it isn't known; ready: it would be, its conflicts aside. */
export type BranchToMerge = { branch: string; base: string | null; ready: boolean };

/**
 * SND-R13, SND-Q10: the merges to make, in order. Each is a stack, from its lowest branch to its top, whose merge brings
 * the others: a branch under several tops is in several. The stacks of the ready branches come first, so that a branch
 * that can't go never pushes out one that can; then each stack is at its lowest branch's place in `branches`, which are
 * in the batch's order.
 */
export const mergeStacks = (branches: BranchToMerge[]): string[][] => {
  const baseOf = new Map(branches.map(({ branch, base }) => [branch, base]));
  const placeOf = new Map(branches.map(({ branch }, place) => [branch, place]));
  // A base is an ancestor of its branch: this ends at main, or at a branch not in the list.
  const stackOf = (branch: string): string[] => {
    const base = baseOf.get(branch) ?? null;
    return base !== null && baseOf.has(base) ? [...stackOf(base), branch] : [branch];
  };
  const stacksAmong = (ready: boolean): string[][] => {
    const stacks = branches.filter((candidate) => candidate.ready === ready).map(({ branch }) => stackOf(branch));
    const underAnother = new Set(stacks.flatMap((stack) => stack.slice(0, -1)));
    const lowestPlace = ([lowest = ""]: string[]): number => placeOf.get(lowest) ?? 0;
    return stacks.filter((stack) => !underAnother.has(stack.at(-1) ?? "")).toSorted((one, other) => lowestPlace(one) - lowestPlace(other));
  };
  return [...stacksAmong(true), ...stacksAmong(false)];
};
