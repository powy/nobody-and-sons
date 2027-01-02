// FLW-D15: the content check of a refresh merge, one copy for FLW-S7 (the staging repo, before a push to GitHub) and
// FLW-S8 (the mailbox, as factory, before a branch is deleted): a commit's tree against git merge-tree's clean merge
// of its two parents. Also SND-R13's merges, which look for conflicts between branches. `git(args)` runs git in the
// repo with no user or system config (the caller's runner sees to it), so nothing of the host's (merge drivers, rename
// settings) changes the result.
import { short } from "./pr-follow-plan.mjs";

// Rename detection pinned, a directory rename a conflict: a file moved into a new folder is never taken as clean.
const MERGE_SETTINGS = ["-c", "merge.renames=true", "-c", "merge.directoryRenames=conflict"];

const failedWords = (result) => (result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().split("\n").slice(-3).join(" / "));

/** git merge-tree's tree for two parents: { tree } when clean, { tree: null } on a conflict, { error } otherwise. */
export const mergedTreeOf = (git, parents) => {
  const merged = git([...MERGE_SETTINGS, "merge-tree", "--write-tree", "--no-messages", ...parents]);
  if (merged.status === 0) return { tree: merged.stdout.split("\n")[0].trim() };
  if (merged.status === 1) return { tree: null };
  return { error: failedWords(merged) };
};

const lines = (text) => text.split("\0").filter(Boolean);

const mergeTreeNamingFiles = (git, parents) => git([...MERGE_SETTINGS, "merge-tree", "--write-tree", "--no-messages", "--name-only", "-z", ...parents]);

/**
 * SND-R13: the same merge, its conflicts named: { tree } when clean, { files } in conflict (none when git names none),
 * { error } otherwise, with tooOld for a git that doesn't know --write-tree (before 2.38: its usage, exit 129).
 * @returns {{ tree: string, files?: undefined, error?: undefined, tooOld?: undefined } | { files: string[], tree?: undefined, error?: undefined, tooOld?: undefined } | { error: string, tooOld: boolean, tree?: undefined, files?: undefined }}
 */
export const mergeNamingFiles = (git, parents) => {
  const merged = mergeTreeNamingFiles(git, parents);
  const [tree, ...files] = lines(merged.stdout ?? "");
  if (merged.status === 0) return { tree };
  if (merged.status === 1) return { files };
  return { error: failedWords(merged), tooOld: merged.status === 129 };
};

// merge-tree merges commits, not trees: a merge that others follow is made one, on no branch and under no one's name.
const NOBODY = ["-c", "user.name=nbs", "-c", "user.email=nbs@localhost"];

/**
 * SND-R13: a merge's tree as a commit on no branch: { commit }, or { error }.
 * @returns {{ commit: string } | { error: string, commit?: undefined }}
 */
export const committedMerge = (git, tree, parents) => {
  const made = git([...NOBODY, "commit-tree", tree, ...parents.flatMap((parent) => ["-p", parent]), "-m", "nbs: a merge tried"]);
  return made.status === 0 ? { commit: made.stdout.trim() } : { error: failedWords(made) };
};

/**
 * FLW-D15, FLW-D24: what a merge that resolved a conflict holds: { files } in conflict between its parents, and { others }
 * it changed that had none (against git merge-tree's own merge), or { error }.
 */
export const resolutionOf = (git, { sha, parents, tree }) => {
  const merged = mergeTreeNamingFiles(git, parents);
  if (merged.status !== 1) return { error: `${short(sha)}'s conflicts can't be read: ${failedWords(merged)}` };
  const [mergedTree, ...files] = lines(merged.stdout);
  const changed = git(["diff-tree", "-r", "-z", "--name-only", "--no-renames", mergedTree, tree]);
  if (changed.status !== 0) return { error: `${short(sha)}'s changes can't be read: ${failedWords(changed)}` };
  return { files, others: lines(changed.stdout).filter((file) => !files.includes(file)) };
};

/**
 * One commit as refreshOnly (pr-follow-plan.mjs) judges it: { commit: { sha, parents, tree?, mergedTree? } }, or
 * { error } when git can't read or merge it again (never a throw: a VM's crafted commit only holds its branch).
 */
export const judgedCommit = (git, sha, parents) => {
  if (parents.length !== 2) return { commit: { sha, parents } };
  const tree = git(["rev-parse", "--verify", `${sha}^{tree}`]);
  if (tree.status !== 0) return { error: `${short(sha)} can't be read: ${failedWords(tree)}` };
  const merged = mergedTreeOf(git, parents);
  if (merged.error !== undefined) return { error: `${short(sha)} can't be merged again (${merged.error})` };
  return { commit: { sha, parents, tree: tree.stdout.trim(), mergedTree: merged.tree } };
};
