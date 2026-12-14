// nbs pr <project> <branch>... (spec docs/specs/PRM-pr-and-meetings.md, PRM-R1, PRM-D15, by: user, 2026-12-08;
// PRM-D16), run as the user: everything read first (one fresh bundle), the whole batch shown and approved once, then
// each branch sent as in PRM-R1, its PR against its base. Nothing reaches GitHub before the approval.
import { existsSync } from "node:fs";
import { checkoutPath, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { approvalLines, batchOrder } from "./pr-batch-plan.mjs";
import { branchTitle, checkoutGit, freshStaging, ghList, sendBranch, stagingGit } from "./pr-io.mjs";
import { branchRefusal, fitBody, isOid, prBody, prDryRunLines, printable } from "./pr-plan.mjs";

const HEADS = "refs/heads/";
const stop = (error) => ({ ok: false, error: printable(error) });

/**
 * PRM-D15, D16: a batch of branches, approved once. Options: dryRun; bundle(), factoryUid, gh as for runPr;
 * confirm(lines) shows the lines and returns the user's answer (true: approved); say (one line); sync({dryRun}) runs
 * PRM-R3's sync ({ok, error}; PRM-D21: first in every run, its own dry run in a dry run). Returns {ok, error?}.
 */
export const runBatch = (config, project, branches, { dryRun, bundle, factoryUid, gh, confirm, sync, say: sayRaw }) => {
  const say = (line) => sayRaw(printable(line));
  // PRM-D21: no run without the sync: a caller that forgets it would compute bases on an old main.
  if (typeof sync !== "function") return stop("nbs pr can't run without its sync of main (PRM-D21): nothing was pushed");
  if (!usesWorkspaces(config)) return stop("nbs pr needs the split layout: the bundles live in exchange/<project>/ (ADR-0015, PRM-D12)");
  const names = [...new Set(branches)];
  for (const name of names) {
    const refusal = branchRefusal(name);
    if (refusal) return stop(refusal);
  }
  if (dryRun) {
    // PRM-D21: the sync's steps first, as in a real run.
    const planned = sync({ dryRun: true });
    if (!planned.ok) return stop(planned.error);
    // PRM-D20: one branch alone is said to go against main (PRM-D21's limit: built on a branch left out whose PR is
    // open, it goes against that one); in a batch, only the bundle tells.
    for (const name of names) for (const line of prDryRunLines(config, project, name, { base: names.length === 1 ? "main" : null })) say(line);
    say(`one approval asked for the whole batch (${names.join(", ")}), after its list, before any push (PRM-D15)`);
    return { ok: true };
  }
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  // Review: no checkout, no question (and no sudo).
  if (!existsSync(`${checkout}/.git`)) return stop(`no checkout at ${checkout}: clone the project there first`);
  // Review: a branch checked out stops before the sync (no fetch, no sudo for a batch that can't go).
  const head = checkoutGit(config, project, ["symbolic-ref", "--quiet", "HEAD"]).stdout.trim();
  const checkedOut = names.find((name) => head === `${HEADS}${name}`);
  if (checkedOut) return stop(`${checkedOut} is checked out in ${checkout}: switch to another branch, then run again (nothing was pushed)`);
  // PRM-D21: GitHub's main into the mailbox first: a branch merged since is in main when the bases are computed.
  const synced = sync({ dryRun: false });
  if (!synced.ok) return stop(`${synced.error} (nothing was pushed)`);
  let refs;
  try {
    refs = freshStaging(paths, { bundle, factoryUid });
  } catch (error) {
    return stop(error.message);
  }
  const missing = names.find((name) => !refs.has(`${HEADS}${name}`));
  if (missing) return stop(`the mailbox has no branch ${missing}: nothing was pushed`);
  const ancestor = (a, b) => stagingGit(paths.staging, ["merge-base", "--is-ancestor", a, b]).status === 0;
  // Review: ancestry read once per branch with for-each-ref (--merged: its ancestors; --contains: its descendants).
  const branchSet = (args) => new Set(stagingGit(paths.staging, ["for-each-ref", "--format=%(refname)", ...args, HEADS]).stdout.split("\n").filter((ref) => ref.startsWith(HEADS)).map((ref) => ref.slice(HEADS.length)));
  const hasMain = refs.has(`${HEADS}main`);
  const merged = hasMain ? branchSet(["--merged", `${HEADS}main`]) : new Set();
  // The mailbox's branches not yet in main: what a branch of the batch can be built on.
  const open = [...refs.keys()].filter((ref) => ref.startsWith(HEADS) && ref !== `${HEADS}main`).map((ref) => ref.slice(HEADS.length)).filter((name) => !merged.has(name));
  const toSend = names.filter((name) => open.includes(name));
  // PRM-D16: the checkout's own branch of that name must lead to the mailbox's (only a fast-forward is taken). Only
  // for a branch to send: one already in main is never taken into the checkout, whatever the checkout's copy holds.
  for (const name of toSend) {
    const local = checkoutGit(config, project, ["rev-parse", "--verify", "--quiet", `${HEADS}${name}`]);
    if (local.status !== 0) continue;
    const sha = local.stdout.trim();
    const known = stagingGit(paths.staging, ["cat-file", "-e", `${sha}^{commit}`]).status === 0;
    if (!known || stagingGit(paths.staging, ["merge-base", "--is-ancestor", sha, `${HEADS}${name}`]).status !== 0) {
      // PRM-D21: only ahead (the mailbox's tip in the checkout's branch): commits made on the host, not a divergence.
      const tip = refs.get(`${HEADS}${name}`);
      if (isOid(tip) && checkoutGit(config, project, ["merge-base", "--is-ancestor", tip, sha]).status === 0) {
        return stop(`${checkout}'s ${name} is ahead of the mailbox's (commits made on the host, which the mailbox lacks): leave ${name} out of the batch (a branch built on it goes against its open PR): nothing was pushed`);
      }
      return stop(`${checkout}'s ${name} has diverged from the mailbox's (only a fast-forward is taken): nothing was pushed`);
    }
  }
  const below = new Map(toSend.map((name) => [name, branchSet(["--merged", `${HEADS}${name}`])]));
  const above = new Map(toSend.map((name) => [name, branchSet(["--contains", `${HEADS}${name}`])]));
  const builtOn = (name) => open.filter((other) => other !== name && below.get(name).has(other));
  // PRM-D16: a branch sharing commits not in main with another, without either built on the other's tip (built on an
  // older tip): its PR would carry the other's old commits.
  for (const name of toSend) {
    for (const other of open.filter((candidate) => candidate !== name)) {
      if (below.get(name).has(other) || above.get(name).has(other)) continue;
      const base = stagingGit(paths.staging, ["merge-base", `${HEADS}${name}`, `${HEADS}${other}`]).stdout.trim();
      if (base && !(hasMain && ancestor(base, `${HEADS}main`))) {
        return stop(`${name} shares commits with ${other} that aren't in main, without being built on its tip (built on an older ${other}?): merge ${other} into ${name} in the VM, then run again (nothing was pushed)`);
      }
    }
  }
  // PRM-D21: a branch left out of the batch that one of the batch is built on is a base when its PR is open (never
  // sent again); with commits its PR lacks, they would show in the new PR: stopped.
  const sentBases = new Map();
  // The repo that holds a PR's head: the staging repo, else the checkout (a commit made on the host); null: neither.
  const holderOf = (oid) => [(args) => stagingGit(paths.staging, args), (args) => checkoutGit(config, project, args)].find((git) => git(["cat-file", "-e", `${oid}^{commit}`]).status === 0) ?? null;
  for (const other of [...new Set(toSend.flatMap(builtOn))].filter((name) => !toSend.includes(name))) {
    const listed = ghList(config, project, gh, ["--head", other, "--state", "open", "--json", "number,headRefName,headRefOid,headRepositoryOwner"]);
    if (listed.error) return stop(listed.error);
    const pr = listed.prs.find((candidate) => !candidate.headRefName || candidate.headRefName === other);
    // Review: the first one without a PR stops the run: no further gh call for a batch that can't go.
    if (!pr) {
      const name = toSend.find((candidate) => builtOn(candidate).includes(other));
      return stop(`${name} is built on ${other}, not in the batch and with no open PR on GitHub: add ${other} to it (its PR goes first), then run again (nothing was pushed)`);
    }
    const prHead = pr.headRefOid;
    const tip = refs.get(`${HEADS}${other}`);
    if (!isOid(prHead)) return stop(`gh gave no head commit for ${other}'s open PR #${pr.number}: nothing was pushed`);
    // Review: GitHub's copy must hold the mailbox's tip; a head neither repo holds can't be compared (PRM-D21's limit).
    const git = prHead === tip ? null : holderOf(prHead);
    if (git && git(["merge-base", "--is-ancestor", prHead, tip]).status === 0) {
      return stop(`${other} has commits its open PR #${pr.number} lacks: add ${other} to the batch (they go to its PR first), then run again (nothing was pushed)`);
    }
    if (git && git(["cat-file", "-e", `${tip}^{commit}`]).status === 0 && git(["merge-base", "--is-ancestor", tip, prHead]).status !== 0) {
      return stop(`${other}'s open PR #${pr.number} and the mailbox's ${other} each hold commits the other lacks: merge PR #${pr.number} on GitHub first, then run again (nothing was pushed)`);
    }
    sentBases.set(other, pr.number);
  }
  const listedIn = (name) => toSend.includes(name) || sentBases.has(name);
  const belowSent = new Map([...sentBases.keys()].map((name) => [name, branchSet(["--merged", `${HEADS}${name}`])]));
  const planned = batchOrder([
    ...toSend.map((name) => ({ name, ancestors: builtOn(name).filter(listedIn) })),
    ...[...belowSent].map(([name, under]) => ({ name, sent: true, ancestors: open.filter((other) => other !== name && listedIn(other) && under.has(other)) })),
  ]);
  if (planned.error) return stop(`${planned.error} (nothing was pushed)`);
  const entries = [];
  for (const { name, base } of planned.order) {
    // Review: the commit first (the bundle's), then its title and body: all three describe the same commit.
    const commit = refs.get(`${HEADS}${name}`);
    if (!isOid(commit)) return stop(`the bundle names no commit for ${name}: nothing was pushed`);
    const titled = branchTitle(config, project, name, { base, gh, commit });
    if (titled.error) return stop(titled.error.startsWith(name) ? titled.error : `${name}: ${titled.error}`);
    // Review: an open PR's own base, shown; one that differs from the computed base stops (its list would mislead).
    const listed = ghList(config, project, gh, ["--head", name, "--state", "open", "--json", "number,url,baseRefName,headRepositoryOwner"]);
    if (listed.error) return stop(listed.error);
    const openPr = listed.prs[0];
    if (openPr?.baseRefName && openPr.baseRefName !== base) {
      return stop(`${name}'s open PR #${openPr.number} goes against ${openPr.baseRefName}, not ${base}: change its base on GitHub (or send them apart), then run again (nothing was pushed)`);
    }
    // PRM-D20: the description shown is the one sent.
    entries.push({ name, base, ...(sentBases.has(base) ? { basePr: sentBases.get(base) } : {}), title: titled.title, content: titled.content, body: fitBody(prBody(titled.content)), commit, ...(openPr ? { openPr: openPr.number } : {}) });
  }
  const nothing = names.filter((name) => !open.includes(name)).map((name) => ({ name, nothing: true }));
  if (!entries.length) {
    for (const entry of nothing) say(`${entry.name}'s tip is already in main: nothing to send`);
    return { ok: true };
  }
  if (!confirm(approvalLines(project, [...entries, ...nothing]).map(printable))) return stop("not approved: nothing was pushed");
  const sent = [];
  for (const { name, base, title, content, commit } of entries) {
    // Review: what was shown is what goes: the approved commit, title and body; nothing read again after the question.
    const result = sendBranch(config, project, name, { base, gh, title, content, commit, say });
    if (!result.ok) return stop(`${name}: ${result.error} (sent: ${sent.length ? sent.join(", ") : "none"}; the rest not sent)`);
    sent.push(name);
  }
  return { ok: true };
};
