// nbs pr <project> --sync (spec docs/specs/PRM-pr-and-meetings.md, PRM-S2, PRM-R3, PRM-D13), run as the user: GitHub's
// main into the checkout's origin/main (nothing else of the checkout touched), checked against GitHub, bundled into the
// user's drop, then taken into the mailbox by factory through ADR-0015's wrapper (fast-forward only).
import { spawnSync } from "node:child_process";
import { chmodSync, chownSync, existsSync, renameSync, rmSync } from "node:fs";
import { checkoutPath, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { userEnv } from "./pr-io.mjs";
import { isProjectRemote, printable } from "./pr-plan.mjs";
import { MAIN_FETCH, mainBundleWords, remoteMainSha, syncDryRunLines, takeWords, trackingRefusal } from "./pr-sync-plan.mjs";
import { shellLine } from "./nbs-steps.mjs";
import { readPlainFile } from "./host.mjs";
import { mailboxMainSha, unattendedGitEnv } from "./sync-main-plan.mjs";

// FLW-R1: a ref file is one line; packed-refs as the PRM-D18 check reads it.
const REF_MAX = 1024;
const PACKED_REFS_MAX = 16 * 1024 * 1024;

/** FLW-R1: the mailbox's main, read from its files as the user (group factory); null when missing or unreadable. */
const mailboxMain = (paths) => {
  const loose = readPlainFile(`${paths.mailbox}/refs/heads/main`, REF_MAX);
  const packed = loose === null ? readPlainFile(`${paths.mailbox}/packed-refs`, PACKED_REFS_MAX) : null;
  return loose === undefined || packed === undefined ? null : mailboxMainSha(loose, packed);
};

const git = (cwd, args, env = userEnv()) => spawnSync("git", args, { cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
const failed = (result) => (result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().split("\n").slice(-3).join(" / "));
const stop = (error) => ({ ok: false, error: printable(error) });
const sha = (cwd, args) => {
  const result = git(cwd, args);
  return result.status === 0 ? result.stdout.trim() || null : null;
};

/** The read-only checks, the same in a dry run: the workspaces, the checkout, its origin (the host file's repo). */
const syncChecks = (config, project, checkout) => {
  if (!usesWorkspaces(config)) return "nbs pr --sync needs the split layout: the bundles live in exchange/<project>/ (ADR-0015, PRM-D12)";
  if (!existsSync(`${checkout}/.git`)) return `no checkout at ${checkout}: clone the project there first`;
  const originUrl = git(checkout, ["remote", "get-url", "origin"]);
  if (originUrl.status !== 0) return `${checkout} has no remote origin (GitHub's repo)`;
  // PRM-D13, ADR-0015: main comes from GitHub's main: origin must be the host file's repo.
  const declared = config.projects.find((candidate) => candidate.name === project) ?? {};
  if (declared.owner && declared.repo && !isProjectRemote(originUrl.stdout, declared.owner, declared.repo)) {
    return `${checkout}'s origin is ${originUrl.stdout.trim()}, not github.com/${declared.owner}/${declared.repo} (the host file's): nothing was fetched`;
  }
  return null;
};

/**
 * The mailbox's main as the user last saw it (the staging repo, PRM-S1), when the checkout has it and GitHub's main
 * descends from it: the bundle then carries only what is new (review: not a full history per run).
 */
const knownMailboxMain = (paths, checkout, tracking) => {
  if (!existsSync(paths.staging)) return null;
  const known = sha("/", [`--git-dir=${paths.staging}`, "rev-parse", "--verify", "--quiet", "refs/heads/main"]);
  if (!known || known === tracking) return null;
  if (git(checkout, ["cat-file", "-e", `${known}^{commit}`]).status !== 0) return null;
  return git(checkout, ["merge-base", "--is-ancestor", known, tracking]).status === 0 ? known : null;
};

/** main.bundle written aside, checked, given to group factory, renamed; an error text, or null (PRM-D13). */
const writeMainBundle = (paths, checkout, tracking, known, factoryGid) => {
  const temporary = `${paths.mainBundle}.new`;
  try {
    // A run killed during bundle create leaves its lock: removed, never stopping the next run.
    for (const leftover of [temporary, `${temporary}.lock`]) rmSync(leftover, { force: true });
    const words = mainBundleWords(temporary, tracking, known);
    const bundled = git(checkout, words.slice(1));
    if (bundled.status !== 0) {
      rmSync(temporary, { force: true });
      return `main.bundle can't be written: ${failed(bundled)}`;
    }
    // Review: the bundle holds exactly what was checked against GitHub.
    const heads = git(checkout, ["bundle", "list-heads", temporary]);
    if (heads.status !== 0 || heads.stdout.trim() !== `${tracking} refs/remotes/origin/main`) {
      rmSync(temporary, { force: true });
      return `main.bundle doesn't hold ${tracking} alone (origin/main moved during the run?): run again`;
    }
    // Review: factory reads it as group factory (the drop is setgid 2750; set here too, for a drop made before).
    if (factoryGid !== undefined) {
      try {
        chownSync(temporary, -1, factoryGid);
      } catch (error) {
        rmSync(temporary, { force: true });
        if (error.code === "EPERM") return "main.bundle can't be given to group factory: your account isn't in it yet (install-host adds it): log in again, then run again";
        throw error;
      }
    }
    chmodSync(temporary, 0o640);
    renameSync(temporary, paths.mainBundle);
  } catch (error) {
    return `main.bundle can't be written: ${error.message}`;
  }
  return null;
};

/**
 * PRM-R3: nbs pr --sync, and FLW-R1's timer. Options: dryRun; take() has factory take main.bundle ({ok, error});
 * factoryGid (the bundle's group, so factory can read it; none in tests run as one user); say (one line); unattended
 * (FLW-R1: git never prompts). Returns {ok, error?, moved, sha}: moved false when the mailbox already had GitHub's main
 * (nothing bundled, factory not asked).
 */
export const runSync = (config, project, { dryRun, take, factoryGid, say, unattended = false }) => {
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  const refusal = syncChecks(config, project, checkout);
  if (refusal) return stop(refusal);
  if (dryRun) {
    for (const line of syncDryRunLines(config, project)) say(line);
    return { ok: true };
  }
  const remoteEnv = unattended ? unattendedGitEnv(userEnv()) : userEnv();
  say(`+ ${shellLine(["git", ...MAIN_FETCH])}`);
  const fetched = git(checkout, ["-c", "fetch.fsckObjects=true", "-c", "transfer.fsckObjects=true", ...MAIN_FETCH], remoteEnv);
  if (fetched.status !== 0) return stop(`GitHub's main can't be fetched: ${failed(fetched)}`);
  const tracking = sha(checkout, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"]);
  const remote = git(checkout, ["ls-remote", "origin", "refs/heads/main"], remoteEnv);
  if (remote.status !== 0) return stop(`git ls-remote origin failed: ${failed(remote)}`);
  const mismatch = trackingRefusal(tracking, remoteMainSha(remote.stdout));
  if (mismatch) return stop(mismatch);
  // FLW-R1: main hasn't moved: nothing to bundle, factory not asked.
  if (mailboxMain(paths) === tracking) {
    say(`the mailbox's main is already GitHub's main, ${tracking}`);
    return { ok: true, moved: false, sha: tracking };
  }
  const known = knownMailboxMain(paths, checkout, tracking);
  const written = writeMainBundle(paths, checkout, tracking, known, factoryGid);
  if (written) return stop(written);
  say(`+ ${shellLine(takeWords(project))}`);
  let taken = take();
  // Review: a mailbox that lacks the main the staging repo remembers (rebuilt since): one full bundle, then again.
  if (!taken.ok && known && /lacks/.test(taken.error)) {
    say("the mailbox lacks the main the staging repo remembers: writing the whole history once");
    const full = writeMainBundle(paths, checkout, tracking, null, factoryGid);
    if (full) return stop(full);
    say(`+ ${shellLine(takeWords(project))}`);
    taken = take();
  }
  if (!taken.ok) return stop(`factory's take of main: ${taken.error}`);
  say(`the mailbox's main is now GitHub's main, ${tracking}`);
  return { ok: true, moved: true, sha: tracking };
};
