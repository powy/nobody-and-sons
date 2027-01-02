// nbs pr <project> --sync (spec docs/specs/PRM-pr-and-meetings.md, PRM-S2, PRM-R3, PRM-D13), run as the user: GitHub's
// main into the checkout's origin/main (nothing else of the checkout touched), checked against GitHub, bundled into the
// user's drop, then taken into the mailbox by factory through ADR-0015's wrapper (fast-forward only).
import { chmodSync, chownSync, existsSync, renameSync, rmSync } from "node:fs";
import { checkoutPath, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { runLimited } from "./limited-run.ts";
import { userEnv } from "./pr-io.mjs";
import { isProjectRemote, printable, withoutCredentials } from "./pr-plan.mjs";
import { MAIN_FETCH, SYNC_LOCK, mailboxMainSha, mainBundleWords, movedWords, remoteMainSha, syncDryRunLines, takeWords, trackingRefusal, unattendedGitEnv } from "./pr-sync-plan.mjs";
import { shellLine } from "./nbs-steps.mjs";
import { readPlainFile } from "./host.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";

// FLW-R1: a ref file is one line; packed-refs as the PRM-D18 check reads it.
const REF_MAX = 1024;
const PACKED_REFS_MAX = 16 * 1024 * 1024;

/** FLW-R1: the mailbox's main, read from its files as the user (group factory); null when missing or unreadable. */
const mailboxMain = (paths) => {
  const loose = readPlainFile(`${paths.mailbox}/refs/heads/main`, REF_MAX);
  const packed = loose === null ? readPlainFile(`${paths.mailbox}/packed-refs`, PACKED_REFS_MAX) : null;
  return loose === undefined || packed === undefined ? null : mailboxMainSha(loose, packed);
};

const git = (cwd, args, env = userEnv(), timeoutMs = undefined) => runLimited("git", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024, timeoutMs });
const failed = (result) => (result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().split("\n").slice(-3).join(" / "));
const stop = (error) => ({ ok: false, error: printable(error) });
const sha = (cwd, args) => {
  const result = git(cwd, args);
  return result.status === 0 ? result.stdout.trim() || null : null;
};

