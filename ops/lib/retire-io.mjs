// FLW-S8: what factory's wrapper nbs-retire-merged does (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R15,
// FLW-D17): the mailbox's merged branches deleted, compare-and-swap, with the bundle wrappers' guards (the mailbox
// opened as factory's own, git with no config but the mailbox's and no hook).
import { workspacePaths } from "./layout.mjs";
import { failed, mailboxGit, openMailbox, withDescriptor } from "./bundle-wrappers-io.mjs";
import { short } from "./pr-follow-plan.mjs";
import { RETIRE_MAX_ADDED, retireVerdict } from "./retire-plan.mjs";

const HEADS = "refs/heads/";

/** FLW-R15: one project's merged branches retired from its mailbox. Returns {ok, retired: [{branch, tip}], kept: [{branch, reason}], error?}. */
export const retireMerged = (config, project) => {
  const paths = workspacePaths(config, project);
  try {
    return withDescriptor(() => openMailbox(paths.mailbox), (mailbox) => retireIn(mailboxGit(mailbox)));
  } catch (error) {
    return { ok: false, error: error.message, retired: [], kept: [] };
  }
};

const retireIn = (git) => {
  const main = git(["rev-parse", "--verify", "--quiet", `${HEADS}main^{commit}`]);
  if (main.status !== 0) return { ok: true, retired: [], kept: [] };
  const mainTip = main.stdout.trim();
  const listed = git(["for-each-ref", "--format=%(objectname) %(refname)", HEADS]);
  if (listed.status !== 0) return { ok: false, error: `the mailbox's branches can't be read: ${failed(listed)}`, retired: [], kept: [] };
  const branches = listed.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(" "))
    .map(([tip, ref]) => ({ branch: ref.slice(HEADS.length), tip }))
    .filter(({ branch }) => branch !== "main");
  const retired = [];
  const kept = [];
  for (const { branch, tip } of branches) {
    const reason = keepReason(git, tip, mainTip);
    if (reason !== null) {
      kept.push({ branch, reason });
      continue;
    }
    // Compare-and-swap: a branch pushed since it was read is kept.
    const deleted = git(["update-ref", "-m", "nbs retire-merged (FLW-R15)", "-d", `${HEADS}${branch}`, tip]);
    if (deleted.status === 0) retired.push({ branch, tip });
    else kept.push({ branch, reason: `it moved while it was judged: ${failed(deleted)}` });
  }
  return { ok: true, retired, kept };
};

/** FLW-D17: null when the branch may go; else why it stays. Its commits beyond main judged one at a time. */
const keepReason = (git, tip, mainTip) => {
  const ancestor = git(["merge-base", "--is-ancestor", tip, mainTip]);
  if (ancestor.status === 0) return retireVerdict({ inMain: true, count: 0, commits: [] });
  if (ancestor.status !== 1) return `it can't be compared with main: ${failed(ancestor)}`;
  const added = git(["rev-list", "--parents", tip, "--not", mainTip]);
  if (added.status !== 0) return `its commits can't be read: ${failed(added)}`;
  const lines = added.stdout.split("\n").filter(Boolean);
  if (lines.length > RETIRE_MAX_ADDED) return retireVerdict({ inMain: false, count: lines.length, commits: [] });
  for (const [sha, ...parents] of lines.map((line) => line.split(" "))) {
    const commit = judged(git, sha, parents);
    if (commit.error) return commit.error;
    const reason = retireVerdict({ inMain: false, count: 1, commits: [commit] });
    if (reason !== null) return reason;
  }
  return null;
};

/** One commit as FLW-D15 judges it: its tree and the clean merge of its two parents (null on a conflict). */
const judged = (git, sha, parents) => {
  if (parents.length !== 2) return { sha, parents };
  const tree = git(["rev-parse", "--verify", `${sha}^{tree}`]);
  if (tree.status !== 0) return { error: `${short(sha)} can't be read: ${failed(tree)}` };
  const merged = git(["-c", "merge.renames=true", "-c", "merge.directoryRenames=conflict", "merge-tree", "--write-tree", "--no-messages", ...parents]);
  if (merged.status !== 0 && merged.status !== 1) return { error: `${short(sha)} can't be merged again: ${failed(merged)}` };
  return { sha, parents, tree: tree.stdout.trim(), mergedTree: merged.status === 0 ? merged.stdout.split("\n")[0].trim() : null };
};
