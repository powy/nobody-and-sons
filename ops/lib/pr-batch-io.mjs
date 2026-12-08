// nbs pr <project> <branch>... (spec docs/specs/PRM-pr-and-meetings.md, PRM-R1, PRM-D15, by: user, 2026-12-08;
// PRM-D16), run as the user: everything read first (one fresh bundle), the whole batch shown and approved once, then
// each branch sent as in PRM-R1, its PR against its base. Nothing reaches GitHub before the approval.
import { spawnSync } from "node:child_process";
import { checkoutPath, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { approvalLines, batchOrder } from "./pr-batch-plan.mjs";
import { branchTitle, freshStaging, runPr, stagingGit } from "./pr-io.mjs";
import { branchRefusal, prDryRunLines, printable } from "./pr-plan.mjs";

const HEADS = "refs/heads/";
const stop = (error) => ({ ok: false, error: printable(error) });

/**
 * PRM-D15, D16: a batch of branches, approved once. Options: dryRun; bundle(), factoryUid, gh as for runPr;
 * confirm(lines) shows the lines and returns the user's answer (true: approved); say (one line). Returns {ok, error?}.
 */
export const runBatch = (config, project, branches, { dryRun, bundle, factoryUid, gh, confirm, say: sayRaw }) => {
  const say = (line) => sayRaw(printable(line));
  if (!usesWorkspaces(config)) return stop("nbs pr needs workspaces.root: the bundles live in the workspaces (ADR-0015, PRM-D12)");
  const names = [...new Set(branches)];
  for (const name of names) {
    const refusal = branchRefusal(name);
    if (refusal) return stop(refusal);
  }
  if (dryRun) {
    for (const name of names) for (const line of prDryRunLines(config, project, name)) say(line);
    say(`one approval asked for the whole batch (${names.join(", ")}), after its list, before any push (PRM-D15)`);
    return { ok: true };
  }
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  let refs;
  try {
    refs = freshStaging(paths, { bundle, factoryUid });
  } catch (error) {
    return stop(error.message);
  }
  const missing = names.find((name) => !refs.has(`${HEADS}${name}`));
  if (missing) return stop(`the mailbox has no branch ${missing}: nothing was pushed`);
  const head = spawnSync("git", ["symbolic-ref", "--quiet", "HEAD"], { cwd: checkout, encoding: "utf8" }).stdout?.trim();
  const checkedOut = names.find((name) => head === `${HEADS}${name}`);
  if (checkedOut) return stop(`${checkedOut} is checked out in ${checkout}: switch to another branch, then run again (nothing was pushed)`);
  // PRM-D16: the checkout's own branch of that name must lead to the mailbox's (only a fast-forward is taken).
  for (const name of names) {
    const local = spawnSync("git", ["rev-parse", "--verify", "--quiet", `${HEADS}${name}`], { cwd: checkout, encoding: "utf8" });
    if (local.status !== 0) continue;
    const sha = local.stdout.trim();
    const known = stagingGit(paths.staging, ["cat-file", "-e", `${sha}^{commit}`]).status === 0;
    if (!known || stagingGit(paths.staging, ["merge-base", "--is-ancestor", sha, `${HEADS}${name}`]).status !== 0) {
      return stop(`${checkout}'s ${name} has diverged from the mailbox's (only a fast-forward is taken): nothing was pushed`);
    }
  }
  const ancestor = (a, b) => stagingGit(paths.staging, ["merge-base", "--is-ancestor", a, b]).status === 0;
  const tip = (name) => stagingGit(paths.staging, ["rev-parse", "--verify", "--quiet", `${HEADS}${name}`]).stdout.trim();
  const hasMain = refs.has(`${HEADS}main`);
  const inMain = (name) => hasMain && ancestor(`${HEADS}${name}`, `${HEADS}main`);
  // The mailbox's branches not yet in main: what a branch of the batch can be built on.
  const open = [...refs.keys()].filter((ref) => ref.startsWith(HEADS) && ref !== `${HEADS}main`).map((ref) => ref.slice(HEADS.length)).filter((name) => !inMain(name));
  const toSend = names.filter((name) => open.includes(name));
  const builtOn = (name) => open.filter((other) => other !== name && ancestor(`${HEADS}${other}`, `${HEADS}${name}`));
  // PRM-D16: a branch sharing commits not in main with another, without either built on the other's tip (built on an
  // older tip): its PR would carry the other's old commits.
  for (const name of toSend) {
    for (const other of open.filter((candidate) => candidate !== name)) {
      if (ancestor(`${HEADS}${other}`, `${HEADS}${name}`) || ancestor(`${HEADS}${name}`, `${HEADS}${other}`)) continue;
      const base = stagingGit(paths.staging, ["merge-base", `${HEADS}${name}`, `${HEADS}${other}`]).stdout.trim();
      if (base && !(hasMain && ancestor(base, `${HEADS}main`))) {
        return stop(`${name} shares commits with ${other} that aren't in main, without being built on its tip (built on an older ${other}?): merge ${other} into ${name} in the VM, then run again; if ${other} is merged on GitHub already, run nbs pr <project> --sync first (nothing was pushed)`);
      }
    }
  }
  const planned = batchOrder(toSend.map((name) => ({ name, ancestors: builtOn(name).filter((other) => toSend.includes(other)), outside: builtOn(name).filter((other) => !toSend.includes(other)) })));
  if (planned.error) return stop(`${planned.error} (nothing was pushed)`);
  const entries = [];
  for (const { name, base } of planned.order) {
    const titled = branchTitle(config, project, name, { base, gh });
    if (titled.error) return stop(titled.error.startsWith(name) ? titled.error : `${name}: ${titled.error}`);
    entries.push({ name, base, title: titled.title });
  }
  const nothing = names.filter((name) => !open.includes(name)).map((name) => ({ name, nothing: true }));
  if (!entries.length) {
    for (const entry of nothing) say(`${entry.name}'s tip is already in main: nothing to send`);
    return { ok: true };
  }
  if (!confirm(approvalLines(project, [...entries, ...nothing]).map(printable))) return stop("not approved: nothing was pushed");
  const sent = [];
  for (const { name, base } of entries) {
    // The bundle read above serves every branch: factory isn't asked again.
    const result = runPr(config, project, name, { dryRun: false, bundle: () => ({ ok: true }), factoryUid, gh, base, say: sayRaw });
    if (!result.ok) return stop(`${name}: ${result.error} (sent: ${sent.length ? sent.join(", ") : "none"}; the rest not sent)`);
    sent.push(name);
  }
  return { ok: true };
};