const originMain = (checkout) => sha(checkout, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"]);

/**
 * The read-only checks of a sync, the same in a dry run and for nbs pr --check, which doesn't sync: the workspaces, the
 * checkout, its origin (the host file's repo). Why a sync would be refused, or null.
 */
export const syncChecks = (config, project, checkout) => {
  if (!usesWorkspaces(config)) return "nbs pr --sync needs the split layout: the bundles live in exchange/<project>/ (ADR-0015, PRM-D12)";
  if (!existsSync(`${checkout}/.git`)) return `no checkout at ${checkout}: clone the project there first`;
  const originUrl = git(checkout, ["remote", "get-url", "origin"]);
  if (originUrl.status !== 0) return `${checkout} has no remote origin (GitHub's repo)`;
  // PRM-D13, ADR-0015: main comes from GitHub's main: origin must be the host file's repo.
  const declared = config.projects.find((candidate) => candidate.name === project) ?? {};
  if (declared.owner && declared.repo && !isProjectRemote(originUrl.stdout, declared.owner, declared.repo)) {
    return `${checkout}'s origin is ${withoutCredentials(originUrl.stdout.trim())}, not github.com/${declared.owner}/${declared.repo} (the host file's): nothing was fetched`;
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
 * (FLW-R1: git never prompts); promptless and timeoutMs (SND-R6: nor an askpass program, and each network command gets
 * that time; take() has its own limit). Returns {ok, error?, busy?, moved, sha}: moved false when the mailbox already had
 * GitHub's main (nothing bundled, factory not asked); busy when another sync of the project holds its lock. Once both
 * mains are read, also {github, mailbox}: their commits before the sync, null for one that can't be read; unreached
 * when GitHub didn't answer. take()'s error must carry the wrapper's own words: a "lacks" in it makes one full bundle
 * and a second take.
 */
export const runSync = (config, project, { dryRun, take, factoryGid, say, unattended = false, promptless = false, timeoutMs = undefined }) => {
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  const refusal = syncChecks(config, project, checkout);
  if (refusal) return stop(refusal);
  if (dryRun) {
    for (const line of syncDryRunLines(config, project, { unattended: unattended || promptless })) say(line);
    return { ok: true };
  }
  // FLW-R1 (review of FLW-S1): one sync of a project at a time, the timer's or nbs pr's: they share origin/main and
  // main.bundle. Never waits: a run that finds it held says so and changes nothing.
  const lockPath = `${paths.userDrop}/${SYNC_LOCK}`;
  let lock;
  try {
    lock = takeLock(lockPath, `nbs sync of ${project}'s main`, new Date());
  } catch (error) {
    return stop(`the sync's lock ${lockPath} can't be taken: ${error.message}`);
  }
  if (!lock.ok) {
    const why = lock.holder ? `${lock.holder.what}, pid ${lock.holder.pid}` : lock.stuck;
    return { ...stop(`another sync of ${project} is running (${why}): nothing done; run again once it ends`), busy: true };
  }
  try {
    return syncLocked(config, project, { paths, checkout, take, factoryGid, say, unattended: unattended || promptless, promptless, timeoutMs });
  } finally {
    releaseLock(lockPath);
  }
};

/**
 * git's environment for the fetch, ls-remote and (FLW-S7) push: the user's; unattended, never prompting, their
 * core.sshCommand kept.
 */
export const remoteEnvFor = (checkout, unattended) => {
  if (!unattended) return userEnv();
  const configured = git(checkout, ["config", "--get", "core.sshCommand"]);
  const sshCommand = configured.status === 0 ? configured.stdout.trim() : "";
  const env = userEnv();
  return unattendedGitEnv(sshCommand && !env.GIT_SSH_COMMAND ? { ...env, GIT_SSH_COMMAND: sshCommand } : env);
};

/**
 * SND, Constraints: git's environment for the forms of nbs pr that ask no question: unattended, and without an askpass
 * program. Empty, not removed: git would then fall back on core.askPass or SSH_ASKPASS. The timer keeps the user's: it
 * may be a script that answers.
 */
export const promptlessEnvFor = (checkout) => ({ ...remoteEnvFor(checkout, true), GIT_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never" });

/** FLW-R1: GitHub's main and the mailbox's, read without fetching: {github, mailbox, error?}, null for one unread. */
const bothMains = (paths, checkout, remoteEnv, timeoutMs) => {
  const remote = git(checkout, ["ls-remote", "origin", "refs/heads/main"], remoteEnv, timeoutMs);
  const mailbox = mailboxMain(paths);
  if (remote.status !== 0) return { github: null, mailbox, error: `GitHub's main can't be fetched: ${failed(remote)}` };
  return { github: remoteMainSha(remote.stdout), mailbox };
};

/**
 * FLW-R1: what a sync would find, for the timer's dry run: {ok, github, mailbox, error?, unreached?}. It asks GitHub
 * and changes nothing. Call it once runSync's own dry run, or syncChecks, has passed its checks. promptless and
 * timeoutMs: for nbs pr --check and --prepare (SND-R2, SND-R6), which never wait.
 */
export const mainsNow = (config, project, { unattended = false, promptless = false, timeoutMs } = {}) => {
  const checkout = checkoutPath(config, project);
  const remoteEnv = promptless ? promptlessEnvFor(checkout) : remoteEnvFor(checkout, unattended);
  const { error, ...mains } = bothMains(workspacePaths(config, project), checkout, remoteEnv, timeoutMs);
  if (error) return { ...stop(error), ...mains, unreached: true };
  return mains.github === null ? { ...stop(trackingRefusal(null, null)), ...mains } : { ok: true, ...mains };
};

const syncLocked = (config, project, options) => {
  const { paths, checkout, say, unattended, promptless, timeoutMs } = options;
  const remoteEnv = promptless ? promptlessEnvFor(checkout) : remoteEnvFor(checkout, unattended);
  const { error, ...mains } = bothMains(paths, checkout, remoteEnv, timeoutMs);
  if (error) return { ...stop(error), ...mains, unreached: true };
  // Compared before any fetch; a checkout behind still gets main (PRM-R3), so its origin/main counts too.
  if (mains.github !== null && mains.mailbox === mains.github && originMain(checkout) === mains.github) {
    say(`the mailbox's main is already GitHub's main, ${mains.github}`);
    return { ok: true, moved: false, sha: mains.github, ...mains };
  }
  return { ...bringMain(config, project, { ...options, remoteEnv, before: mains.mailbox }), ...mains };
};

/** PRM-R3: GitHub's main fetched, checked, bundled and taken. */
const bringMain = (config, project, { paths, checkout, take, factoryGid, say, unattended, remoteEnv, timeoutMs, before }) => {
  say(`+ ${shellLine(["git", ...MAIN_FETCH])}`);
  const fetched = git(checkout, ["-c", "fetch.fsckObjects=true", "-c", "transfer.fsckObjects=true", ...MAIN_FETCH], remoteEnv, timeoutMs);
  if (fetched.status !== 0) return stop(`GitHub's main can't be fetched: ${failed(fetched)}`);
  const tracking = originMain(checkout);
  const remote = git(checkout, ["ls-remote", "origin", "refs/heads/main"], remoteEnv, timeoutMs);
  if (remote.status !== 0) return stop(`git ls-remote origin failed: ${failed(remote)}`);
  const mismatch = trackingRefusal(tracking, remoteMainSha(remote.stdout));
  if (mismatch) return stop(mismatch);
  // FLW-R1: the mailbox already has it (only the checkout was behind): nothing to bundle, factory not asked.
  if (mailboxMain(paths) === tracking) {
    say(`the mailbox's main is already GitHub's main, ${tracking}`);
    return { ok: true, moved: false, sha: tracking };
  }
  const known = knownMailboxMain(paths, checkout, tracking);
  const written = writeMainBundle(paths, checkout, tracking, known, factoryGid);
  if (written) return stop(written);
  say(`+ ${shellLine(takeWords(project, { unattended }))}`);
  let taken = take();
  // Review: a mailbox that lacks the main the staging repo remembers (rebuilt since): one full bundle, then again.
  if (!taken.ok && known && /lacks/.test(taken.error)) {
    say("the mailbox lacks the main the staging repo remembers: writing the whole history once");
    const full = writeMainBundle(paths, checkout, tracking, null, factoryGid);
    if (full) return stop(full);
    say(`+ ${shellLine(takeWords(project, { unattended }))}`);
    taken = take();
  }
  if (!taken.ok) return stop(`factory's take of main: ${taken.error}`);
  say(movedWords(tracking, before));
  return { ok: true, moved: true, sha: tracking };
};
