// nbs-director full-check (spec docs/specs/CHK-full-checks.md, CHK-R4, CHK-D6): a session's full check, run as the loop runs
// its own: the project's fullCheckCommand, in a clean copy of HEAD, from the checkout or a worktree of it. A pass is
// recorded for that commit in the director's folder, where the loop reuses it at the delivery. On a task's branch that changes
// only documents, the light check, checkCommand, is what the loop runs and what runs here (CHK-D13).
// Exit: the command's own status (0 passed, 75 its environment failed); 1 when it was cut off, could not run, or left the
// copy at another commit; 2 when nothing ran (usage, settings, no project, another run in this checkout).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { CHECK_PASSES, checkPassPath, checkPassText } from "./lib/check-passes.mjs";
import { notedRun } from "./lib/check-runs.mjs";
import { cleanCopy, cleanCopyFolder, copyEnvironment, dropCleanCopy } from "./lib/clean-copy.mjs";
import { writeWhole } from "./lib/files.mjs";
import { checksHold } from "./lib/full-check.mjs";
import { git } from "./lib/git.mjs";
import { takeLock } from "./lib/lock.mjs";
import { parseSettings } from "./lib/settings.mjs";
import { checkNeeded } from "./lib/stack-read.mjs";

const USAGE = "usage: nbs-director full-check (no argument, in the project's checkout or a worktree of it)";
const HOUR_MS = 3_600_000;
// cleanCopy names its folder after this. The loop gives it a task id, which never holds a dot: the two never share one.
const COPY_NAME = "session.copy";

/** Nothing was checked: the reason is said, exit 2. */
class NothingRan extends Error {}

const gitOrStop = (...args) => {
  const result = git(process.cwd(), ...args);
  if (result.status !== 0) throw new NothingRan(result.err || `git ${args[0]} failed`);
  return result.out;
};

/** The director's folder of the project this checkout or worktree belongs to: ~/<project>/.git is their common folder. */
const directorFolder = () => {
  const project = basename(dirname(gitOrStop("rev-parse", "--path-format=absolute", "--git-common-dir")));
  const folder = join(homedir(), "director", project);
  if (!existsSync(folder)) throw new NothingRan(`no director's folder: ${folder}`);
  return folder;
};

const readSettings = (folder) => {
  const path = join(folder, "settings.json");
  const parsed = parseSettings(existsSync(path) ? readFileSync(path, "utf8") : undefined);
  if (!parsed.ok) throw new NothingRan(`${path}: ${parsed.error}`);
  const hold = checksHold(parsed.settings);
  if (hold) throw new NothingRan(hold.reason);
  return parsed.settings;
};

/** CHK-D13: the task's base, as the loop wrote it before the session; null outside a task, or when its file can't be read. */
const taskBase = (folder) => {
  try {
    const { base } = JSON.parse(readFileSync(join(folder, "tasks", `${process.env.DIRECTOR_TASK}.json`), "utf8"));
    return base ?? "main";
  } catch {
    return null;
  }
};

/** CHK-D13: the check this commit needs, as the loop judges it (checkNeeded); the full one when its base isn't known. */
const neededHere = (folder, checkout, commit, settings) => {
  const base = taskBase(folder);
  return base === null ? { level: "full", settings } : checkNeeded(checkout, settings, { base, commit });
};

/** The loop's own check has none of the session's DIRECTOR_* variables: neither has this one. */
const checkEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("DIRECTOR_")));

/** One run at a time in a checkout, until this process exits: a second one would replace the copy the first is checking. */
const lockCheckout = (checkout) => {
  const holder = takeLock(`${cleanCopyFolder(checkout, COPY_NAME)}.lock`);
  if (holder !== null) throw new NothingRan(`a full check already runs here${holder.pid === undefined ? "" : ` (pid ${holder.pid})`}: wait for its end`);
};

/**
 * The command run in a clean copy of the commit: { status, durationMs, moved, beside }; `moved`: the copy left the commit
 * meanwhile; `beside`: another full check ran at the same time.
 */
const runInCopy = (folder, checkout, commit, settings) => {
  const { fullCheckCommand, taskHours } = settings;
  const copy = cleanCopy(checkout, commit, COPY_NAME);
  if (copy.problem !== undefined) throw new Error(`the clean copy of ${commit.slice(0, 12)} could not be made: ${copy.problem}`);
  try {
    const startedAt = Date.now();
    // Rounded: Node refuses a time limit that is not a whole number of milliseconds (1.1 hours gives one).
    const env = { ...checkEnvironment(), ...copyEnvironment(settings, copy.path) };
    const { ran: result, beside } = notedRun(folder, settings, commit, () =>
      spawnSync("sh", ["-c", fullCheckCommand], { cwd: copy.path, stdio: ["ignore", "inherit", "inherit"], env, timeout: Math.round(taskHours * HOUR_MS) }));
    const cutOff = result.error?.message ?? result.signal;
    if (cutOff) console.error(`the full check was cut off: ${cutOff}`);
    // A command that ignores the time limit's signal may still exit 0; one that commits in its copy checked another commit.
    return { status: cutOff ? 1 : result.status, durationMs: Date.now() - startedAt, moved: git(copy.path, "rev-parse", "HEAD").out !== commit, beside };
  } finally {
    dropCleanCopy(checkout, copy.path);
  }
};

const main = (args) => {
  if (args.length > 0) throw new NothingRan(USAGE);
  const checkout = gitOrStop("rev-parse", "--show-toplevel");
  const folder = directorFolder();
  const projectSettings = readSettings(folder);
  const commit = gitOrStop("rev-parse", "--verify", "HEAD");
  const { level, settings } = neededHere(folder, checkout, commit, projectSettings);
  const name = level === "documents" ? "light check" : "full check";
  if (level === "documents") console.log("documents only: the light check is the one this branch needs");
  if (git(checkout, "status", "--porcelain").out) console.error("uncommitted changes here are not in what is checked: the last commit only");
  lockCheckout(checkout);
  const pass = join(folder, checkPassPath(commit));
  // An earlier pass of this commit ends here: the last run is the one that counts.
  rmSync(pass, { force: true });
  const { status, durationMs, moved, beside } = runInCopy(folder, checkout, commit, settings);
  // Again: another checkout at the same commit, under its own lock, may have recorded one meanwhile.
  if (status !== 0 || moved) rmSync(pass, { force: true });
  if (status !== 0) {
    console.error(`the ${name} failed (exit ${status}) at ${commit.slice(0, 12)}`);
    // DIR-D25: a pass alone on the same commit tells the loop that the VM can't run them together.
    if (beside) console.error("another full check ran beside this one: once it has ended, run it again on this commit before you change anything (give the other one a few minutes to end)");
    return status;
  }
  if (moved) {
    console.error(`the ${name} passed, but its copy is no longer at ${commit.slice(0, 12)}: not recorded`);
    return 1;
  }
  mkdirSync(join(folder, CHECK_PASSES), { recursive: true });
  writeWhole(folder, pass, checkPassText({ commit, command: settings.fullCheckCommand, at: new Date(), durationMs }));
  console.log(`the ${name} passed at ${commit.slice(0, 12)}: recorded for the loop`);
  return 0;
};

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`nbs-director full-check: ${error.message}`);
  process.exitCode = error instanceof NothingRan ? 2 : 1;
}
