// Branches merged on GitHub (spec docs/specs/PRM-pr-and-meetings.md, PRM-S3, PRM-R3's listing, R4, PRM-D14), run as the
// user after nbs pr --sync: the facts of each mailbox branch gathered once (a fresh bundle into the staging repo, one
// gh pr list, one ls-remote), judged by branchStatus, said as a listing. Reads only: nothing is pushed or changed on GitHub.
import { spawnSync } from "node:child_process";
import { checkoutPath, FACTORY, usesWorkspaces, workspacePaths, WRAPPERS_DIR } from "./layout.mjs";
import { shellLine } from "./nbs-steps.mjs";
import { freshStaging, ghList, stagingGit, userEnv } from "./pr-io.mjs";
import { branchStatus, formatListing } from "./pr-merged-plan.mjs";
import { isOid, isProjectRemote, printable } from "./pr-plan.mjs";

const GH_LIMIT = 1000;

const HEADS = "refs/heads/";
const failed = (result) => (result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().split("\n").slice(-3).join(" / "));
const stop = (error) => ({ ok: false, error: printable(error) });

/** The branch names GitHub has (git ls-remote origin 'refs/heads/*'), or an error. */
const gitHubBranches = (checkout) => {
  const listed = spawnSync("git", ["ls-remote", "origin", `${HEADS}*`], { cwd: checkout, encoding: "utf8", env: userEnv(), stdio: ["ignore", "pipe", "pipe"] });
  if (listed.status !== 0) return { error: `git ls-remote origin failed: ${failed(listed)}` };
  const names = listed.stdout
    .split("\n")
    .map((line) => line.split("\t")[1])
    .filter((name) => name?.startsWith(HEADS))
    .map((name) => name.slice(HEADS.length));
  return { names: new Set(names) };
};

/**
 * PRM-R4: one branch's facts, from the staging repo (the mailbox as the bundle showed it). Only what branchStatus can
 * use is read: the commits since main only for a merged branch whose tip isn't in main (review: cost per branch).
 */
const branchFacts = (staging, name, prs, onGitHub) => {
  const ancestor = (commit, of) => stagingGit(staging, ["merge-base", "--is-ancestor", commit, of]).status === 0;
  const tipInMain = ancestor(`${HEADS}${name}`, `${HEADS}main`);
  const merged = prs.filter((pr) => pr.state === "MERGED").sort((a, b) => b.number - a.number)[0];
  const known = isOid(merged?.headRefOid) && stagingGit(staging, ["cat-file", "-e", `${merged.headRefOid}^{commit}`]).status === 0;
  const mergedHeadInMain = Boolean(known && ancestor(merged.headRefOid, `${HEADS}main`));
  const needsLog = merged && !tipInMain && mergedHeadInMain;
  const logged = !needsLog ? { status: 0, stdout: "" } : stagingGit(staging, ["log", "--no-show-signature", "--reverse", "--format=%P%x09%s", `${HEADS}${name}`, "--not", `${HEADS}main`]);
  if (logged.status !== 0) throw new Error(`${name}'s commits can't be read: ${failed(logged)}`);
  const commitsSince = logged.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [parents, ...subject] = line.split("\t");
      return { subject: subject.join("\t"), merge: parents.split(" ").filter(Boolean).length > 1 };
    });
  return { name, tipInMain, onGitHub, prs, mergedHeadInMain, commitsSince };
};

const LIST_JSON = "number,title,url,state,headRefName,headRefOid,headRepositoryOwner";

/** PRM-R9: the listing's steps, said by its dry run (nothing asked of factory or GitHub). */
const listingDryRunLines = (project) => [
  `${shellLine(["sudo", "-u", FACTORY, `${WRAPPERS_DIR}/nbs-bundle-branches`, project])} (a fresh branches.bundle into the staging repo)`,
  `GH_REPO=<owner/repo> ${shellLine(["gh", "pr", "list", "--state", "all", "--limit", "1000", "--json", LIST_JSON])}`,
  `${shellLine(["git", "ls-remote", "origin", `${HEADS}*`])}`,
  "then each mailbox branch: merged, merged with commits since, or deleted on GitHub without being merged (PRM-R4)",
];

/**
 * PRM-R3, R4: the mailbox's branches merged or deleted on GitHub. Options: dryRun; bundle() (factory's
 * branches.bundle), factoryUid, gh (the gh command), say (one line). Returns {ok, entries, error?}.
 */
export const listBranches = (config, project, { dryRun, bundle, factoryUid, gh, say }) => {
  if (!usesWorkspaces(config)) return stop("the listing needs the split layout: the bundles live in exchange/<project>/ (ADR-0015, PRM-D12)");
  if (dryRun) {
    for (const line of listingDryRunLines(project)) say(line);
    return { ok: true, entries: [] };
  }
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  let refs;
  try {
    refs = freshStaging(paths, { bundle, factoryUid });
  } catch (error) {
    return stop(error.message);
  }
  if (!refs.has(`${HEADS}main`)) return stop("the mailbox has no main yet: run nbs pr --sync first");
  const listed = ghList(config, project, gh, ["--state", "all", "--limit", "1000", "--json", LIST_JSON]);
  if (listed.error) return stop(listed.error);
  if (listed.count >= GH_LIMIT) say(`only the newest ${GH_LIMIT} PRs were read: older branches may be missing from this listing`);
  // Review: branches deleted on GitHub are looked for only when origin is the repo gh reads (GH_REPO).
  const declared = config.projects.find((candidate) => candidate.name === project) ?? {};
  const origin = spawnSync("git", ["remote", "get-url", "origin"], { cwd: checkout, encoding: "utf8", env: userEnv() });
  const sameRepo = !declared.owner || !declared.repo || (origin.status === 0 && isProjectRemote(origin.stdout, declared.owner, declared.repo));
  let onGitHub = { names: null };
  if (sameRepo) {
    onGitHub = gitHubBranches(checkout);
    if (onGitHub.error) return stop(onGitHub.error);
  } else {
    say(`${checkout}'s origin isn't github.com/${declared.owner}/${declared.repo}: branches deleted there aren't looked for`);
  }
  const names = [...refs.keys()].filter((ref) => ref.startsWith(HEADS) && ref !== `${HEADS}main`).map((ref) => ref.slice(HEADS.length)).sort();
  // A branch without a PR is never listed: nothing read for it. One unreadable branch doesn't stop the others (review).
  const entries = names.flatMap((name) => {
    const prs = listed.prs.filter((pr) => pr.headRefName === name);
    if (!prs.length) return [];
    try {
      const status = branchStatus(branchFacts(paths.staging, name, prs, onGitHub.names ? onGitHub.names.has(name) : true));
      return status ? [status] : [];
    } catch (error) {
      say(printable(`${name}: can't be read (${error.message})`));
      return [];
    }
  });
  for (const line of formatListing(project, entries)) say(printable(line));
  return { ok: true, entries };
};
