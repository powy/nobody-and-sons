// FLW-S7: open PRs follow their branch, for the director's refreshes only (spec
// docs/specs/FLW-follow-main-and-corrections.md, FLW-R14, FLW-D13, FLW-D15), run as the user by the nbs-sync-main timer
// after main's sync. A branch on GitHub stands for its PR; its mailbox tip is pushed there only when every commit it
// adds is a clean two-parent merge of what is already known. The checkout is never touched: the push goes from the
// staging repo.
import { spawnSync } from "node:child_process";
import { checkoutPath, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { freshStaging, stagingGit } from "./pr-io.mjs";
import { followCandidates, followDryRunLines, followLines, refreshOnly } from "./pr-follow-plan.mjs";
import { isOid, isProjectRemote, printable } from "./pr-plan.mjs";
import { remoteEnvFor } from "./pr-sync-io.mjs";
import { SYNC_LOCK } from "./pr-sync-plan.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";

const HEADS = "refs/heads/";
const failed = (result) => (result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().split("\n").slice(-3).join(" / "));
const stop = (error) => ({ ok: false, error: printable(error), pushed: [], held: [] });
const short = (sha) => sha.slice(0, 12);

/** GitHub's branches (git ls-remote origin 'refs/heads/*'), name → commit, or an error. */
const gitHubBranches = (checkout, env) => {
  const listed = spawnSync("git", ["ls-remote", "origin", `${HEADS}*`], { cwd: checkout, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
  if (listed.status !== 0) return { error: `git ls-remote origin failed: ${failed(listed)}` };
  const entries = listed.stdout
    .split("\n")
    .map((line) => line.split("\t"))
    .filter(([sha, name]) => isOid(sha) && name?.startsWith(HEADS))
    .map(([sha, name]) => [name.slice(HEADS.length), sha]);
  return { branches: new Map(entries) };
};

/** The project's GitHub URL from the checkout's origin, checked against the host file when it names the repo. */
const originUrl = (config, project, checkout) => {
  const url = spawnSync("git", ["remote", "get-url", "origin"], { cwd: checkout, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (url.status !== 0) return { error: `${checkout} has no origin: ${failed(url)}` };
  const declared = config.projects.find((candidate) => candidate.name === project) ?? {};
  if (declared.owner && declared.repo && !isProjectRemote(url.stdout, declared.owner, declared.repo)) return { error: `${checkout}'s origin isn't github.com/${declared.owner}/${declared.repo}: nothing pushed` };
  return { url: url.stdout.trim() };
};

/**
 * FLW-R14: one project's branches on GitHub brought up to their mailbox tip, for the director's merges only. Options:
 * dryRun, bundle() (factory's branches.bundle), factoryUid, say, unattended. Returns {ok, pushed: [{branch, tip}],
 * held: [{branch, reason}], error?}; a push that fails is held with its reason and fails the run.
 */
export const followOpenPrs = (config, project, { dryRun, bundle, factoryUid, say, unattended = false }) => {
  if (!usesWorkspaces(config)) return stop("open PRs follow only in the split layout: the bundles live in exchange/<project>/ (ADR-0015)");
  if (dryRun) {
    for (const line of followDryRunLines(project)) say(line);
    return { ok: true, pushed: [], held: [] };
  }
  const paths = workspacePaths(config, project);
  // One sync of a project at a time (FLW-R1): the timer's, or nbs pr's, which shares the staging repo.
  const lockPath = `${paths.userDrop}/${SYNC_LOCK}`;
  let lock;
  try {
    lock = takeLock(lockPath, `nbs: ${project}'s open PRs follow`, new Date());
  } catch (error) {
    return stop(`the sync's lock ${lockPath} can't be taken: ${error.message}`);
  }
  if (!lock.ok) return { ok: true, pushed: [], held: [], busy: true };
  try {
    const result = followLocked(config, project, { paths, checkout: checkoutPath(config, project), bundle, factoryUid, unattended });
    for (const line of followLines(project, result, { verbose: false })) say(line);
    return result;
  } finally {
    releaseLock(lockPath);
  }
};

const followLocked = (config, project, { paths, checkout, bundle, factoryUid, unattended }) => {
  const env = remoteEnvFor(checkout, unattended);
  const listed = gitHubBranches(checkout, env);
  if (listed.error) return stop(listed.error);
  const staging = paths.staging;
  const has = (sha) => stagingGit(staging, ["cat-file", "-e", `${sha}^{commit}`]).status === 0;
  const inMain = (sha) => has(sha) && stagingGit(staging, ["merge-base", "--is-ancestor", sha, `${HEADS}main`]).status === 0;
  // With every branch on GitHub in main as the last bundle showed it (or none but main), nothing to follow: no bundle.
  const others = [...listed.branches].filter(([name]) => name !== "main");
  if (others.every(([, sha]) => inMain(sha))) return { ok: true, pushed: [], held: [] };
  const origin = originUrl(config, project, checkout);
  if (origin.error) return stop(origin.error);
  let refs;
  try {
    refs = freshStaging(paths, { bundle, factoryUid });
  } catch (error) {
    return stop(error.message);
  }
  const mailbox = new Map([...refs].filter(([name]) => name.startsWith(HEADS)).map(([name, sha]) => [name.slice(HEADS.length), sha]));
  const merged = new Set(others.filter(([, sha]) => inMain(sha)).map(([name]) => name));
  const candidates = followCandidates({ github: listed.branches, mailbox, merged });
  // What GitHub has, as the staging repo knows it: updated after each push, so a stack follows in one run.
  const known = new Map([...listed.branches].filter(([, sha]) => has(sha)));
  const judge = (branch) => {
    const tip = mailbox.get(branch);
    const onGitHub = listed.branches.get(branch);
    if (!has(onGitHub) || stagingGit(staging, ["merge-base", "--is-ancestor", onGitHub, tip]).status !== 0) {
      return { reason: `GitHub's ${short(onGitHub)} isn't in the mailbox's ${branch} (a commit made outside the VM?)` };
    }
    const added = stagingGit(staging, ["rev-list", "--parents", tip, "--not", ...new Set(known.values())]);
    if (added.status !== 0) return { reason: `its commits can't be read: ${failed(added)}` };
    const commits = added.stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" "))
      .map(([sha, ...parents]) => ({ sha, parents, tree: stagingGit(staging, ["rev-parse", `${sha}^{tree}`]).stdout.trim(), mergedTree: mergedTreeOf(staging, parents) }));
    const reason = refreshOnly(commits);
    return reason === null ? { tip } : { reason };
  };
  const pushed = [];
  const held = new Map();
  const failures = [];
  let progress = true;
  while (progress) {
    progress = false;
    for (const branch of candidates.filter((name) => !pushed.some((entry) => entry.branch === name))) {
      const verdict = judge(branch);
      if (verdict.reason !== undefined) {
        held.set(branch, verdict.reason);
        continue;
      }
      const push = stagingGit(staging, ["push", "--quiet", origin.url, `${verdict.tip}:${HEADS}${branch}`], { env });
      if (push.status !== 0) {
        held.set(branch, `the push to GitHub failed (only a fast-forward is pushed): ${failed(push)}`);
        failures.push(branch);
        continue;
      }
      held.delete(branch);
      known.set(branch, verdict.tip);
      pushed.push({ branch, tip: verdict.tip });
      progress = true;
    }
  }
  const heldList = [...held].map(([branch, reason]) => ({ branch, reason: printable(reason) }));
  if (failures.length) return { ok: false, error: printable(`the push of ${failures.join(", ")} to GitHub failed`), pushed, held: heldList };
  return { ok: true, pushed, held: heldList };
};

/** FLW-D15: git merge-tree's tree for a two-parent merge: its tree when clean, null on a conflict; undefined otherwise. */
const mergedTreeOf = (staging, parents) => {
  if (parents.length !== 2) return undefined;
  const merged = stagingGit(staging, ["merge-tree", "--write-tree", "--no-messages", ...parents]);
  if (merged.status === 0) return merged.stdout.split("\n")[0].trim();
  if (merged.status === 1) return null;
  throw new Error(`git merge-tree ${parents.join(" ")} failed: ${failed(merged)}`);
};
