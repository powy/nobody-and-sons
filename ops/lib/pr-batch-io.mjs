// nbs pr <project> <branch>... (spec docs/specs/PRM-pr-and-meetings.md, PRM-R1, PRM-D15, by: user, 2026-12-08;
// PRM-D16; docs/specs/SND-send-without-typing.md, SND-R1), run as the user: everything read first (one fresh bundle),
// every problem of every branch listed, or the whole batch shown and approved once, then each branch sent as in PRM-R1,
// its PR against its base. Nothing reaches GitHub before the approval. The other forms of nbs pr share its steps: the
// sync first, the sync's lock, the checks (readBatch), and the send with its line in the log.
import { existsSync } from "node:fs";
import { failed } from "./bundle-wrappers-io.mjs";
import { checkoutPath, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";
import { approvalLines, batchOrder, sendLines } from "./pr-batch-plan.mjs";
import { branchTitle, checkoutGit, freshStaging, pullRequestsByName, pullRequestsFromOneList, sendBranch, stagingGit } from "./pr-io.mjs";
import { branchRefusal, fitBody, isOid, prBody, prDryRunLines, printable } from "./pr-plan.mjs";
import { unprovenLines } from "./pr-checks-plan.ts";
import { readMerges } from "./pr-conflicts-io.ts";
import { conflictNotes } from "./pr-conflicts-plan.ts";
import { endOf, HOLDING_TIP, lastEndedPr } from "./pr-ready-plan.ts";
import { ALL_CHECKS, nameProblems, notChecked, problem, problemLines, problemsHeadline, reasonOf, shownValue } from "./pr-problems-plan.ts";
import { stop } from "./pr-result.ts";
import { logAct } from "./pr-sent-io.ts";
import { sendResult } from "./pr-sent-plan.ts";
import { suiteNotPassedLines } from "./pr-suite-plan.ts";
import { mainsNow } from "./pr-sync-io.mjs";
import { SYNC_LOCK } from "./pr-sync-plan.mjs";
import { vmWorkLines } from "./pr-vm-work-plan.ts";
import { readBranchRecords, readVmWork } from "./state-copy-io.ts";

const HEADS = "refs/heads/";

/** The branches of the mailbox not in its main, and who is built on whom, from the staging repo. */
const readAncestry = (staging, refs) => {
  // Review: ancestry read once per branch with for-each-ref (--merged: its ancestors; --contains: its descendants).
  const branchSet = (args) => new Set(stagingGit(staging, ["for-each-ref", "--format=%(refname)", ...args, HEADS]).stdout.split("\n").filter((ref) => ref.startsWith(HEADS)).map((ref) => ref.slice(HEADS.length)));
  const hasMain = refs.has(`${HEADS}main`);
  const merged = hasMain ? branchSet(["--merged", `${HEADS}main`]) : new Set();
  // The mailbox's branches not yet in main: what a branch of the batch can be built on.
  const open = [...refs.keys()].filter((ref) => ref.startsWith(HEADS) && ref !== `${HEADS}main`).map((ref) => ref.slice(HEADS.length)).filter((name) => !merged.has(name));
  return { open, hasMain, below: (name) => branchSet(["--merged", `${HEADS}${name}`]), above: (name) => branchSet(["--contains", `${HEADS}${name}`]) };
};

/** A branch checked out in the checkout: git wouldn't take the mailbox's commits into it. */
const checkedOutProblems = (config, project, names) => {
  const checkout = checkoutPath(config, project);
  const head = checkoutGit(config, project, ["symbolic-ref", "--quiet", "HEAD"]).stdout.trim();
  return names.filter((name) => head === `${HEADS}${name}`).map((name) => problem(name, `${name} is checked out in ${checkout}: switch to another branch, then run again (nothing was pushed)`));
};

/**
 * PRM-D16: the checkout's own branch of that name must lead to the mailbox's (only a fast-forward is taken). Only for a
 * branch to send: one already in main is never taken into the checkout, whatever the checkout's copy holds.
 */
const ownCopyProblems = (config, project, refs, toSend) => {
  const checkout = checkoutPath(config, project);
  const { staging } = workspacePaths(config, project);
  return toSend.flatMap((name) => {
    const local = checkoutGit(config, project, ["rev-parse", "--verify", "--quiet", `${HEADS}${name}`]);
    if (local.status !== 0) return [];
    const sha = local.stdout.trim();
    const known = stagingGit(staging, ["cat-file", "-e", `${sha}^{commit}`]).status === 0;
    if (known && stagingGit(staging, ["merge-base", "--is-ancestor", sha, `${HEADS}${name}`]).status === 0) return [];
    // PRM-D21: only ahead (the mailbox's tip in the checkout's branch): commits made on the host, not a divergence.
    const ahead = checkoutGit(config, project, ["merge-base", "--is-ancestor", refs.get(`${HEADS}${name}`), sha]).status === 0;
    return [
      problem(
        name,
        ahead
          ? `${checkout}'s ${name} is ahead of the mailbox's (commits made on the host, which the mailbox lacks): leave ${name} out of the batch (a branch built on it goes against its open PR): nothing was pushed`
          : `${checkout}'s ${name} has diverged from the mailbox's (only a fast-forward is taken): nothing was pushed`,
      ),
    ];
  });
};

/**
 * PRM-D16: a branch sharing commits not in main with another, without either built on the other's tip (built on an older
 * tip): its PR would carry the other's old commits. Throws when a branch's commits can't be read.
 */
const sharedCommitProblems = (staging, { open, hasMain, above }, below, toSend) => {
  // One git per branch, not per pair: the sync's lock is held, and the VM decides how many branches there are.
  const commitsOf = (name) => {
    const listed = stagingGit(staging, ["rev-list", `${HEADS}${name}`, ...(hasMain ? ["--not", `${HEADS}main`] : [])]);
    if (listed.status !== 0) throw new Error(`${name}'s commits can't be read: ${failed(listed)}`);
    return new Set(listed.stdout.split("\n").filter(Boolean));
  };
  // The branches it isn't built on, and that aren't built on it: a stack costs nothing.
  const pairs = toSend.flatMap((name) => {
    const over = above(name);
    return open.filter((other) => other !== name && !below.get(name).has(other) && !over.has(other)).map((other) => [name, other]);
  });
  const commits = new Map([...new Set(pairs.flat())].map((name) => [name, commitsOf(name)]));
  return pairs
    .filter(([name, other]) => !commits.get(name).isDisjointFrom(commits.get(other)))
    .map(([name, other]) => problem(name, `${name} shares commits with ${other} that aren't in main, without being built on its tip (built on an older ${other}?): merge ${other} into ${name} in the VM, then run again (nothing was pushed)`));
};

/**
 * PRM-D21: why the open PR of a branch left out of the batch can't be a base as it is, or null: with commits its PR
 * lacks, they would show in the new PR.
 */
const sentBaseRefusal = (config, project, refs, other, pr) => {
  // Review: GitHub's copy must hold the mailbox's tip. A head that neither repo holds can't be compared (PRM-D21's limit).
  const place = headPlace(config, project, pr.headRefOid, refs.get(`${HEADS}${other}`));
  if (place === "unknown") return `gh gave no head commit for ${other}'s open PR #${pr.number}: nothing was pushed`;
  if (place === "behind") return `${other} has commits its open PR #${pr.number} lacks: add ${other} to the batch (they go to its PR first), then run again (nothing was pushed)`;
  if (place === "diverged") return `${other}'s open PR #${pr.number} and the mailbox's ${other} each hold commits the other lacks: merge PR #${pr.number} on GitHub first, then run again (nothing was pushed)`;
  return null;
};

/**
 * PRM-D21: the branches left out of the batch that one of it is built on: {sentBases: name → its open PR, problems},
 * or {error} when gh fails. One without an open PR is in neither: batchOrder refuses what is built on it.
 */
const readSentBases = (config, project, prsOf, refs, toSend, builtOn) => {
  const sentBases = new Map();
  const problems = [];
  for (const other of [...new Set(toSend.flatMap(builtOn))].filter((name) => !toSend.includes(name))) {
    const listed = prsOf(other, "open");
    if (listed.error) return { error: listed.error };
    const pr = listed.prs.find((candidate) => !candidate.headRefName || candidate.headRefName === other);
    if (!pr) continue;
    sentBases.set(other, pr);
    const refusal = sentBaseRefusal(config, project, refs, other, pr);
    if (refusal) problems.push(...toSend.filter((name) => builtOn(name).includes(other)).map((name) => problem(name, refusal)));
  }
  return { sentBases, problems };
};

/**
 * SND-R7: of the bases a plan shows with their open PR, those whose PR holds their tip now: {holding: [{name, under: the
 * branches strictly under it}]}, or {error} when gh fails.
 */
const readShownBases = (config, project, prsOf, refs, { open, below }, shownBases) => {
  const holding = [];
  // Once each: several branches of the plan can be built on the same one.
  const numbers = new Map(shownBases.filter((base) => open.includes(base.name)).map(({ name, pullRequest }) => [name, pullRequest]));
  for (const [name, pullRequest] of numbers) {
    const listed = prsOf(name, "open");
    if (listed.error) return { error: listed.error };
    const pr = listed.prs.find(({ number }) => number === pullRequest);
    const tipOf = (branch) => refs.get(`${HEADS}${branch}`);
    if (!pr || !HOLDING_TIP.includes(headPlace(config, project, pr.headRefOid, tipOf(name)))) continue;
    holding.push({ name, under: new Set([...below(name)].filter((other) => tipOf(other) !== tipOf(name))) });
  }
  return { holding };
};

/**
 * PRM-D21: the git of the repo that holds a PR's head: the staging repo, else the checkout (a commit made on the host);
 * undefined: neither.
 */
const repoHolding = (config, project, commit) => {
  const { staging } = workspacePaths(config, project);
  return [(args) => stagingGit(staging, args), (args) => checkoutGit(config, project, args)].find((git) => git(["cat-file", "-e", `${commit}^{commit}`]).status === 0);
};

/**
 * SND-R2, SND-R5: where an open PR's head stands against the mailbox's tip (pr-check-plan.ts, HeadPlace).
 * @returns {import("./pr-check-plan.ts").HeadPlace}
 */
const headPlace = (config, project, head, tip) => {
  if (!isOid(head)) return "unknown";
  if (head === tip) return "same";
  const git = repoHolding(config, project, head);
  if (!git) return "elsewhere";
  const isIn = (commit, other) => git(["merge-base", "--is-ancestor", commit, other]).status === 0;
  // A checkout without the tip can't have it under the head: isIn is then false, as it must be.
  return isIn(head, tip) ? "behind" : isIn(tip, head) ? "ahead" : "diverged";
};

/** An open PR as the list and a branch's readiness need it (pr-check-plan.ts, OpenPullRequest). */
export const openPullRequest = (config, project, pr, tip) => ({ number: pr.number, url: pr.url ?? null, head: pr.headRefOid ?? null, place: headPlace(config, project, pr.headRefOid, tip) });

/**
 * SND-Q8: how the last PR of a branch without an open one ended (pr-ready-plan.ts, LastPullRequest): {last}, null
 * without one, or {error} when gh fails. worked: the branch has a commit of its own, merges aside, not in main.
 */
const readLastPr = (staging, prsOf, name, worked) => {
  const listed = prsOf(name, "all");
  if (listed.error) return { error: listed.error };
  const pr = lastEndedPr(listed.prs);
  if (!pr) return { last: null };
  const headInMain = isOid(pr.headRefOid) && stagingGit(staging, ["merge-base", "--is-ancestor", pr.headRefOid, `${HEADS}main`]).status === 0;
  return { last: { number: pr.number, end: endOf(pr, { headInMain, worked }) } };
};

/**
 * Each branch's title, body and PRs, from its base up: {entries, problems, pullRequests (name → its open PR, with or
 * without a title), lastPullRequests (name → how its last one ended, read only when readEnded)}, or {error} when gh
 * fails.
 */
const readEntries = (config, project, prsOf, refs, order, sentBases, readEnded) => {
  const { staging } = workspacePaths(config, project);
  const entries = [];
  const problems = [];
  const pullRequests = new Map();
  const lastPullRequests = new Map();
  for (const { name, base } of order) {
    // Review: the commit first (the bundle's), then its title and body: all three describe the same commit.
    const commit = refs.get(`${HEADS}${name}`);
    const titled = branchTitle(config, project, name, { base, commit, prsOf });
    if (titled.ghFailed) return { error: `${name}: ${titled.error}` };
    if (titled.error) problems.push(problem(name, titled.lines ?? (titled.error.startsWith(name) ? titled.error : `${name}: ${titled.error}`)));
    // Review: an open PR's own base, shown; one that differs from the computed base stops (its list would mislead).
    const listed = prsOf(name, "open");
    if (listed.error) return { error: listed.error };
    const openPr = listed.prs[0];
    if (openPr) pullRequests.set(name, openPullRequest(config, project, openPr, commit));
    // Without a title there is a problem already: how its last PR ended would add nothing.
    if (readEnded && !openPr && titled.content) {
      const ended = readLastPr(staging, prsOf, name, titled.content.commits.some(({ merge }) => !merge));
      if (ended.error) return { error: ended.error };
      if (ended.last) lastPullRequests.set(name, ended.last);
    }
    if (openPr?.baseRefName && openPr.baseRefName !== base) {
      problems.push(problem(name, `${name}'s open PR #${openPr.number} goes against ${shownValue(openPr.baseRefName)}, not ${base}: change its base on GitHub (or send them apart), then run again (nothing was pushed)`));
    }
    // PRM-D20: the description shown is the one sent.
    if (!titled.error) entries.push({ name, base, ...(sentBases.has(base) ? { basePr: sentBases.get(base).number } : {}), title: titled.title, body: fitBody(prBody(titled.content)), commit, ...(openPr ? { openPr: openPr.number } : {}) });
  }
  return { entries, problems, pullRequests, lastPullRequests };
};

/**
 * SND-R1, SND-D9: every check on every branch, from one fresh bundle; what concerns the whole run is {error}. Else
 * {problems, entries (the branches that can go, in order), bases (each branch to send, in order, with its base; null:
 * not known), nothing (those already in main), names, main (the mailbox's commit, null without one), tips (name → the
 * mailbox's commit), pullRequests (name → its open PR, those of the bases left out included), lastPullRequests (SND-Q8; empty unless judging), checks (each branch to
 * send → what its checks record proves), suites (the same of its suite; absent without one: SND-D21), copyAge, vmWork (each branch to send → the work its VM still has on it)
 * and tasksUnread (some task files weren't read) (SND-R3, SND-R9: information, never a problem), and, when judging,
 * what readMerges gives}. named: only names the gate accepts; null: every branch of the mailbox not in its main, by name
 * (SND-R2).
 * timeoutMs: the limit of each gh call (none: waits). judging: how each branch's last PR ended, and which branches conflict
 * (SND-R13), are read too: for --check and --ready, and for a --prepare of named branches (SND-D20), never for named
 * branches approved on the terminal, nor their dry run.
 * shownBases: for --approve, the bases left out of the plan that it shows with their open PR ([{name, pullRequest: its
 * number}]). While that PR holds the base's tip, what is under the base is on GitHub already, and is no base to ask
 * for: --ready judged the nearest base alone (SND-D18).
 */
export const readBatch = (config, project, named, { bundle, factoryUid, gh, timeoutMs, judging = false, shownBases = /** @type {Array<{ name: string, pullRequest: number }>} */ ([]) }) => {
  const paths = workspacePaths(config, project);
  let refs;
  try {
    refs = freshStaging(paths, { bundle, factoryUid });
  } catch (error) {
    return { error: error.message };
  }
  const ancestry = readAncestry(paths.staging, refs);
  const { open } = ancestry;
  const names = named ?? open.toSorted();
  const held = names.filter((name) => refs.has(`${HEADS}${name}`));
  const missing = names.filter((name) => !held.includes(name)).flatMap((name) => [problem(name, `the mailbox has no branch ${name}: nothing was pushed`), notChecked(name, ALL_CHECKS, "the mailbox has no such branch")]);
  const unnamed = held.find((name) => !isOid(refs.get(`${HEADS}${name}`)));
  if (unnamed) return { error: `the bundle names no commit for ${unnamed}: nothing was pushed` };
  const toSend = held.filter((name) => open.includes(name));
  // SND-R2: one list for the whole mailbox, one call per branch and question for the branches named.
  const reader = named === null && toSend.length ? pullRequestsFromOneList(config, project, gh, { timeoutMs }) : { prsOf: pullRequestsByName(config, project, gh, { timeoutMs }) };
  if (reader.error) return reader;
  const { prsOf } = reader;
  const below = new Map(toSend.map((name) => [name, ancestry.below(name)]));
  const shown = readShownBases(config, project, prsOf, refs, ancestry, shownBases);
  if (shown.error) return shown;
  // A branch of the plan, or a base it shows, is never passed over: another one may be based on it.
  const inPlan = (name) => toSend.includes(name) || shownBases.some((base) => base.name === name);
  const passedOver = (name, other) => !inPlan(other) && shown.holding.some((base) => below.get(name).has(base.name) && base.under.has(other));
  const builtOn = (name) => open.filter((other) => other !== name && below.get(name).has(other) && !passedOver(name, other));
  const sentBaseFacts = readSentBases(config, project, prsOf, refs, toSend, builtOn);
  if (sentBaseFacts.error) return sentBaseFacts;
  const { sentBases } = sentBaseFacts;
  const canBeBase = (name) => toSend.includes(name) || sentBases.has(name);
  const { order, refused } = batchOrder([
    ...toSend.map((name) => ({ name, ancestors: builtOn(name).filter(canBeBase), outside: builtOn(name).filter((other) => !canBeBase(other)) })),
    ...[...sentBases.keys()].map((name) => {
      const under = ancestry.below(name);
      return { name, sent: true, ancestors: open.filter((other) => other !== name && canBeBase(other) && under.has(other)) };
    }),
  ]);
  const read = readEntries(config, project, prsOf, refs, order, sentBases, judging);
  if (read.error) return read;
  let shared;
  try {
    shared = sharedCommitProblems(paths.staging, ancestry, below, toSend);
  } catch (error) {
    return { error: error.message };
  }
  const baseless = toSend.filter((name) => !order.some((placed) => placed.name === name));
  const facts = {
    problems: [
      ...missing,
      ...sentBaseFacts.problems,
      ...refused.map(({ name, error }) => problem(name, `${error} (nothing was pushed)`)),
      ...shared,
      ...read.problems,
      ...baseless.map((name) => notChecked(name, "its title and pull request", "no base is known for it")),
      ...ownCopyProblems(config, project, refs, toSend),
      ...checkedOutProblems(config, project, names),
    ],
    entries: read.entries,
    bases: [...order, ...baseless.map((name) => ({ name, base: null }))],
    nothing: held.filter((name) => !open.includes(name)).map((name) => ({ name, nothing: true })),
    names,
    main: refs.get(`${HEADS}main`) ?? null,
    tips: new Map(held.map((name) => [name, refs.get(`${HEADS}${name}`)])),
    pullRequests: new Map([...[...sentBases].map(([name, pr]) => [name, openPullRequest(config, project, pr, refs.get(`${HEADS}${name}`))]), ...read.pullRequests]),
    lastPullRequests: read.lastPullRequests,
    ...readBranchRecords(config, project, toSend.map((name) => ({ name, tip: refs.get(`${HEADS}${name}`) }))),
    ...readVmWork(config, project, toSend),
  };
  if (!judging) return facts;
  try {
    return { ...facts, ...readMerges(paths.staging, facts, timeoutMs) };
  } catch (error) {
    return { error: `the merges that look for conflicts can't be made: ${reasonOf(error)}` };
  }
};

/**
 * SND-Q11: the staging repo refreshed and read by one run at a time, under the sync's lock, as the timer's pass takes
 * it. Never waits. Returns what read() returns, or {error}.
 */
export const underSyncLock = (config, project, read) => {
  const path = `${workspacePaths(config, project).userDrop}/${SYNC_LOCK}`;
  let lock;
  try {
    lock = takeLock(path, `nbs pr reading ${project}'s branches`, new Date());
  } catch (error) {
    return { error: `the sync's lock ${path} can't be taken: ${error.message} (nothing was pushed)` };
  }
  if (!lock.ok) {
    const why = lock.holder ? `${lock.holder.what}, pid ${lock.holder.pid}` : lock.stuck;
    return { error: `another run is reading or syncing ${project}'s branches (${why}): nothing was pushed; run again once it ends` };
  }
  try {
    return read();
  } finally {
    releaseLock(path);
  }
};

/**
 * SND-R1, R2, SND-D8: what a dry run or a check, which don't sync, says when GitHub's main isn't the mailbox's, or when
 * either can't be read; null when they are the same. options: mainsNow's.
 */
export const mainNote = (config, project, options) => {
  const mains = mainsNow(config, project, options);
  if (!mains.ok) return `${mains.error}: not compared with the mailbox's main`;
  if (mains.mailbox === null) return "the mailbox's main can't be read: not compared with GitHub's";
  return mains.github === mains.mailbox ? null : `GitHub's main is not the mailbox's (${mains.github}, not ${mains.mailbox}): a real run syncs it first, and a base or a problem below may change`;
};

/** PRM-R9, SND-R1: the dry run's end: the list of problems, then each branch's steps with its base, then the question. */
export const sayDryRun = (config, project, names, { problems, bases, nothing }, say) => {
  for (const line of problemLines(names, problems)) say(line);
  if (problems.length && bases.length) say("once these are fixed, a run does this:");
  for (const { name, base } of bases) for (const line of prDryRunLines(config, project, name, { base })) say(line);
  for (const { name } of nothing) say(`${name}'s tip is already in main: nothing to send`);
  if (bases.length) say(`one approval asked for the whole batch (${bases.map(({ name }) => name).join(", ")}), after its list, before any push (PRM-D15)`);
  return problems.length ? stop(problemsHeadline(problems)) : { ok: true };
};

/** Why no form of nbs pr can read the branches, or null: without the split layout. */
export const layoutRefusal = (config) => (usesWorkspaces(config) ? null : "nbs pr needs the split layout: the bundles live in exchange/<project>/ (ADR-0015, PRM-D12)");

/** Why no run could send, or null: without the split layout, or the sync (PRM-D21: bases computed on an old main). */
export const sendRefusal = (config, sync) => {
  if (typeof sync !== "function") return "nbs pr can't run without its sync of main (PRM-D21): nothing was pushed";
  return layoutRefusal(config);
};

/**
 * PRM-D21: GitHub's main into the mailbox first: a branch merged since is in main when the bases are computed. In a dry
 * run, the sync's own, then a line when the two mains differ (SND-D8), read as mainsNow's options say. Returns why the
 * run stops, or null.
 */
export const syncFirst = (config, project, { dryRun, sync, say, promptless, timeoutMs }) => {
  const checkout = checkoutPath(config, project);
  // Review: no checkout, no question (and no sudo).
  if (!existsSync(`${checkout}/.git`)) return `no checkout at ${checkout}: clone the project there first`;
  const synced = sync({ dryRun });
  if (!synced.ok) return dryRun ? synced.error : `${synced.error} (nothing was pushed)`;
  const note = dryRun ? mainNote(config, project, { promptless, timeoutMs }) : null;
  if (note) say(note);
  return null;
};

/**
 * The approved branches sent in order, until one fails: {reached: [{branch, tip, base, pullRequest}] (those whose commit
 * is on GitHub), sent: the names of those sent whole, failure: {name, error}, or null}.
 */
const sendUntilFailure = (config, project, entries, { gh, say, gitEnv, timeoutMs }) => {
  const reached = [];
  const sent = [];
  for (const { name, base, title, body, commit, openPr } of entries) {
    // Review: what was shown is what goes: the approved commit, title and body; nothing read again after the approval.
    const { ok, error, pushed, pullRequest } = sendBranch(config, project, name, { base, gh, title, body, commit, openPr, say, gitEnv, timeoutMs });
    if (pushed) reached.push({ branch: name, tip: commit, base, pullRequest });
    if (!ok) return { reached, sent, failure: { name, error } };
    sent.push(name);
  }
  return { reached, sent, failure: null };
};

/**
 * PRM-D15, SND-R7, SND-R11: the approved branches sent in order, until one fails, then the send's line in the log.
 * Options: approved ("terminal", or the plan's digest), gh, say, and gitEnv and timeoutMs as sendBranch takes them.
 * Returns {reached, sent, failure}, as sendUntilFailure. A line that can't be written is said, and undoes nothing.
 */
export const sendEntries = (config, project, entries, { approved, gh, say, gitEnv, timeoutMs }) => {
  const done = sendUntilFailure(config, project, entries, { gh, say, gitEnv, timeoutMs });
  const unwritten = logAct(config, project, { kind: "send", approved, branches: done.reached, result: sendResult(done.failure === null, done.reached) });
  if (unwritten) say(unwritten);
  return done;
};

/** PRM-D15: the lines shown, the one question asked, then each branch of entries sent, in order. Returns {ok, error?}. */
export const sendApproved = (config, project, entries, lines, { gh, confirm, say }) => {
  if (!confirm(lines.map(printable))) return stop("not approved: nothing was pushed");
  const { sent, failure } = sendEntries(config, project, entries, { approved: "terminal", gh, say });
  return failure ? stop(`${failure.name}: ${failure.error} (sent: ${sent.length ? sent.join(", ") : "none"}; the rest not sent)`) : { ok: true };
};

/**
 * PRM-D15, D16: a batch of branches, approved once. Options: dryRun; bundle(), factoryUid, gh as for runPr;
 * confirm(lines) shows the lines and returns the user's answer (true: approved); say (one line); sync({dryRun}) runs
 * PRM-R3's sync ({ok, error}; PRM-D21: first in every run, its own dry run in a dry run). SND-R1: with a problem in any
 * branch, nothing is asked: the error holds them all, under their branches (a dry run says them before its steps, its
 * error is their count). SND-R6: prepare({entries, lines, read}), given by pr-prepare-io.ts, takes the checked batch
 * instead of the question and the send, in a dry run too; timeoutMs: the limit of each network command. Returns {ok, error?}.
 */
export const runBatch = (config, project, branches, { dryRun, bundle, factoryUid, gh, confirm, sync, say: sayRaw, prepare, timeoutMs }) => {
  const say = (line) => sayRaw(printable(line));
  const refusal = sendRefusal(config, sync);
  if (refusal) return stop(refusal);
  const names = [...new Set(branches)];
  const refusedNames = nameProblems(names);
  const stopWithProblems = (problems) => stop([problemsHeadline(problems), ...problemLines(names, problems)].join("\n"));
  const accepted = names.filter((name) => branchRefusal(name) === null);
  // Nothing to look up: no sync, no sudo.
  if (!accepted.length) return stopWithProblems(refusedNames);
  const stopped = syncFirst(config, project, { dryRun, sync, say, promptless: prepare !== undefined, timeoutMs });
  if (stopped) return stop(stopped);
  const read = underSyncLock(config, project, () => readBatch(config, project, accepted, { bundle, factoryUid, gh, timeoutMs, judging: prepare !== undefined }));
  if (read.error) return stop(read.error);
  const problems = [...refusedNames, ...read.problems];
  if (dryRun && !prepare) return sayDryRun(config, project, names, { ...read, problems }, say);
  if (problems.length) return stopWithProblems(problems);
  const { entries, nothing } = read;
  if (!entries.length) {
    for (const { name } of nothing) say(`${name}'s tip is already in main: nothing to send`);
    return { ok: true };
  }
  const sending = entries.map(({ name }) => name);
  const notes = [...unprovenLines(sending, read), ...suiteNotPassedLines(sending, read), ...vmWorkLines(sending, read), ...conflictNotes(sending, read)];
  const listed = [...entries, ...nothing];
  if (prepare) return prepare({ entries, lines: sendLines(project, listed, notes), read });
  return sendApproved(config, project, entries, approvalLines(project, listed, notes), { gh, confirm, say });
};
