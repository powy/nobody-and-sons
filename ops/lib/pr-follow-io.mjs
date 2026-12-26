// FLW-S7: open PRs follow their branch, for the director's refreshes and checked resolutions only (spec
// docs/specs/FLW-follow-main-and-corrections.md, FLW-R14, FLW-D13, FLW-D15), run as the user by the nbs-sync-main timer
// after main's sync. A branch on GitHub stands for its PR; its mailbox tip is pushed there only when every commit it
// adds is a clean two-parent merge of what is already known, or (FLW-D15, amended 2026-12-26) a conflict the director
// resolved whose full check passed at that tip. The checkout is never touched: the push goes from the staging repo.
import { spawnSync } from "node:child_process";
import { checkoutPath, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { checkoutGit, freshStaging, stagingGit, userEnv } from "./pr-io.mjs";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { MAX_JUDGED, directorForm, followCandidates, followDryRunLines, followLines, identityOf, newlyHeld, recordProblem, refreshOnly, resolutionHeld, resolutionProblem, resolvedElsewhere, short } from "./pr-follow-plan.mjs";
import { judgedCommit, resolutionOf } from "./merge-check-io.mjs";
import { readChecksRecord } from "./checks-record-io.ts";
import { resolutionSentLine, sentEntry, shownFile } from "./resolutions-sent.ts";
import { noteSent } from "./resolutions-sent-io.ts";
import { isOid, isProjectRemote, printable } from "./pr-plan.mjs";
import { remoteEnvFor } from "./pr-sync-io.mjs";
import { SYNC_LOCK, mailboxBranchSha } from "./pr-sync-plan.mjs";
import { readPlainFile } from "./host.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";

const HEADS = "refs/heads/";
const failedWords = (result) => (result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().split("\n").slice(-3).join(" / "));
const stop = (error) => ({ ok: false, error: printable(error), pushed: [], held: [] });

// A ref file is one line; packed-refs as pr-sync-io reads it.
const REF_MAX = 1024;
const PACKED_REFS_MAX = 16 * 1024 * 1024;
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/**
 * FLW-R14 (review): a mailbox branch's commit read from its files as the user (group factory), only to know whether
 * a bundle is needed: null when the mailbox hasn't the branch, undefined when it can't tell (a name it won't put in a
 * path, a file it can't read). The commits themselves are read only from the staging repo.
 */
const mailboxTip = (paths, branch) => {
  if (!PLAIN_NAME.test(branch) || branch.split("/").some((part) => part === "" || part === "." || part === "..")) return undefined;
  // The loose file first, then packed-refs, the order git reads them in (a pack-refs between the two stays seen).
  const loose = readPlainFile(`${paths.mailbox}/refs/heads/${branch}`, REF_MAX);
  if (loose === undefined) return undefined;
  const packed = loose === null ? readPlainFile(`${paths.mailbox}/packed-refs`, PACKED_REFS_MAX) : null;
  if (packed === undefined) return undefined;
  return mailboxBranchSha(branch, loose, packed);
};

/** FLW-R14 (by: user): the held tips said at the last run, in the user's workspace; none when the file is missing or bad. */
const heldFile = (paths) => `${paths.workspace}/follow-held.json`;
const readHeld = (paths) => {
  try {
    const parsed = JSON.parse(readFileSync(heldFile(paths), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};
const writeHeld = (paths, remember) => {
  const file = heldFile(paths);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(remember, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
};

/** GitHub's branches (git ls-remote <url> 'refs/heads/*', from the checkout), name → commit, or an error. */
const gitHubBranches = (checkout, url, env) => {
  const listed = spawnSync("git", ["ls-remote", url, `${HEADS}*`], { cwd: checkout, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
  if (listed.status !== 0) return { error: `git ls-remote origin failed: ${failedWords(listed)}`, unreached: true };
  const entries = listed.stdout
    .split("\n")
    .map((line) => line.split("\t"))
    .filter(([sha, name]) => isOid(sha) && name?.startsWith(HEADS))
    .map(([sha, name]) => [name.slice(HEADS.length), sha]);
  return { branches: new Map(entries) };
};

/**
 * The URL a push to the checkout's origin goes to (its pushurl when set), checked against the host file when it names
 * the repo.
 */
const originUrl = (config, project, checkout) => {
  const url = spawnSync("git", ["remote", "get-url", "--push", "origin"], { cwd: checkout, encoding: "utf8", env: userEnv(), stdio: ["ignore", "pipe", "pipe"] });
  if (url.status !== 0) return { error: `${checkout} has no origin: ${failedWords(url)}` };
  const declared = config.projects.find((candidate) => candidate.name === project) ?? {};
  if (declared.owner && declared.repo && !isProjectRemote(url.stdout, declared.owner, declared.repo)) return { error: `${checkout}'s origin isn't github.com/${declared.owner}/${declared.repo}: nothing pushed` };
  return { url: url.stdout.trim() };
};

/**
 * FLW-R14: one project's branches on GitHub brought up to their mailbox tip, for the director's merges only (and its
 * checked resolutions, FLW-D15, with config.follow.sendResolutions). Options: dryRun, bundle() (factory's
 * branches.bundle), factoryUid, say, unattended. Returns {ok, pushed: [{branch, tip, files}] (files: the conflicts a
 * resolution settled, none for a refresh), held: [{branch, tip, reason}], error?, unreached? (GitHub didn't answer)}; a
 * push that fails is held with its reason and fails the run; a resolution sent that can't be noted (FLW-D24) fails it too.
 */
export const followOpenPrs = (config, project, { dryRun, bundle, factoryUid, say, unattended = false }) => {
  if (!usesWorkspaces(config)) return stop("open PRs follow only in the split layout: the bundles live in exchange/<project>/ (ADR-0015)");
  // FLW-D15: the config's parser applies the default (true); a config made without it sends none, on purpose.
  const sendResolutions = config.follow?.sendResolutions === true;
  if (dryRun) {
    for (const line of followDryRunLines(project, { sendResolutions })) say(line);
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
    const result = followLocked(config, project, { paths, checkout: checkoutPath(config, project), bundle, factoryUid, unattended, sendResolutions });
    // A held branch is said once per mailbox tip (user's choice): again only when its tip moves. Without a judgement
    // (an error, nothing to follow) what was said is kept.
    const { say: toSay, remember } = result.judged ? newlyHeld(readHeld(paths), result.held) : { say: [], remember: undefined };
    for (const entry of result.pushed.filter(({ files }) => files.length)) say(printable(resolutionSentLine(project, entry)));
    for (const line of followLines(project, { pushed: result.pushed.filter(({ files }) => !files.length), held: toSay }, { verbose: true })) say(printable(line));
    if (remember !== undefined) writeHeld(paths, remember);
    const { judged, ...returned } = result;
    return returned;
  } finally {
    releaseLock(lockPath);
  }
};

const followLocked = (config, project, { paths, checkout, bundle, factoryUid, unattended, sendResolutions }) => {
  const env = remoteEnvFor(checkout, unattended);
  // Review: GitHub's branches are read from the URL pushed to, the one checked, never another repo's.
  const origin = originUrl(config, project, checkout);
  if (origin.error) return stop(origin.error);
  const listed = gitHubBranches(checkout, origin.url, env);
  if (listed.error) return { ...stop(listed.error), unreached: listed.unreached };
  const staging = paths.staging;
  const has = (sha) => stagingGit(staging, ["cat-file", "-e", `${sha}^{commit}`]).status === 0;
  // Merged: in GitHub's main when the staging repo has it (it may have no bundle this run), else in the staging repo's.
  const gitHubMain = listed.branches.get("main");
  const mainRef = gitHubMain !== undefined && has(gitHubMain) ? gitHubMain : `${HEADS}main`;
  // The staging repo's main may be older than GitHub's (FLW-D23): the user's checkout, which fetched it, tells too.
  const inGitHubMain = (sha) => gitHubMain !== undefined && checkoutGit(config, project, ["merge-base", "--is-ancestor", sha, gitHubMain]).status === 0;
  const inMain = (sha) => (has(sha) && stagingGit(staging, ["merge-base", "--is-ancestor", sha, mainRef]).status === 0) || inGitHubMain(sha);
  // With every branch on GitHub in main (or none but main), nothing to follow: no bundle.
  const others = [...listed.branches].filter(([name]) => name !== "main");
  if (others.every(([, sha]) => inMain(sha))) return { ok: true, pushed: [], held: [] };
  // Review: no bundle when the staging repo already has every mailbox tip of a branch on GitHub (a held branch, judged
  // before, costs factory nothing every 15 minutes); a tip it hasn't, or one that can't be read, asks for one.
  const fromFiles = others.map(([name]) => [name, mailboxTip(paths, name)]);
  let mailbox;
  if (fromFiles.every(([, tip]) => tip === null || (tip !== undefined && has(tip)))) {
    mailbox = new Map(fromFiles.filter(([, tip]) => tip !== null));
  } else {
    let refs;
    try {
      refs = freshStaging(paths, { bundle, factoryUid });
    } catch (error) {
      return stop(error.message);
    }
    mailbox = new Map([...refs].filter(([name]) => name.startsWith(HEADS)).map(([name, sha]) => [name.slice(HEADS.length), sha]));
  }
  const merged = new Set(others.filter(([, sha]) => inMain(sha)).map(([name]) => name));
  const candidates = followCandidates({ github: listed.branches, mailbox, merged });
  // The bases a refresh may merge, and what GitHub has that may be merged (review: only main and the director's own
  // branches, never another branch of GitHub's, a dependabot one say): updated after each push, so a stack follows.
  const bases = new Set(["main", ...[...listed.branches.keys()].filter((name) => mailbox.has(name))]);
  const known = new Map([...listed.branches].filter(([name, sha]) => bases.has(name) && has(sha)));
  // FLW-D23: when GitHub's main couldn't be brought, the staging repo lacks it, but the mailbox's main may still be one
  // GitHub has: known only when the user's checkout, which has fetched GitHub's, shows it is an ancestor.
  if (!known.has("main")) {
    const stagingMain = stagingGit(staging, ["rev-parse", "--verify", "--quiet", `${HEADS}main`]);
    const older = stagingMain.status === 0 ? stagingMain.stdout.trim() : "";
    if (isOid(older) && inGitHubMain(older)) known.set("main", older);
  }
  const judge = (branch) => judgeBranch(staging, { branch, tip: mailbox.get(branch), onGitHub: listed.branches.get(branch), has, bases, known, sendResolutions, checksDir: `${paths.state}/checks` });
  const pushed = [];
  const notNoted = [];
  const held = new Map();
  const failed = new Set();
  let progress = true;
  while (progress) {
    progress = false;
    // A branch pushed, or whose push failed, isn't tried again in this run (review).
    for (const branch of candidates.filter((name) => !failed.has(name) && !pushed.some((entry) => entry.branch === name))) {
      const verdict = judge(branch);
      if (verdict.reason !== undefined) {
        held.set(branch, verdict.reason);
        continue;
      }
      const push = stagingGit(staging, ["push", "--quiet", "--no-recurse-submodules", origin.url, `${verdict.tip}:${HEADS}${branch}`], { env });
      if (push.status !== 0) {
        held.set(branch, `the push to GitHub failed (only a fast-forward is pushed): ${failedWords(push)}`);
        failed.add(branch);
        continue;
      }
      held.delete(branch);
      known.set(branch, verdict.tip);
      const entry = { branch, tip: verdict.tip, files: verdict.files };
      pushed.push(entry);
      if (entry.files.length) {
        // FLW-D24: noted at once, so a run cut short later still leaves it for the review report.
        try {
          const lost = noteSent(paths, sentEntry({ ...entry, at: new Date().toISOString() }));
          if (lost !== null) notNoted.push(lost);
        } catch (error) {
          notNoted.push(`${branch}'s resolution was sent but can't be noted for the review report: ${error.message}`);
        }
      }
      progress = true;
    }
  }
  const heldList = [...held].map(([branch, reason]) => ({ branch, tip: mailbox.get(branch), reason: printable(reason) }));
  const errors = [...(failed.size ? [`the push of ${[...failed].join(", ")} to GitHub failed`] : []), ...notNoted];
  if (errors.length) return { ok: false, error: printable(errors.join("; ")), pushed, held: heldList, judged: true };
  return { ok: true, pushed, held: heldList, judged: true };
};

/**
 * FLW-D15, D16: whether a branch's mailbox tip may go to GitHub: { tip, files } (the files of the conflicts it resolved,
 * none for a refresh), or { reason } it is held. GitHub's tip must be in it; then each commit it adds beyond what GitHub
 * has (`known`), one at a time, stopping at the first that fails: two parents, the director's exact form (D16), its tree
 * the clean merge of its parents (D15) or, with sendResolutions, a conflict it resolved, the branch's checks record then
 * a full pass at the tip. Nothing here throws: a commit git can't read holds the branch (review: a crafted one stopped
 * the whole run).
 */
const judgeBranch = (staging, { branch, tip, onGitHub, has, bases, known, sendResolutions, checksDir }) => {
  if (!has(onGitHub) || stagingGit(staging, ["merge-base", "--is-ancestor", onGitHub, tip]).status !== 0) {
    return { reason: `GitHub's ${short(onGitHub)} isn't in the mailbox's ${branch} (a commit made outside the VM?)` };
  }
  const sent = stagingGit(staging, ["cat-file", "commit", onGitHub]);
  const committer = sent.status === 0 ? sent.stdout.split("\n").find((line) => line.startsWith("committer ")) : undefined;
  if (committer === undefined) return { reason: `GitHub's ${short(onGitHub)} can't be read` };
  const identity = identityOf(committer.slice("committer ".length));
  const added = stagingGit(staging, ["rev-list", "--parents", tip, "--not", ...new Set(known.values())]);
  if (added.status !== 0) return { reason: `its commits can't be read: ${failedWords(added)}` };
  const lines = added.stdout.split("\n").filter(Boolean);
  // Review: each commit costs a few git runs under the sync's lock; a refresh adds a handful.
  if (lines.length > MAX_JUDGED) return { reason: `it adds ${lines.length} commits, more than the ${MAX_JUDGED} the timer judges` };
  const inBase = (sha, base) => known.has(base) && stagingGit(staging, ["merge-base", "--is-ancestor", sha, known.get(base)]).status === 0;
  // FLW-D24: whether the branch and a base share a commit main hasn't, among what GitHub already has: true of the base it
  // is built on, never of an unrelated branch (but of a sibling too: a known limit).
  const sharesUnmerged = (base) => {
    const shared = known.has(base) && known.has("main") ? stagingGit(staging, ["merge-base", "--all", onGitHub, known.get(base)]) : null;
    return shared?.status === 0 && shared.stdout.split("\n").filter(Boolean).some((sha) => !inBase(sha, "main"));
  };
  const resolutions = [];
  for (const [sha, ...parents] of lines.map((line) => line.split(" "))) {
    const { reason, resolution } = judgeAdded(staging, { sha, parents, branch, onGitHub, bases, identity, inBase, sharesUnmerged, sendResolutions });
    if (reason !== undefined) return { reason };
    if (resolution !== undefined) resolutions.push(resolution);
  }
  if (!resolutions.length) return { tip, files: [] };
  const unchecked = recordProblem(tip, readChecksRecord(checksDir, branch));
  if (unchecked !== null) return { reason: resolutionHeld(resolutions[0].content, unchecked) };
  return { tip, files: [...new Set(resolutions.flatMap(({ files }) => files))] };
};

/**
 * One added commit judged: {} for a refresh, { resolution: { content, files } } for a resolved conflict that may go
 * (FLW-D15), or { reason } it holds the branch: its parents first, then its content (the reason most useful to read: a
 * resolved conflict, a change of its own), then its form (FLW-D16).
 */
const judgeAdded = (staging, { sha, parents, branch, onGitHub, bases, identity, inBase, sharesUnmerged, sendResolutions }) => {
  const judged = judgedCommit(checkingGit(staging), sha, parents);
  if (judged.error !== undefined) return { reason: judged.error };
  const content = refreshOnly([judged.commit]);
  // Only a conflict: a clean merge with a change of its own has nothing to resolve.
  const mayResolve = sendResolutions && judged.commit.mergedTree === null;
  if (content !== null && !mayResolve) return { reason: content };
  const raw = stagingGit(staging, ["cat-file", "commit", sha]);
  if (raw.status !== 0) return { reason: `${short(sha)} can't be read: ${failedWords(raw)}` };
  const form = directorForm({ sha, raw: raw.stdout, branch, bases, identity });
  if (content === null) return form === null ? {} : { reason: form };
  // In a stack: the resolution of a branch below, judged there; this one goes once that one is on GitHub.
  const elsewhere = resolvedElsewhere({ raw: raw.stdout, branch, bases });
  if (elsewhere !== null) return { reason: `${content} in ${elsewhere}: waits for that resolution to be on GitHub` };
  if (form !== null) return { reason: resolutionHeld(content, form) };
  const resolution = resolutionOf(checkingGit(staging), judged.commit);
  if (resolution.error !== undefined) return { reason: resolutionHeld(content, resolution.error) };
  const problem = resolutionProblem({ raw: raw.stdout, parents, onGitHub, files: resolution.files, others: resolution.others.map(shownFile), inBase, sharesUnmerged });
  return problem === null ? { resolution: { content, files: resolution.files } } : { reason: resolutionHeld(content, problem) };
};

/** FLW-D15 (review): git in the staging repo without the user's or the system's config, for the content check. */
const checkingGit = (staging) => (args) => stagingGit(staging, args, { env: { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
