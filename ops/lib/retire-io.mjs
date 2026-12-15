// FLW-S8: what factory's wrapper nbs-retire-merged does (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R15,
// FLW-D17): the mailbox's merged branches deleted, compare-and-swap, with the bundle wrappers' guards (the mailbox
// opened as factory's own, git with no config but the mailbox's and no hook).
import { workspacePaths } from "./layout.mjs";
import { failed, mailboxGit, openMailbox, withDescriptor } from "./bundle-wrappers-io.mjs";
import { judgedCommit } from "./merge-check-io.mjs";
import { MAX_JUDGED } from "./pr-follow-plan.mjs";
import { retireVerdict } from "./retire-plan.mjs";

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
  const failures = [];
  for (const { branch, tip } of branches) {
    const verdict = keepReason(git, tip, mainTip);
    if (verdict !== null) {
      kept.push({ branch, reason: verdict.reason });
      if (verdict.failure) failures.push(`${branch}: ${verdict.reason}`);
      continue;
    }
    // Compare-and-swap: a branch pushed since it was read is kept, as a judgment (the next run sees it again).
    const deleted = git(["update-ref", "-m", "nbs retire-merged (FLW-R15)", "-d", `${HEADS}${branch}`, tip]);
    if (deleted.status === 0) retired.push({ branch, tip });
    else kept.push({ branch, reason: `it moved while it was judged: ${failed(deleted)}` });
  }
  // Review: the mailbox git can't read is a failure, said and failing the run; a commit a VM made that git can't
  // merge again only keeps its branch (as FLW-S7 holds it).
  if (failures.length) return { ok: false, error: `the mailbox can't be read for ${failures.join("; ")}`, retired, kept };
  return { ok: true, retired, kept };
};

/**
 * FLW-D17: null when the branch may go; else { reason } it stays, `failure` when git couldn't read the mailbox. Its
 * commits beyond main judged by FLW-D15's check.
 */
const keepReason = (git, tip, mainTip) => {
  const kept = (reason) => (reason === null ? null : { reason });
  const failure = (reason) => ({ reason, failure: true });
  const ancestor = git(["merge-base", "--is-ancestor", tip, mainTip]);
  if (ancestor.status === 0) return kept(retireVerdict({ inMain: true, count: 0, commits: [] }));
  if (ancestor.status !== 1) return failure(`it can't be compared with main: ${failed(ancestor)}`);
  // Review: the cheap answer first. A branch with work of its own (most unmerged ones) is kept without a merge-tree.
  const work = git(["rev-list", "--parents", "--max-count=1", "--no-merges", tip, "--not", mainTip]);
  if (work.status !== 0) return failure(`its commits can't be read: ${failed(work)}`);
  const [workSha, ...workParents] = work.stdout.trim().split(" ");
  if (workSha) return kept(retireVerdict({ inMain: false, count: 1, commits: [{ sha: workSha, parents: workParents }] }));
  const added = git(["rev-list", "--parents", `--max-count=${MAX_JUDGED + 1}`, tip, "--not", mainTip]);
  if (added.status !== 0) return failure(`its commits can't be read: ${failed(added)}`);
  const lines = added.stdout.split("\n").filter(Boolean);
  // Past the cap nothing is judged (each merge costs a merge-tree): the listing stops there, so no count is said.
  if (lines.length > MAX_JUDGED) return { reason: `more than ${MAX_JUDGED} commits beyond main, more than are judged` };
  // A commit git can't merge again (a VM's crafted one, say) only keeps its branch: never a failure every run.
  const judged = lines.map((line) => line.split(" ")).map(([sha, ...parents]) => judgedCommit(git, sha, parents));
  const unmergeable = judged.find((entry) => entry.error !== undefined);
  if (unmergeable) return { reason: unmergeable.error };
  return kept(retireVerdict({ inMain: false, count: lines.length, commits: judged.map((entry) => entry.commit) }));
};
