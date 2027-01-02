#!/usr/bin/env node
// director-loop [--dry-run] [--once] [project] (spec docs/specs/DIR-director.md, DIR-S2a): sequences the director's
// tasks, one headless claude session each, within the quota gate (director-gate). Each step: commit what changed in
// the director's folder from outside (DIR-R12); end the running attempt when its session is gone, past its time or a
// stop is requested (DIR-R11); with nothing running, take the next roadmap item (DIR-R4, R14, R15) and, on the gate's
// go, start its session. A done branch is pushed to the mailbox (DIR-Q6). Exit 0; 2 for usage, a bad roadmap or
// settings, or an unexpected error. --dry-run says the step it would take and changes nothing.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { format, parseArgs } from "node:util";
import { CHECK_PASSES, checkPassPath, commandHash, isCheckPassName, PASS_LIFETIME_MS, reusablePassTime, reuseNote } from "./lib/check-passes.mjs";
import { buildersAllowed, BUILDERS_PROOF, buildersText, parseProofs, parseRequest, PROOF_NUMBERS, PROOF_REQUEST, proofRecord, proofText, provenSince, withdrawnProof, withProof } from "./lib/builders-proof.mjs";
import { contendedFailure, isRunName, notedRun, readRuns } from "./lib/check-runs.mjs";
import { cleanCopy, composeProjectOf, copyEnvironment, dropCleanCopy, restoreCopy } from "./lib/clean-copy.mjs";
import { readIfPresent, readTasks, writeWhole } from "./lib/files.mjs";
import { takeLock } from "./lib/lock.mjs";
import { bootId, groupAlive, identityOf, readStat, signalGroup, sleep } from "./lib/proc.mjs";
import { git, GIT_ENV, GIT_TIMEOUT_MS } from "./lib/git.mjs";
import { contains, mergedNow, mergedTasks, SIDE_EFFECT_FREE_FETCH } from "./lib/merged.mjs";
import { sessionRunning } from "./lib/process.mjs";
import { ALLOWED_STATUSES, lastRateLimitStatus } from "./lib/quota.mjs";
import { parseRoadmap } from "./lib/roadmap.mjs";
import { countUnreviewed, fillDecision, mergeFill, roadmapDone } from "./lib/fill.mjs";
import { lastCommitProblem, reviewCopyPath, reviewDocumentOf, reviewDocumentProblems, withStackLine } from "./lib/review.mjs";
import { checksRecord, checksRecordPath, checksRecordText } from "./lib/checks-record.mjs";
import { buildCacheFlag, cleanupCommands, cleanupDue, cleanupLine, diskHold, DOCKER_TIMEOUT_MS, freeBytesOf as freeBytesMeasured, freeBytesOverride, plainCount } from "./lib/disk.mjs";
import { claudeFlags, parseSettings } from "./lib/settings.mjs";
import { parseStatus } from "./lib/status.mjs";
import { belowFailsNote, checksHold, failedTwiceNote, flakyNote, fullCheckAdvice, fullCheckVerdict, lastCheckText, logTail, reviewCopyLine, runsAgain, throughNote, UNCHECKED, UNCHECKED_NOTE, unsetVerdict } from "./lib/full-check.mjs";
import { generalReviewLine, generalReviewText, generalReviewVerdict } from "./lib/general-review.mjs";
import { retryReviewText, reviewMissingVerdict } from "./lib/review-ran.mjs";
import { documentsNote } from "./lib/documents.mjs";
import { foldAdvice, wipCommits, wipMessage } from "./lib/work-in-progress.mjs";
import { checkFailure, endAttempt, judgeAttempt, startAttempt } from "./lib/tasks.mjs";
import { nextTurn, stackLine } from "./lib/turns.mjs";
import { olderApprovals, parseApprovedSpecs, parseNameStatus, sameSpecForASlice, specStatus, specWaits } from "./lib/stack.mjs";
import { baseVerdict, codeBranches, coveredBy, stackPlan, stackToCheck, stackWaits } from "./lib/stack-check.mjs";
import { checkNeeded, correctionsFolder, fetchedTips, followDueIn, pendingCorrections, readChecksRecord, readStacks, readSuiteRecord, readSuiteView } from "./lib/stack-read.mjs";
import { baseMergeSubject, conflictText, followBase, followed, followOrder, isPushRefused, listed, mergedBase, mergeTreeVerdict, notFollowing, workTipOf } from "./lib/follow.mjs";
import { mustLeaveBranch, unmergedCount, unmergedHold } from "./lib/delivered.mjs";
import { tasksBelow } from "./lib/stack-walk.mjs";
import { branchFate, isRetired, retired, worktreeFate } from "./lib/retire.mjs";
import { correctionEnded, correctionMoved, correctionPrompt, correctionRechecked, correctionsDue, nextCorrection, nextRunnable, parseCorrectionName, stuckCorrections, withCorrectionsHeld } from "./lib/corrections.mjs";
import { pausedCorrectionWait, PAUSE_REQUEST, pausedReason, pauseLine, pauseTime } from "./lib/pause.mjs";
import { isBlockedByCheck, nextRecheck, recheckEnded, recheckedNote } from "./lib/recheck.mjs";
import { finishesFirstReason, interruptedItems, judgeResumed, logsJudgedTogether, resumableSession, resumePrompt, sessionIdOf } from "./lib/interruptions.mjs";
import { impactAnswerName, impactEnded, impactProblem, impactPrompt, impactStarted, impactsDue, judgeImpact, nextImpact, propagationRecorded, stuckImpactEnded, stuckImpacts } from "./lib/impact.mjs";
import { branchChanges, branchChangeText, isUpkeepDue, judgeUpkeep, nextUpkeep, resultProblem, upkeepAnswerName, upkeepDue, upkeepEnded, upkeepPrompt, upkeepStarted, upkeepStatus, wasShortTried } from "./lib/upkeep.mjs";
import { FULL_CHECK_FIRST, nextEntry, parseQueue, queueAfter, RETRY_MS, runEnd, runTimeLeft, suiteFaults, SUITE_QUEUE, suiteRecordPath, suiteRecords, SUITES, suiteStatus, suiteVerdict, verdictText, wantedSuites, suiteNotNeeded } from "./lib/suite.mjs";
import { askedEntries, askedNext, askedSuites, parseSuiteRequest, requestTarget, SUITE_REQUEST, withAsked } from "./lib/suite-request.mjs";
import { isCorrectionOf, isSuiteCorrection, nextOnFault, suiteCorrectionName, suiteCorrectionsMade, suiteCorrectionText } from "./lib/suite-correction.mjs";
import { isSuiteRunAlive, readSuiteRunEnd, startSuiteRun, stopSuiteRun, SUITE_ANSWER } from "./lib/suite-run.mjs";
import { isSmallConflict, leftMarkers, readConflict, shortUpkeepPrompt, unmergedFiles } from "./lib/small-conflict.mjs";

const USAGE = "usage: director-loop [--dry-run] [--once] [project]";
const GATE = join(dirname(fileURLToPath(import.meta.url)), "director-gate.mjs");
const WATCHED_CHECK = join(dirname(fileURLToPath(import.meta.url)), "director-watched-check.mjs");
const CHECKS_AT_ONCE = join(dirname(fileURLToPath(import.meta.url)), "director-checks-at-once.mjs");
// DIR-D25: how long a full check that failed beside another waits to run again alone.
const ALONE_WAIT_MS = 30 * 60_000;
// DIRECTOR_TEST_STEP_PAUSE_MS: a test's shorter pause between steps (a plain number of milliseconds).
const STEP_PAUSE_MS = plainCount(process.env.DIRECTOR_TEST_STEP_PAUSE_MS) ?? 60_000;
const STOP_GRACE_MS = 60_000;
const HOUR_MS = 3_600_000;
const SKILL = "~/.claude/skills/director/SKILL.md";
// DIR-R7: the rules of a task session, read first (DIR-D17).
const TASK_RULES = "~/.claude/skills/director/TASK.md";
// FLW-R9: the rules of a correction session.
const CORRECTION_RULES = "~/.claude/skills/director/CORRECTION.md";

class UsageError extends Error {}

const parseArguments = (args) => {
  try {
    const options = { "dry-run": { type: "boolean", default: false }, once: { type: "boolean", default: false } };
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options });
    if (positionals.length > 1) throw new UsageError(USAGE);
    return { dryRun: values["dry-run"], once: values.once, project: positionals[0] };
  } catch (error) {
    throw new UsageError(error instanceof UsageError ? error.message : `${error.message}\n${USAGE}`);
  }
};

/**
 * DIR-R8, DIR-D23: the task's review document, { path, text, problem }: its text ("" when there is none, null when git
 * can't read it) and what is wrong with it, or null: the branch must add one (relative to the mailbox's main as last fetched),
 * a kit report named for the task, with its title, header and every section's text.
 */
const readReviewDocument = (checkout, task) => {
  const added = git(checkout, "diff", "--name-only", "--no-renames", "--diff-filter=A", "origin/main...HEAD", "--", "docs/reports/");
  // A git failure is said as such (not as a missing document), so the retry isn't sent to write one.
  if (added.status !== 0) return { text: null, problem: `can't list what ${task.branch} adds (git): ${added.err}` };
  const path = reviewDocumentOf(added.out.split("\n").filter(Boolean), task.id);
  if (path === null) return { text: "", problem: `no review document: ${task.branch} adds no docs/reports/<YYYY-MM-DD-HHMMZ>_none_${task.id}.md (or <CODE>/S<n>_<that>.md)` };
  const shown = git(checkout, "show", `HEAD:${path}`);
  if (shown.status !== 0) return { text: null, problem: `can't read ${path} (git): ${shown.err}` };
  const problems = reviewDocumentProblems(shown.out, path);
  return { path, text: shown.out, problem: problems.length ? `no review document: ${path}: ${problems.join(", ")}` : null };
};

/**
 * ROL-R2: whether a commit is a merge as the loop makes them: a base of the mailbox into the task's branch, in the
 * loop's words, holding exactly what git merges by itself.
 */
const isBaseMerge = (checkout, branch, { subject, tree, parents }) => {
  const base = mergedBase(subject, branch);
  if (base === null || parents.length !== 2) return false;
  // main too: a base merged since may be gone from the mailbox.
  if (![`origin/${base}`, "origin/main"].some((ref) => contains(checkout, parents[1], ref))) return false;
  const merged = git(checkout, "merge-tree", "--write-tree", "--no-messages", ...parents);
  return merged.status === 0 && merged.out === tree;
};

/** One commit read: { commit, tree, parents, subject }, or { problem } when git can't. */
const readCommit = (checkout, ref) => {
  const shown = git(checkout, "show", "-s", "--format=%H%n%T%n%P%n%s", ref);
  if (shown.status !== 0) return { problem: shown.err };
  const [commit, tree, parents, subject] = shown.out.split("\n");
  return { commit, tree, parents: parents.split(" ").filter(Boolean), subject: subject ?? "" };
};

/**
 * ROL-R2: the last commit the session left, from `ref` down, the loop's merges on top skipped (made before a retry,
 * FLW-R3): { commit, subject }, or { problem } when git can't read it.
 */
const lastSessionCommit = (checkout, branch, ref) => {
  const read = readCommit(checkout, ref);
  if (read.problem !== undefined) return read;
  return isBaseMerge(checkout, branch, read) ? lastSessionCommit(checkout, branch, read.parents[0]) : read;
};

/** ROL-R7, FLW-R4: whether `tip` is `from` with nothing on top but the loop's merges of the task's base, or of main: another branch's work was merged by hand. */
const onlyBaseMerges = (checkout, task, from, tip) => {
  if (tip === from) return true;
  const read = readCommit(checkout, tip);
  const isOwn = read.problem === undefined && [task.base ?? "main", "main"].includes(mergedBase(read.subject, task.branch)) && isBaseMerge(checkout, task.branch, read);
  return isOwn && onlyBaseMerges(checkout, task, from, read.parents[0]);
};

/** ROL-R2: why the last commit of the task's branch isn't its report (lastCommitProblem), or null. */
const readLastCommit = (checkout, task, reportPath) => {
  const unread = (err) => `can't read the last commit of ${task.branch} (git): ${err}`;
  const last = lastSessionCommit(checkout, task.branch, `refs/heads/${task.branch}`);
  if (last.problem !== undefined) return unread(last.problem);
  const changed = git(checkout, "diff", "--name-only", "--no-renames", "-z", `${last.commit}^1`, last.commit);
  if (changed.status !== 0) return unread(changed.err);
  return lastCommitProblem({ subject: last.subject, changedPaths: changed.out.split("\0").filter(Boolean), reportPath, branch: task.branch, id: task.id });
};

/**
 * DSK-Q7: a write that may fail on a full disk: true when done, else the error is said (its first line) and false:
 * never a throw, so the loop keeps running.
 */
const tryWrite = (what, write) => {
  try {
    write();
    return true;
  } catch (error) {
    console.log(`${what} could not be written: ${String(error.message ?? error).split("\n")[0]}`);
    return false;
  }
};

/**
 * REV-R2, R3: after a push, what the host reads in the director's folder: the branch's review document copied to
 * reviews/<id>.md, and the checks record of the pushed tip. Returns the task's new fields: tip, base (the branch its
 * attempt started on, REV-S3; main for a task started before), and recordError when they couldn't be written. The push is done by then: a failure here
 * never undoes it nor fails the task (review: a throw would restart the loop and run the check again, every minute).
 */
// `level`: the check that passed on the tip (CHK-R6): "full" for a task's, an upkeep's, an impact's or a re-check's push (CHK-R1, R7, ROL-R7),
// "light" for a refresh's or a short upkeep's (CHK-D9), "documents" for any of them on documents only (CHK-D13). `recordExtras`: what else to record of the check, { note, log } (runFullCheck's, or a reused pass's note).
const recordPush = (paths, task, settings, checkout, tip, level, recordExtras) => {
  const extras = level === "documents" ? { ...recordExtras, note: documentsNote(recordExtras?.note) } : recordExtras;
  try {
    writeRecords(paths, task, level === "full" ? settings.fullCheckCommand : settings.checkCommand, level, checkout, tip, extras);
    return { tip, base: task.base ?? "main", recordError: undefined };
  } catch (error) {
    const recordError = `the review copy or the checks record not written: ${String(error.message ?? error).split("\n")[0]}`;
    console.log(`${task.id}: pushed, but ${recordError}: the host won't prepare its review until a later push writes them`);
    return { tip, base: task.base ?? "main", recordError };
  }
};

const writeRecords = (paths, task, command, level, checkout, tip, recordExtras) => {
  writeReviewCopy(paths, task, checkout, tip, recordExtras?.note);
  writeChecksRecord(paths, task, { sha: tip, checkCommand: command, level, ...recordExtras });
};

/** CHK-D7: where a run of the task's checks is logged, next to its last session's log: a second run's has a file of its own. */
const checkLogPath = (paths, task, run = 1) => join(paths.sessions, `${task.attempts.at(-1).session}.check${run === 1 ? "" : `.${run}`}.log`);

/** PRM-R5, CHK-R6: the branch's checks record, written whole; `fields` are checksRecord's (sha, checkCommand, level, result, note, log: the check log by default). */
const writeChecksRecord = (paths, task, fields) => {
  const record = join(paths.folder, checksRecordPath(task.branch));
  mkdirSync(dirname(record), { recursive: true });
  writeWhole(paths.folder, record, checksRecordText(checksRecord({ log: checkLogPath(paths, task), ...fields, at: new Date() })));
};

/** REV-R2, REV-D11: the branch's review document at `tip`, copied to reviews/<id>.md with its stack line, then the general review's (CUT-R6, `task.generalReview`) and the check's, flaky or run again (CHK-D7, ROL-R7, from `note`). */
const writeReviewCopy = (paths, task, checkout, tip, note) => {
  const added = mustGit(checkout, "diff", "--name-only", "--no-renames", "--diff-filter=A", `origin/main...${tip}`, "--", "docs/reports/");
  const document = reviewDocumentOf(added.split("\n").filter(Boolean), task.id);
  const copy = join(paths.folder, reviewCopyPath(task.id));
  mkdirSync(dirname(copy), { recursive: true });
  // Its bytes as the branch holds them (git() trims what it reads).
  const shown = spawnSync("git", ["show", `${tip}:${document}`], { cwd: checkout, env: GIT_ENV, timeout: GIT_TIMEOUT_MS, maxBuffer: 16 * 1024 ** 2 });
  if (shown.status !== 0) throw new Error(`git show ${tip}:${document} in ${checkout}: ${String(shown.stderr).trim()}`);
  const lines = [task.stack && stackLine(task.stack, task.base ?? "main"), generalReviewLine(task.generalReview), reviewCopyLine(note)].filter(Boolean);
  writeWhole(paths.folder, copy, lines.length > 0 ? withStackLine(shown.stdout.toString("utf8"), lines.join("\n\n")) : shown.stdout);
};

/** The project named, or the only folder of ~/director (like director-gate). */
const chooseProject = (named, home) => {
  if (named !== undefined) {
    if (!/^[A-Za-z0-9_-]+$/.test(named)) throw new UsageError(`not a project name: ${named} (letters, digits, - and _ only)`);
    return named;
  }
  const folder = join(home, "director");
  const projects = existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()) : [];
  if (projects.length !== 1) throw new UsageError(`several or no projects in ~/director: say which one: ${USAGE}`);
  return projects[0].name;
};

const stamp = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\.(\d+)Z$/, ".$1Z");

const mustGit = (cwd, ...args) => {
  const result = git(cwd, ...args);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} in ${cwd}: ${result.err}`);
  return result.out;
};

// .nbs-* files are nbs's, never committed (CMD-R12).
const NOT_NBS = ":(exclude).nbs-*";
// DIR-S4: the fill's state and answer are the loop's scratch, never committed.
const NOT_FILL = ":(exclude)fill";
// CHK-D6: so are the full check's passes, which live a day.
const NOT_PASSES = `:(exclude)${CHECK_PASSES}`;

/** DIR-R12, VM-R14: commits the folder's changes with this message, when it is a git repo and anything changed. */
// `always`: committed even with nothing staged (S4: a fill's end is recorded in the folder's history either way).
const commitFolder = (folder, message, paths = ["."], { always = false } = {}) => {
  if (git(folder, "rev-parse", "--git-dir").status !== 0) return;
  // The excludes only with the whole folder: with named paths all in one subfolder, git add drops them without a word.
  const named = paths.includes(".") ? [...paths, NOT_NBS, NOT_FILL, NOT_PASSES] : paths.map((path) => `:(literal)${path}`);
  if (paths.length > 0) mustGit(folder, "add", "-A", "--", ...named);
  if (git(folder, "diff", "--cached", "--quiet").status !== 0) mustGit(folder, "commit", "-q", "-m", message);
  else if (always) mustGit(folder, "commit", "-q", "--allow-empty", "-m", message);
};

/** DIR-R12: the paths changed from outside: anything but the loop's own (tasks/, status.json, reviews/, checks/, suites/ and the big tests' queue, the builders' proofs) and nbs's files. */
const outsideChanges = (folder) => {
  if (git(folder, "rev-parse", "--git-dir").status !== 0) return [];
  const listed = spawnSync("git", ["status", "--porcelain", "-z", "--untracked-files=all", "--", ".", NOT_NBS, NOT_FILL, NOT_PASSES, ":(exclude)tasks", ":(exclude)status.json", ":(exclude)reviews", ":(exclude)checks", `:(exclude)${SUITES}`, `:(exclude)${SUITE_QUEUE}`, `:(exclude)${BUILDERS_PROOF}`], { cwd: folder, encoding: "utf8", env: GIT_ENV }).stdout ?? "";
  // -z: "XY path" entries ended by NUL; a rename adds its old path as the next entry (also changed from outside).
  return listed.split("\0").filter(Boolean).map((entry) => (/^[ MADRCU?!]{2} /.test(entry) ? entry.slice(3) : entry));
};

const writeTask = (tasksFolder, task) => {
  mkdirSync(tasksFolder, { recursive: true });
  const path = join(tasksFolder, `${task.id}.json`);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(task, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
};

/** DIR-R11: whether the attempt's session still runs: the same process (boot, start time), never a reused pid. */
const sessionAlive = (attempt) => sessionRunning(attempt, { leader: readStat(attempt.pid), groupAlive: groupAlive(attempt.pid), bootId: bootId() });

/** DIR-R11: the session's own quota event said the subscription refused it (a warning still allows). */
const quotaRefused = (sessionPath) => {
  const status = existsSync(sessionPath) ? lastRateLimitStatus(readFileSync(sessionPath, "utf8")) : undefined;
  return status !== undefined && !ALLOWED_STATUSES.has(status);
};

// REV-R6: what was last said of approved-specs: said again only when it changes.
let approvalsSaid = "";

/** REV-R6: the approvals of the director's folder's approved-specs; a malformed line, or the file unreadable, is said. */
const readApprovals = (paths) => {
  const { approvals, malformed, unreadable } = (() => {
    try {
      return parseApprovedSpecs(readIfPresent(join(paths.folder, "approved-specs")));
    } catch (error) {
      return { approvals: [], malformed: [], unreadable: error.message };
    }
  })();
  const said = [
    ...(unreadable ? [`approved-specs can't be read, no spec counts as approved: ${unreadable}`] : []),
    ...malformed.map(({ number, text }) => `approved-specs: line ${number} ignored, not "<blob id> <path of a spec>": ${JSON.stringify(text.slice(0, 200))}`),
  ].join("\n");
  if (said && said !== approvalsSaid) console.log(said);
  approvalsSaid = said;
  return approvals;
};

/**
 * REV-R6, REV-D14: whether a spec at a branch's tip is an approved version (isApproved of specWaits): its blob is an
 * approved one. On a branch that changes something outside docs/ (a slice, not the spec's own branch), what each slice
 * updates in its spec makes no new version.
 */
const approvedAt = (checkout, branch, approvals) => (path) => {
  const blobs = approvals.filter((approval) => approval.path === path).map((approval) => approval.blob);
  if (blobs.length === 0) return false;
  const tip = git(checkout, "rev-parse", "--verify", "-q", `origin/${branch}:${path}`);
  if (tip.status !== 0) return false;
  if (blobs.includes(tip.out)) return true;
  const isSlice = git(checkout, "diff", "--quiet", `origin/main...origin/${branch}`, "--", ".", ":(exclude)docs").status === 1;
  if (!isSlice) return false;
  const slice = git(checkout, "cat-file", "blob", tip.out);
  return slice.status === 0 && blobs.some((blob) => {
    const approved = git(checkout, "cat-file", "blob", blob);
    return approved.status === 0 && sameSpecForASlice(approved.out, slice.out);
  });
};

/**
 * REV-R6: among the done, unmerged tasks, those whose branch is a spec waiting for approval (it adds a spec, or changes
 * one at draft on the mailbox's main, and the user didn't approve that version): `waiting`, their ids, never a base;
 * `older`, their specs approved at an older version, for the status file. A branch git can't read counts as waiting
 * (the cautious side).
 */
const specsWaiting = (checkout, tasks, merged, approvals) => {
  const found = Object.values(tasks)
    .filter((task) => task.state === "done" && !merged.has(task.id))
    .map((task) => {
      const changed = git(checkout, "diff", "--name-status", "-M", `origin/main...origin/${task.branch}`, "--", "docs/specs/");
      if (changed.status !== 0) return { task, waits: true, older: [] };
      const changes = parseNameStatus(changed.out);
      const statusOnMain = (path) => {
        const shown = git(checkout, "show", `origin/main:${path}`);
        return shown.status === 0 ? specStatus(shown.out) : undefined;
      };
      const isApproved = approvedAt(checkout, task.branch, approvals);
      const waits = specWaits(changes, statusOnMain, isApproved);
      return { task, waits, older: waits ? olderApprovals(changes, statusOnMain, isApproved, approvals) : [] };
    });
  return {
    waiting: new Set(found.filter(({ waits }) => waits).map(({ task }) => task.id)),
    older: found.flatMap(({ task, older }) => older.map((path) => ({ branch: task.branch, path, approval: "approved at an older version" }))),
  };
};

/**
 * DIR-R11, CMD-R12: SIGINT to the session's process group, SIGTERM after the grace time, SIGKILL 10 s later. Only the
 * group the session leads (checked first), never a bare pid. A group still alive after that is an error: the
 * attempt is left running rather than ended under a session still writing in the checkout.
 */
const interrupt = (attempt) => {
  const pgid = attempt.pid;
  // sessionAlive checked it is ours: its leader (leading its group), or its group outliving the leader.
  const leader = readStat(pgid);
  if (leader !== null && leader.state !== "Z" && leader.pgrp !== pgid) throw new Error(`the session ${pgid} doesn't lead its process group: not signalled`);
  const signal = (name) => {
    try {
      process.kill(-pgid, name);
    } catch {}
  };
  const waitGone = (ms) => {
    const deadline = Date.now() + ms;
    while (groupAlive(pgid) && Date.now() < deadline) sleep(200);
    return !groupAlive(pgid);
  };
  signal("SIGINT");
  if (waitGone(STOP_GRACE_MS)) return;
  signal("SIGTERM");
  if (waitGone(10_000)) return;
  signal("SIGKILL");
  if (!waitGone(5_000)) throw new Error(`the session's process group ${pgid} is still alive after SIGKILL: the attempt stays running`);
};

/**
 * DIR-R11: what the session left uncommitted, committed on the task's branch, so the checkout is clean again.
 * DSK-R3: returns null when done, else the git error of the step that failed (a full disk, a lock): never a throw, so
 * the loop keeps running; the work stays where it is, never reset or deleted.
 */
// DIR-S5 (review): a merge the session left with conflicts unresolved is aborted, never committed with its markers:
// the next attempt meets the conflict again and is told of it. A merge it resolved is committed as the merge.
const commitLeftovers = (checkout, task, result) => {
  const merging = git(checkout, "rev-parse", "-q", "--verify", "MERGE_HEAD").status === 0;
  if (merging && git(checkout, "diff", "--name-only", "--diff-filter=U").out) {
    const aborted = git(checkout, "merge", "--abort");
    if (aborted.status !== 0) return `git merge in ${checkout}: ${aborted.err.split("\n").filter(Boolean).slice(-3).join(" ") || `exit ${aborted.status}`}`;
    console.log(`${task.id}: its session left a merge with unresolved conflicts: aborted`);
  }
  if (!git(checkout, "status", "--porcelain").out) return null;
  // DSK-Q4: --no-verify, the director's rescue commit: a project's pre-commit and commit-msg hooks don't refuse it (the checks run before the push).
  // git still runs prepare-commit-msg: a refusal there is returned like any other error (DSK-R3).
  const steps = [
    ...(git(checkout, "branch", "--show-current").out !== task.branch ? [["switch", "-q", task.branch]] : []),
    ["add", "-A"],
    ["commit", "-q", "--no-verify", "-m", wipMessage(task.id, result)],
  ];
  for (const gitArgs of steps) {
    const run = git(checkout, ...gitArgs);
    if (run.status !== 0) return `git ${gitArgs[0]} in ${checkout}: ${run.err.split("\n").filter(Boolean).slice(-3).join(" ") || `exit ${run.status}`}`;
  }
  return null;
};

/**
 * DSK-R3, DSK-Q3: the end-of-attempt commit failed: the task is blocked, its question naming the git error; the work
 * stays uncommitted in its checkout or worktree (kept, never removed), which holds the next start (uncommitted changes).
 */
const blockOnCommitFailure = (paths, task, attempt, commitError) => {
  const where = attempt.checkout ?? paths.checkout;
  const reason = `the end-of-attempt commit failed: ${commitError}`;
  const blocked = endAttempt(task, { now: new Date(), result: "blocked", reason, question: `The loop could not commit what the session left in ${where} (${commitError}). The work is still there, uncommitted. What should change (free space, a hook, a lock) before the task is tried again?` }, 0);
  saveEnd(paths, { ended: blocked });
  console.log(`${task.id}: attempt ${blocked.attempts.length} blocked: ${reason}; the work stays in ${where}`);
  return blocked;
};

/**
 * DIR-R8, FLW-Q3: the check command on what the checkout has: null when it passes (or there is none), else why not.
 * Its output goes next to the task's last session's (a raw log, appended), never into memory; bounded by taskHours.
 */
const runCheck = (paths, task, settings, checkout) => {
  if (settings.checkCommand === null) return null;
  const log = openSync(checkLogPath(paths, task), "a");
  const check = spawnSync("sh", ["-c", settings.checkCommand], { cwd: checkout, stdio: ["ignore", log, log], timeout: settings.taskHours * HOUR_MS });
  closeSync(log);
  return checkFailure(check, settings.checkCommand);
};

// The time limit rounded: Node refuses one that is not a whole number of milliseconds.
/**
 * One run of the full check of `tip` in its copy, its output appended to `log`: spawnSync's result, the tail of what this
 * run wrote, and whether another full check ran `beside` it (DIR-D25). `watch` ({ checkout, tips }, CHK-D8): the run is
 * ended once main holds one of these tips, `merged` then said.
 */
const runInCopy = (paths, settings, { copyPath, tip, log, watch }) => {
  const { fullCheckCommand, taskHours } = settings;
  const env = { ...process.env, ...copyEnvironment(settings, copyPath) };
  const output = openSync(log, "a");
  try {
    const from = fstatSync(output).size;
    const timeout = Math.round(taskHours * HOUR_MS);
    const { ran: result, beside } = notedRun(paths.folder, settings, tip, () =>
      watch
        ? runWatched({ command: fullCheckCommand, timeoutMs: timeout, ...watch }, copyPath, output, env)
        : spawnSync("sh", ["-c", fullCheckCommand], { cwd: copyPath, stdio: ["ignore", output, output], timeout, env }));
    return { result, log, tail: logTail(readFrom(log, from)), beside };
  } finally {
    closeSync(output);
  }
};

/**
 * CHK-D8: a command run through director-watched-check: spawnSync's result, with `merged` when its branch's merge ended
 * it, or `unwatched` when the watcher itself died: that says nothing of the code, and what it had started is ended.
 */
const runWatched = (watched, cwd, output, env) => {
  const watcher = spawnSync(process.execPath, [WATCHED_CHECK, JSON.stringify(watched)], { cwd, env, stdio: ["ignore", output, output, "pipe"], encoding: "utf8" });
  const [started, ended] = (watcher.output?.[3] ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  if (ended === undefined) {
    if (started !== undefined && groupAlive(started.group)) process.kill(-started.group, "SIGKILL");
    return { status: null, signal: watcher.signal, unwatched: watcher.error?.message ?? `its watcher ended without an answer (${watcher.signal ?? `exit ${watcher.status}`})` };
  }
  const { status, signal, timedOut, merged } = ended;
  // As spawnSync says a time limit.
  return { status: timedOut ? null : status, signal, merged, ...(timedOut ? { error: Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }) } : {}) };
};

/** CHK-D8: the end of a watched run that judged nothing: { merged } or, no verdict on the code, { failure }; null for any other. */
const cutShort = ({ merged, unwatched }) => {
  if (merged) return { merged };
  return unwatched ? { failure: { result: "failed", reason: `the full check could not be run: ${unwatched}` } } : null;
};

/** DIR-D25: waits until no other full check runs, ALONE_WAIT_MS at most, or until a stop is requested. */
const waitAlone = (paths, task) => {
  const isOtherRunning = () => readRuns(paths.folder).some((run) => run.endedAt === undefined && run.pid !== process.pid);
  if (!isOtherRunning()) return;
  console.log(`${task.id}: another full check runs: the second run waits for its end, ${ALONE_WAIT_MS / 60_000} minutes at most`);
  for (const deadline = Date.now() + ALONE_WAIT_MS; isOtherRunning() && Date.now() < deadline && !existsSync(join(paths.folder, ".nbs-stop-requested")); ) sleep(1000);
};

/**
 * CHK-R1, R4, R5: the full check command in a clean copy of `tip`: { failure, recordExtras }. `failure`: null when it passes, else
 * the attempt's end (failed with its tail for the retry, or blocked on exit 75). CHK-D7: a failed run is followed by one
 * more in the same copy, never a third; `recordExtras` ({ note, log }) then says so for the records. Never throws: a copy or a log
 * that can't be made or written (disk full) fails the attempt. `watch` (CHK-D8, runInCopy's): a check its branch's merge
 * ended gives { merged: true } instead. `name`: what the command is called, when it is the light check (CHK-D13).
 */
const runFullCheck = (paths, task, settings, checkout, tip, { watch, name = "full check" } = {}) => {
  const command = settings.fullCheckCommand;
  if (command === null) return { failure: unsetVerdict() };
  // CHK-R4: the check runs in a fresh worktree of the tip, removed after, pass or fail.
  const copy = cleanCopy(checkout, tip, task.id);
  if (copy.problem !== undefined) return { failure: { result: "failed", reason: `the clean copy of ${tip.slice(0, 12)} for the ${name} could not be made: ${copy.problem}` } };
  try {
    const first = runInCopy(paths, settings, { copyPath: copy.path, tip, log: checkLogPath(paths, task), watch });
    const cutFirst = cutShort(first.result);
    if (cutFirst !== null) return cutFirst;
    const firstFailure = fullCheckVerdict({ ...first, command, name });
    if (settings.fullCheckRuns === 1 || !runsAgain(first.result)) return { failure: firstFailure };
    // CHK-R4: what is pushed is the tip: a second run never passes on what the first changed.
    const problem = restoreCopy(copy.path, tip);
    console.log(`${task.id}: ${firstFailure.reason}: ${problem === null ? "run once more" : `no second run: ${problem}`}`);
    if (problem !== null) return { failure: firstFailure };
    if (first.beside) waitAlone(paths, task);
    const second = runInCopy(paths, settings, { copyPath: copy.path, tip, log: checkLogPath(paths, task, 2), watch });
    const cutSecond = cutShort(second.result);
    if (cutSecond !== null) return cutSecond;
    const failure = fullCheckVerdict({ ...second, command, name, firstLog: first.log });
    const note = failure === null ? flakyNote(first.log, name) : failedTwiceNote(first.log, second.log, name);
    console.log(`${task.id}: ${note}`);
    return { failure, recordExtras: { note, log: second.log } };
  } catch (error) {
    return { failure: { result: "failed", reason: `the ${name} could not be run: ${error.message}` } };
  } finally {
    dropCleanCopy(checkout, copy.path);
  }
};

/** The end of a file from `from` (its last 64 KiB at most), as text; "" when it can't be read. */
const readFrom = (path, from) => {
  try {
    const fd = openSync(path, "r");
    try {
      const size = fstatSync(fd).size;
      const start = Math.max(from, size - 65_536);
      const buffer = Buffer.alloc(size - start);
      readSync(fd, buffer, 0, buffer.length, start);
      return buffer.toString("utf8");
    } finally {
      closeSync(fd);
    }
  } catch {
    return "";
  }
};

/**
 * CHK-D6: when a session's helper recorded a pass of the full check for exactly this tip and this command, less than a
 * day ago; null when there is none to reuse (a file that can't be read included), or the setting turns it off.
 */
const passTimeOf = (paths, { fullCheckCommand, reuseFullCheck }, tip) => {
  if (!reuseFullCheck || fullCheckCommand === null) return null;
  try {
    return reusablePassTime(readIfPresent(join(paths.folder, checkPassPath(tip))), { commit: tip, command: fullCheckCommand, now: new Date() });
  } catch {
    return null;
  }
};

/** CHK-D6, DIR-D25: the passes too old to be reused removed, and the runs' notes as old, by their files' age (one may be unreadable). Never throws. */
const dropOldPasses = (paths) => {
  const passes = join(paths.folder, CHECK_PASSES);
  try {
    if (!existsSync(passes)) return;
    const old = readdirSync(passes).filter((name) => isCheckPassName(name) || isRunName(name)).map((name) => join(passes, name)).filter((path) => Date.now() - statSync(path).mtimeMs >= PASS_LIFETIME_MS);
    for (const path of old) rmSync(path, { force: true });
  } catch (error) {
    console.log(`old passes of the full check are kept in ${passes}: ${error.message}`);
  }
};

/** CHK-D6: the note of the pass reused for the tip, said in the loop's log and the check's; undefined when the check must run. */
const reusedPassNote = (paths, task, settings, tip) => {
  const passTime = passTimeOf(paths, settings, tip);
  if (passTime === null) return undefined;
  const note = reuseNote(passTime);
  console.log(`${task.id}: ${note} (${tip.slice(0, 12)})`);
  tryWrite(`${task.id}: its check log`, () => appendFileSync(checkLogPath(paths, task), `${note}\n`));
  return note;
};

/**
 * What a done session left out, before any check or push, as generalReviewVerdict says it: its review document (DIR-R8),
 * the agents its own log shows, with those of the attempts whose session it went on in (CHK-R9, ROL-R16), that document
 * as its last commit (ROL-R2), and the general review its prompt gave a command for (CUT-R6). The agents and the last
 * commit are told together, so one retry can mend both.
 */
const judgeReviews = (paths, task, checkout) => {
  const { path, text: documentText, problem } = readReviewDocument(checkout, task);
  const { generalReviewCommand, correction } = task.attempts.at(-1);
  const logText = logsJudgedTogether(task.attempts)
    .map((session) => readIfPresent(join(paths.sessions, session)) ?? "")
    .join("\n");
  // The agents first: refusedFor (review-ran.mjs) knows their refusal by the reason's start. A correction isn't judged by
  // its last commit until ROL-S12, nor the answer to a blocked task never delivered (FLW-R10), a correction too, until ROL-S13.
  const reasons = problem === null ? [reviewMissingVerdict(logText)?.reason, correction ? null : readLastCommit(checkout, task, path)].filter(Boolean) : [problem];
  const failure = reasons.length > 0 ? { result: "failed", reason: reasons.join("; ") } : null;
  return generalReviewVerdict({ command: generalReviewCommand ?? null, logText, documentText, attempts: task.attempts, failure });
};

/**
 * CHK-R1, CHK-D13: the check a commit needs before its push (checkNeeded), against the task's base, run by runFullCheck or its
 * reused pass noted: { level, failure, recordExtras }. `reuse` (CHK-D6): whether a pass the session recorded may stand for it.
 */
const checkCommit = (paths, task, settings, checkout, tip, { base = task.base ?? "main", reuse = false } = {}) => {
  const needed = checkNeeded(checkout, settings, { base, commit: tip });
  if (needed.level === "documents") console.log(`${task.id}: documents only at ${tip.slice(0, 12)}: the light check, no full one`);
  const reused = reuse ? reusedPassNote(paths, task, needed.settings, tip) : undefined;
  const run = reused === undefined ? runFullCheck(paths, task, needed.settings, checkout, tip, { name: needed.name }) : { failure: null, recordExtras: { note: reused } };
  return { level: needed.level, ...run };
};

/** CHK-R7, CHK-D13: the full check an upkeep's or impact session is told of: none for documents, which the loop gives the light one. */
const toldFullCheck = (checkout, settings, about) => (checkNeeded(checkout, settings, about).level === "documents" ? null : settings.fullCheckCommand);

/** CHK-R6, CHK-D13: the level and note to record for a commit that just passed the light check: nothing more is needed for documents only, a full check is still to come for the rest. */
const afterLightCheck = (checkout, settings, about) => {
  const { level } = checkNeeded(checkout, settings, about);
  return level === "documents" ? { level } : { level: "light", recordExtras: { note: UNCHECKED_NOTE } };
};

/** ROL-R7: the base's tip a commit of the task's branch holds: the last one merged into it; undefined when git can't tell (the base gone from the mailbox). */
const heldBaseTip = (checkout, task, tip) => {
  const held = git(checkout, "merge-base", `origin/${task.base ?? "main"}`, tip);
  return held.status === 0 ? held.out : undefined;
};

/** The end of an attempt whose push failed, from git push's result: a refusal by the mailbox blocks at once (a new session wouldn't change it); a connection failure fails. */
const pushFailure = (task, push) => {
  const answer = push.err.split("\n").filter(Boolean).slice(-4).join(" ");
  if (isPushRefused(push.err)) {
    return { result: "blocked", reason: "the mailbox refused the push", question: `The mailbox refused the push of ${task.branch}: ${answer}. What should change?` };
  }
  return { result: "failed", reason: `the push to the mailbox failed: ${answer || `exit ${push.status}`}` };
};

/**
 * DIR-R8, CHK-R1: a done branch checked (checkCommit, or its pass reused, CHK-D6) and pushed: the result as it
 * stands then. A failed check fails the attempt; a refused push blocks the task, the gate's answer in its question.
 */
const deliver = (paths, task, settings, judged, checkout = paths.checkout) => {
  // The check and the push are of the task's branch, whatever the session left checked out.
  if (git(checkout, "branch", "--show-current").out !== task.branch) mustGit(checkout, "switch", "-q", task.branch);
  // REV-R3 (review): the commit checked is the one pushed and recorded, whatever the check command does.
  const tip = mustGit(checkout, "rev-parse", `refs/heads/${task.branch}`);
  const { refusal, generalReview } = judgeReviews(paths, task, checkout);
  if (refusal !== null) return refusal;
  dropOldPasses(paths);
  const { level, failure, recordExtras } = checkCommit(paths, task, settings, checkout, tip, { reuse: true });
  // ROL-R7: what a re-check needs, should this failure block the task.
  if (failure !== null) return { ...failure, checked: { tip, baseTip: heldBaseTip(checkout, task, tip), reviewTime: judged.reviewTime, generalReview } };
  const push = git(checkout, "push", "-q", "origin", `${tip}:refs/heads/${task.branch}`);
  // FLW-S2: the tip of its own work, kept through the refreshes, tells when it is merged.
  // CUT-R6: `generalReview` stays on the task, for its review copy each time it is written again; undefined clears an earlier one.
  if (push.status === 0) return { ...judged, pushed: { ...recordPush(paths, { ...task, generalReview }, settings, checkout, tip, level, recordExtras), workTip: tip, generalReview } };
  return pushFailure(task, push);
};

/**
 * ROL-R8: a folder taken off the branch it has checked out, at `commit` (by default the one it is at: its index and files
 * then stay as they are). A git refusal (a merge in progress) is said: never a throw.
 */
const leaveBranch = (folder, commit) => {
  const left = git(folder, "switch", "-q", "--detach", ...(commit ? [commit] : []));
  if (left.status !== 0) console.log(`${folder} stays on the branch it has checked out: ${left.err}`);
};

/**
 * ROL-R8: the checkout taken off a branch already delivered (mustLeaveBranch): checked out, its local branch could not
 * follow. At the loop's start, after a re-check's delivery (ROL-R7), and after an upkeep or impact session, which a loop before ROL-S3 ran there.
 */
const leaveDeliveredBranch = (paths, dryRun) => {
  const branch = git(paths.checkout, "branch", "--show-current").out;
  if (!mustLeaveBranch(readTasks(paths.tasks), branch)) return;
  if (dryRun) console.log(`(dry run) would take ${paths.checkout} off ${branch}, already delivered`);
  else leaveBranch(paths.checkout);
};

/** DIR-R11: ends the running attempt when it is over; returns the task as it now stands. */
// `signalled`: the tasks whose session got the stop's, or the correction's (`interruptedFor`, ROL-R16), SIGINT this
// step: alive when it came, judged as such.
// DSK-Q7: tasks whose end could not be written (a full disk), saveEnd's argument: kept in memory, written again at the next step.
// Without it the next step would read "running" from the file and judge, check and push the same attempt again.
// Kept in this process only: a restart meets the attempt again (a second full check; the same push changes nothing).
const unsaved = new Map();

/**
 * An attempt's end written: the impacts that a correction (`correction`, its file; undefined: none) makes due, from `from`, the
 * tip before it (FLW-R11), first: once the task says done, nothing would make them again. Kept in `unsaved` when it can't all be.
 */
const saveEnd = (paths, { ended, correction, from }) => {
  const hasImpacts = correction === undefined || makeImpactsDue(paths, ended, correction, from);
  if (hasImpacts && tryWrite(`${ended.id}: its task file`, () => writeTask(paths.tasks, ended))) unsaved.delete(ended.id);
  else unsaved.set(ended.id, { ended, correction, from });
};

const settleRunning = (paths, task, settings, { now, stopRequested, interruptedFor, dryRun, signalled = new Set() }) => {
  const kept = unsaved.get(task.id);
  if (kept && !dryRun) {
    saveEnd(paths, kept);
    return kept.ended;
  }
  const attempt = task.attempts.at(-1);
  const sessionPath = join(paths.sessions, attempt.session);
  const outcomePath = join(paths.tasks, `${task.id}.outcome.json`);
  const alive = signalled.has(task.id) || sessionAlive(attempt);
  const answered = judgeAttempt({ task, now, alive, taskHours: settings.taskHours, quotaRefused: quotaRefused(sessionPath), stopRequested, interruptedFor, outcomeText: readIfPresent(outcomePath) });
  const judged = judgeResumed(answered, { attempt, alive, logText: readIfPresent(sessionPath) ?? "" });
  if (judged === null) {
    console.log(`${task.id}: its session is running (attempt ${task.attempts.length}, since ${attempt.startedAt})`);
    return task;
  }
  if (dryRun) {
    console.log(`(dry run) ${task.id}: would end its attempt as ${judged.result}: ${judged.reason}`);
    return { ...task, wouldEnd: true };
  }
  if (alive) interrupt(attempt);
  // S6: an attempt in a worktree ends there; a worktree gone (removed by hand) fails the attempt, no git run there.
  const checkout = attempt.checkout ?? paths.checkout;
  const gone = attempt.checkout !== undefined && !existsSync(attempt.checkout);
  // A worktree whose HEAD left the task's branch may hold commits only its HEAD's history knows: it is kept.
  const offBranch = attempt.checkout !== undefined && !gone && git(checkout, "branch", "--show-current").out !== task.branch;
  // Read before the branch is switched back to, for the leftovers or the delivery.
  const leftAt = offBranch ? git(checkout, "rev-parse", "-q", "--verify", "HEAD").out : undefined;
  const commitError = gone ? null : commitLeftovers(checkout, task, judged.result);
  if (commitError !== null) return blockOnCommitFailure(paths, task, attempt, commitError);
  const result = gone ? { result: "failed", reason: `its worktree ${attempt.checkout} is gone` } : judged.result === "done" ? deliver(paths, task, settings, judged, checkout) : judged;
  if (attempt.checkout && !gone) {
    if (offBranch) {
      leaveBranch(attempt.checkout, leftAt);
      console.log(`the worktree ${attempt.checkout} is kept: its session left ${task.branch} (HEAD elsewhere), commits may be there`);
    } else removeWorktree(paths.checkout, attempt.checkout);
  }
  // ROL-R8: a delivered branch is checked out nowhere, so that its local branch can follow.
  if (result.pushed && attempt.checkout === undefined) leaveBranch(checkout);
  if (gone) git(paths.checkout, "worktree", "prune");
  // ROL-R16: what the interrupted session is resumed by, read once it has ended.
  const sessionId = result.result === "interrupted" && !result.notResumed ? sessionIdOf(readIfPresent(sessionPath) ?? "") : undefined;
  const attemptEnded = { ...endAttempt(task, { now: new Date(), ...result, sessionId }, settings.maxAttempts), ...(result.pushed ?? {}) };
  // FLW-R12: a correction ends with its attempt when the task is done or blocked; else it stays pending, tried again.
  const correctionEnds = attempt.correction && ["done", "blocked"].includes(attemptEnded.state);
  const ended = correctionEnds ? endCorrection(paths, attemptEnded, attempt.correction, result) : attemptEnded;
  // FLW-R11: `task.tip`, the tip before the attempt, is where the correction's diff starts.
  saveEnd(paths, { ended, correction: correctionEnds ? attempt.correction : undefined, from: task.tip });
  tryWrite("the director's folder commit", () => commitFolder(paths.folder, `director: ${task.id} ${result.result}${result.reason ? `: ${result.reason}` : ""}`.slice(0, 200)));
  console.log(`${task.id}: attempt ${ended.attempts.length} ${result.result}${result.reason ? `: ${result.reason}` : ""}; task ${ended.state}`);
  return ended;
};

// ---- ROL-S7: the user's pause ----

/** ROL-R18: since when the user paused the loop (their request's date), or null. */
const pausedSince = (paths) => {
  const request = statSync(join(paths.folder, PAUSE_REQUEST), { throwIfNoEntry: false });
  return request === undefined ? null : pauseTime(request.mtime);
};

/** Why nothing more may start, asked again before each start of a step, whose checks take minutes: a stop or a pause requested since it began; or null. */
const startsHold = (paths) => {
  if (existsSync(join(paths.folder, ".nbs-stop-requested"))) return "a stop is requested";
  const since = pausedSince(paths);
  return since === null ? null : pausedReason(since);
};

// ROL-R18: the date of the pause this process said last: once in its log.
let pauseSaid = null;

/** ROL-R18: the status file's `paused`, absent when it isn't; said when it begins and ends. */
const recordPause = (paths, since, dryRun) => {
  const line = pauseLine({ since, said: pauseSaid, wasPaused: readStatus(paths).paused !== undefined });
  if (line !== null) console.log(`${dryRun ? "(dry run) " : ""}${line}`);
  pauseSaid = since;
  if (!dryRun) recordStatusField(paths, "paused", since === null ? undefined : { since });
};

// ---- ROL-S8: the limit on unmerged branches ----

/**
 * ROL-R20: why no new roadmap item starts, or null, on the mailbox as last fetched. mergedTasks sees only the done tasks: a
 * branch merged while its correction runs, or is blocked, is looked for in main.
 */
const unmergedHoldNow = (paths, { unmergedLimit }) => {
  if (unmergedLimit === undefined) return null;
  const tasks = readTasks(paths.tasks);
  const merged = mergedTasks(paths.checkout, tasks, { fetch: false });
  return unmergedHold(unmergedCount(tasks, (task) => merged.has(task.id) || isInMain(paths.checkout)(task)), unmergedLimit);
};

/** ROL-R20: that hold, written in the status file's `waiting` (absent when there is none), and returned. */
const recordUnmergedHold = (paths, settings, dryRun) => {
  const hold = unmergedHoldNow(paths, settings);
  if (!dryRun) recordStatusField(paths, "waiting", hold ?? undefined);
  return hold;
};

// ---- FLW-S4: corrections ----

/** The names already in corrections/<sub>/. */
const correctionsIn = (paths, sub) => {
  const folder = join(correctionsFolder(paths), sub);
  return existsSync(folder) ? readdirSync(folder) : [];
};

/**
 * FLW-R12, D19: a correction's file moved to corrections/<to>/ (done, refused). A name already there is never replaced:
 * the newcomer gets a stamp after its name.
 */
const moveCorrection = (paths, file, to) => {
  mkdirSync(join(correctionsFolder(paths), to), { recursive: true });
  const target = join(correctionsFolder(paths), to, file);
  renameSync(join(correctionsFolder(paths), file), existsSync(target) ? `${target}.${stamp(new Date())}` : target);
};

/** FLW-R12: the task with its ended correction recorded, the correction's file moved to done/. */
const endCorrection = (paths, task, file, result) => {
  const startedAt = task.attempts.find((attempt) => attempt.correction === file)?.startedAt;
  // Only a parsed name was ever started.
  const { receivedAt } = parseCorrectionName(file);
  const recorded = correctionEnded(task, { file, receivedAt, startedAt, now: new Date(), result: task.state, summary: result.reason ?? "", tip: task.state === "done" ? task.tip : undefined });
  if (existsSync(join(correctionsFolder(paths), file))) moveCorrection(paths, file, "done");
  console.log(`${task.id}: the correction ${file} ended ${task.state}`);
  return recorded;
};

/**
 * FLW-R11: a correction of `task` (as it ends) ended done with a new tip (`from`: its tip before) makes an impact due on
 * each done branch built on it; written here, committed with the task's end. Whether all were written.
 */
const makeImpactsDue = (paths, task, file, from) => {
  if (task.state !== "done" || from === undefined || task.tip === undefined || task.tip === from) return true;
  const tasks = readTasks(paths.tasks);
  const due = impactsDue(tasks, { task: task.id, file, from, to: task.tip, now: new Date() }, mergedTasks(paths.checkout, tasks, { fetch: false }));
  const written = due.filter((each) => tryWrite(`${each.id}: its task file`, () => writeTask(paths.tasks, each)));
  if (due.length) console.log(`${task.id}: an impact session will check ${listed(due.map((each) => each.branch))} against it`);
  return written.length === due.length;
};

// ROL-R16: what git said of each pair of tips, "<base tip> <branch tip>" → mergeTreeVerdict's: neither ever changes, so a pair
// is asked once in this process's life; "unknown" is a failure of git's, said once and asked again.
const pairsAsked = new Map();

/** ROL-R16: whether merging a base's tip into a branch's conflicts, no folder touched. A pair git can't tell of is taken for clean: its refresh will see. */
const conflictsIn = (checkout) => (baseTip, branchTip) => {
  const pair = `${baseTip} ${branchTip}`;
  const known = pairsAsked.get(pair);
  if (known !== undefined && known !== "unknown") return known === "conflict";
  const asked = git(checkout, "merge-tree", "--write-tree", "--no-messages", branchTip, baseTip);
  const verdict = mergeTreeVerdict(asked);
  if (verdict === "unknown" && known === undefined) console.log(`git can't tell whether ${baseTip.slice(0, 12)} conflicts with ${branchTip.slice(0, 12)}: ${asked.err.split("\n")[0] || "timed out"}`);
  pairsAsked.set(pair, verdict);
  return verdict === "conflict";
};

/** ROL-R6, R16: the corrections as lib/corrections.mjs takes them, with the mailbox's `tips`; `merged` as last fetched. */
const correctionsView = (paths, { names, tasks, items, tips }) => {
  const merged = mergedTasks(paths.checkout, tasks, { fetch: false });
  return {
    names,
    tasks,
    items,
    tips,
    merged,
    ended: new Set(correctionsIn(paths, "done")),
    contains: (lower, upper) => contains(paths.checkout, lower, upper),
    conflicts: conflictsIn(paths.checkout),
    impactReady: impactReady(paths.checkout, tasks, tips, merged),
  };
};

/** ROL-R6: the names of the pending corrections that can't start (stuckCorrections), by the mailbox as last fetched. */
const stuckNames = (paths, items) => {
  const names = pendingCorrections(paths);
  if (names.length === 0) return new Set();
  const view = correctionsView(paths, { names, tasks: readTasks(paths.tasks), items, tips: fetchedTips(paths.checkout) });
  return new Set(stuckCorrections(view).map(({ file }) => file));
};

/** ROL-R6, R16, ROL-D22: why the corrector's worktree can take no job (a step of a walk, a repair), or null. */
const correctorHold = (paths) => {
  const problem = readyCorrector(paths);
  return problem === null ? null : `it can't start: ${problem}`;
};

/** ROL-R16: what interruptionOf answers when no correction is pending, or none may start: the status says that none waits. */
const NO_INTERRUPTION = { saysStuck: true, stuck: [] };

/**
 * ROL-R6: the step of the walk that comes before the correction `file` starts, made in the corrector's worktree: a base
 * brought into a branch below (refreshDoneBranches: the merge, the light check, the push), or the upkeep session that merge
 * needs. { outcome }: "changed" (the branch's task: followed, its `merge` then said, "<base> into <branch>"; marked; or its
 * upkeep due), "started" (that session), or "held" (it couldn't be made now: its line says why, or `reason`).
 */
const walkBelow = (paths, project, settings, dryRun, { file, walk, tasks, merged, tips }) => {
  if (walk.bring) {
    const { id, base } = walk.bring;
    const what = `${base} into ${tasks[id].branch}`;
    if (dryRun) {
      console.log(`(dry run) would merge ${what}, before the correction ${file}`);
      return { outcome: "held" };
    }
    // One branch at a time: what arrives meanwhile (a lower correction) is seen before the next.
    const tipBefore = tips.get(tasks[id].branch);
    const { changed, unpushed } = refreshDoneBranches(paths, settings, [{ task: tasks[id], base }], tips, () => false);
    if (unpushed.length > 0) return { outcome: "held", reason: `${what} comes first: ${unpushed[0]}` };
    // `tips` changes with a push only.
    const hold = startsHold(paths);
    if (changed.length > 0 && hold === null) return { outcome: "changed", ...(tips.get(tasks[id].branch) === tipBefore ? {} : { merge: what }) };
    console.log(`correction ${file} can't start yet: ${changed.length > 0 ? hold : `${what} comes first`}`);
    return { outcome: "held" };
  }
  if (dryRun) {
    console.log(`(dry run) would start the upkeep session of ${tasks[walk.upkeep].branch}, before the correction ${file}`);
    return { outcome: "held" };
  }
  if (fullCheckHeld(paths, settings, dryRun)) return { outcome: "held" };
  startDueUpkeep(paths, project, settings, tips, merged, { [walk.upkeep]: tasks[walk.upkeep] });
  return { outcome: readTasks(paths.tasks)[walk.upkeep].upkeep?.state === "running" ? "started" : "held" };
};

/**
 * FLW-R8, R9, R10, FLW-D19, FLW-Q6: with no session running, the pending corrections before anything else: refusals
 * set aside, then the next one started (the quota gate's go first) as a new attempt of its task, once the branches below
 * it hold their bases' tips (ROL-R6, walkBelow). `walkMerges`: the merges made in this step, { file, merge } each, `file` the
 * correction they were for. "started", "held" (one pending that couldn't start now: nothing else starts in this step), or
 * null (none to run, or none that can start: ROL-D23).
 */
const correctionStep = (paths, project, settings, dryRun, roadmap, walkMerges = []) => {
  const pending = pendingCorrections(paths);
  if (pending.length === 0) return null;
  const tasks = readTasks(paths.tasks);
  const tips = mailboxTips(paths.checkout, dryRun);
  if (tips === null) {
    console.log("the corrections wait: can't read the mailbox");
    return "held";
  }
  const view = correctionsView(paths, { names: pending, tasks, items: roadmap.items, tips });
  const { merged } = view;
  // Refusals take no session: each one set aside (said, in a dry run), then the next looked at.
  const next = (names) => {
    const found = nextCorrection({ ...view, names });
    if (found === null || found.refuse === undefined) return found;
    if (dryRun) console.log(`(dry run) would refuse the correction ${found.file}: ${found.refuse}`);
    else {
      moveCorrection(paths, found.file, "refused");
      commitFolder(paths.folder, `director: correction ${found.file} refused: ${found.refuse}`.slice(0, 200), ["corrections"]);
      console.log(`correction ${found.file} refused: ${found.refuse}`);
    }
    return next(names.filter((name) => name !== found.file));
  };
  const found = next(pending);
  const walkProblem = found?.walk && !dryRun ? correctorHold(paths) : null;
  const walked = found?.walk && walkProblem === null ? walkBelow(paths, project, settings, dryRun, { file: found.file, walk: found.walk, tasks, merged, tips }) : {};
  const walkReason = walkProblem ?? walked.reason;
  // Said after the walk's step: what holds it is news once, not at each step.
  sayCorrectionWait(paths, walkReason === undefined ? stuckCorrections(view)[0] : { file: found.file, reason: walkReason }, dryRun);
  if (found === null) return null;
  if (walkProblem !== null) return "held";
  if (walked.outcome === "changed") return correctionStep(paths, project, settings, dryRun, roadmap, [...walkMerges, ...(walked.merge ? [{ file: found.file, merge: walked.merge }] : [])]);
  if (walked.outcome !== undefined) return walked.outcome;
  // FLW-Q6: a new task is made from the correction, never from a roadmap item; else the roadmap's branch wins (DIR-R11).
  const task = found.newTask ? { id: found.newTask.id, branch: found.newTask.branch, correctionOf: found.newTask.correctionOf, attempts: [] } : tasks[found.task];
  const item = { id: task.id, branch: found.newTask ? task.branch : (roadmap.items.find((each) => each.id === task.id)?.branch ?? task.branch) };
  if (fullCheckHeld(paths, settings, dryRun)) return "held";
  const gate = askGate(project, dryRun);
  if (!gate.go) {
    console.log(`correction ${found.file} waits for the quota gate: ${gate.report}`);
    return "held";
  }
  if (diskHeld(paths, [], dryRun)) return "held";
  if (dryRun) {
    console.log(`(dry run) would start the correction ${found.file} on ${item.branch}`);
    return "held";
  }
  // FLW-R3: the base it follows (its stack base while unmerged and pushed, else main); a new task starts from main.
  const base = found.newTask ? found.newTask.base : followBase(task, tasks, merged);
  const filePath = join(correctionsFolder(paths), found.file);
  const correction = { file: found.file, filePath, fromSuite: isSuiteCorrection(readIfPresent(filePath) ?? "") };
  const started = startSession(paths, project, item, { ...tasks, [task.id]: task }, settings, [], { base, stack: found.newTask ? undefined : task.stack, correction });
  // ROL-R6: what the walk cost before this start.
  const merges = walkMerges.filter(({ file }) => file === found.file).map(({ merge }) => merge);
  if (started && merges.length > 0) console.log(`correction ${found.file}: the walk below it merged ${merges.join(", ")}, ${settings.checkCommand === null ? "no light check set" : "the light check run on each"}; the full check runs on the correction's result`);
  // FLW-R8: a correction that can't start holds the loop; said, so the user sees why nothing else moves.
  if (!started) console.log(`correction ${found.file} can't start on ${item.branch}: the line above says why; nothing else starts until it can`);
  if (started && found.newTask) {
    const named = tasks[found.newTask.correctionOf];
    writeTask(paths.tasks, correctionMoved(named, { file: found.file, receivedAt: parseCorrectionName(found.file).receivedAt, task: found.newTask.id }));
    commitFolder(paths.folder, `director: ${named.id} is merged: its correction ${found.file} runs on ${found.newTask.id}`);
  }
  return started ? "started" : "held";
};

/** ROL-R16: a correction due that waits, as the status file has it: { file } of a correction file, or { branch } of a repair, and the reason. */
const waitOf = ({ file, branch, why }, reason) => (file === undefined ? { branch, reason: `${why}; ${reason}` } : { file, reason });
/** A waiting correction in words, after "correction ". */
const waitName = ({ file, branch }) => file ?? `of ${branch}`;

/**
 * ROL-R16, ROL-Q20: whether a correction due (correctionsDue) interrupts the live sessions (the tasks', the fill's): `cause`,
 * it in words, when it does; `wait` (waitOf's) when it would but something holds it. The holds of a correction's start are
 * asked now, while the session can still go on (DIR-R2), the disk's without its Docker cleanup (DSK-R1). `stuck` (as `wait`,
 * each): those that can't start, session or not (ROL-R6), or a repair that the corrector's worktree can't make (ROL-D22): they
 * interrupt nothing and hold nothing. `pausedAt`: the pause's date, or null: paused, the first that waits is the only `stuck`
 * one said, whatever else holds it (ROL-R18). `saysStuck`: whether the step says them now; else, no session being live,
 * correctionStep does.
 */
const interruptionOf = (paths, project, settings, { tasks, items, pausedAt, dryRun }) => {
  const names = pendingCorrections(paths);
  const running = Object.values(tasks).filter((task) => task.state === "running" && sessionAlive(task.attempts.at(-1)));
  const fill = readFill(paths.fill);
  // Its session may have ended, and settle in this step: it doesn't wait.
  const taken = Object.values(tasks).filter((task) => task.state === "running").map((task) => task.attempts.at(-1).correction);
  const paused = pausedAt === null ? undefined : pausedCorrectionWait({ names, taken, since: pausedAt });
  // ROL-R18: nothing is asked nor made ready for it before the resume.
  if (paused !== undefined) return { saysStuck: true, stuck: [paused] };
  const isLive = running.length > 0 || (fill?.running && sessionAlive(fill));
  if (!isLive) return names.length === 0 || pausedAt !== null ? NO_INTERRUPTION : { saysStuck: false, stuck: [] };
  const viewWith = (tips) => correctionsView(paths, { names, tasks, items, tips });
  const viewOfLastFetch = () => viewWith(fetchedTips(paths.checkout));
  // Nothing else fetches while a session runs, which can take hours: a delivered branch's base, or what a stuck correction
  // waits for, may have moved.
  const isDelivering = settings.correctionsInterrupt && Object.values(tasks).some((task) => task.state === "done" && !isRetired(task));
  const isWatching = isDelivering || (names.length > 0 && stuckCorrections(viewOfLastFetch()).length > 0);
  const fetched = isWatching && !dryRun ? mailboxTips(paths.checkout, false, SIDE_EFFECT_FREE_FETCH) : null;
  const view = fetched === null ? viewOfLastFetch() : viewWith(fetched);
  const stuck = stuckCorrections(view);
  const [first] = correctionsDue(view, settings);
  if (first === undefined) return { saysStuck: true, stuck };
  if (pausedAt !== null) return { saysStuck: true, stuck: [waitOf(first, pausedReason(pausedAt))] };
  // ROL-D23: the corrector's worktree is free: no upkeep or impact session runs beside a task's.
  const isRepair = first.file === undefined;
  const repairProblem = isRepair && !dryRun ? correctorHold(paths) : null;
  if (repairProblem !== null) return { saysStuck: true, stuck: [...stuck, waitOf(first, repairProblem)] };
  const holdReason = () => {
    const hold = checksHold(settings) ?? measureDiskHold();
    if (hold !== null) return hold.reason;
    const walkProblem = !isRepair && nextRunnable(view)?.walk && !dryRun ? correctorHold(paths) : null;
    if (walkProblem !== null) return walkProblem;
    if (!askGate(project, dryRun).go) return "the quota gate says to wait";
    // ROL-R18: a pause that arrived during the fetch or the gate's probe.
    const pausedNow = pausedSince(paths);
    return pausedNow === null ? null : pausedReason(pausedNow);
  };
  const reason = finishesFirstReason(running, settings) ?? holdReason();
  return { saysStuck: true, stuck, ...(reason === null ? { cause: isRepair ? `of ${first.branch}: ${first.why}` : first.file } : { wait: waitOf(first, reason) }) };
};

/**
 * ROL-R16: the branches to repair, before an interrupted task goes on or an answer's session starts (ROL-R22: it would hold
 * them), unless a correction file is due: it goes first. Bases first, each with the clean refreshes it needs below it
 * (followStep's `only`): at most one session a step. Whether the step is used: a session started, a tip or a mark moved, so that
 * what is due is asked again, or a correction arrived, or was freed, meanwhile. When nothing could move (a repair that can't
 * start), what waited goes on.
 */
const repairStep = (paths, project, settings, dryRun, items, arrivals) => {
  const tasks = readTasks(paths.tasks);
  const names = pendingCorrections(paths);
  const [item] = interruptedItems(items, tasks);
  if (!settings.correctionsInterrupt || (item === undefined && names.length === 0)) return false;
  const tips = mailboxTips(paths.checkout, dryRun);
  if (tips === null) return false;
  const view = correctionsView(paths, { names, tasks, items, tips });
  const due = correctionsDue(view, settings);
  if (due.length === 0 || due[0].file !== undefined) return false;
  // No correction file is due: one that could start is an answer.
  const waiting = item?.id ?? nextRunnable(view)?.file;
  if (waiting === undefined) return false;
  if (dryRun) {
    console.log(`(dry run) would correct ${listed(due.map(({ branch, why }) => `${branch} (${why})`))} before ${waiting} goes on`);
    return true;
  }
  followStep(paths, settings, dryRun, project, { ...arrivals, only: due.map(({ id }) => id) });
  const isUsed = JSON.stringify(readTasks(paths.tasks)) !== JSON.stringify(tasks) || arrivals.correctionArrived() || arrivals.correctionFreed();
  // The step ends before correctionStep, which would say it: what waited for the sessions' end no longer does.
  if (isUsed) sayCorrectionWait(paths, stuckCorrections(view)[0], dryRun);
  return isUsed;
};

/**
 * ROL-R16: the first interrupted task whose item the roadmap still has goes on, on the base it followed, under the holds
 * of any start; a stop item doesn't hold it: it was running. "started", "held", or null (no task to go on with).
 */
const resumeInterrupted = (paths, project, settings, items, running, dryRun) => {
  const tasks = readTasks(paths.tasks);
  const [item] = interruptedItems(items, tasks);
  if (item === undefined) return null;
  if (fullCheckHeld(paths, settings, dryRun)) return "held";
  const gate = askGate(project, dryRun);
  if (!gate.go) {
    console.log(`${item.id}, interrupted by a correction, waits for the quota gate: ${gate.report}`);
    return "held";
  }
  if (diskHeld(paths, running, dryRun)) return "held";
  if (dryRun) {
    console.log(`(dry run) would go on with ${item.id}, interrupted by a correction, on ${item.branch}`);
    return "held";
  }
  const task = tasks[item.id];
  const base = followBase(task, tasks, mergedTasks(paths.checkout, tasks, { fetch: true }));
  return startSession(paths, project, item, tasks, settings, running, { base, stack: task.stack }) ? "started" : "held";
};

/** ROL-R16, R6: the status file's `correctionWaits`, why a correction doesn't interrupt what runs, or can't start: absent when none waits so. */
const recordCorrectionWait = (paths, wait) => recordStatusField(paths, "correctionWaits", wait && shortWait(wait));

/** ROL-R6: a wait's reason may quote a session or git: one line, cut, since the host takes no status file over 64 KiB. */
const shortWait = (wait) => ({ ...wait, reason: cutText(wait.reason.replace(/\s+/g, " ")) });

/** ROL-R6: a correction that can't start (waitOf's; undefined: none, the field goes) recorded, and said when it is news. */
const sayCorrectionWait = (paths, waiting, dryRun) => {
  const wait = waiting && shortWait(waiting);
  const isNews = JSON.stringify(readStatus(paths).correctionWaits) !== JSON.stringify(wait);
  if (wait !== undefined && (isNews || dryRun)) console.log(`correction ${waitName(wait)} waits: ${wait.reason}`);
  if (!dryRun) recordCorrectionWait(paths, wait);
};

/** DIR-R13: the status file as it is (parseStatus); empty too when it can't be read: the loop goes on. */
const readStatus = (paths) => {
  try {
    return parseStatus(readIfPresent(join(paths.folder, "status.json")));
  } catch {
    return {};
  }
};
const writeStatus = (paths, status) =>
  tryWrite("status.json", () => writeWhole(paths.folder, join(paths.folder, "status.json"), `${JSON.stringify({ ...status, updatedAt: new Date().toISOString() }, null, 2)}\n`));

/** One field of the status file, written only when it changed; `undefined` takes it out. */
const recordStatusField = (paths, key, value) => {
  const { [key]: known, ...status } = readStatus(paths);
  if (JSON.stringify(known) === JSON.stringify(value)) return;
  writeStatus(paths, value === undefined ? status : { ...status, [key]: value });
};

/** REV-R6: the status file's `specs`, the specs approved at an older version: absent when there is none. */
const recordOlderSpecs = (paths, older) => recordStatusField(paths, "specs", older.length ? older : undefined);

// CHK-R3: said once per loop run (and again after the command was set and unset).
let checksHoldSaid = false;

/**
 * CHK-R3, CHK-Q2: whether the gate holds for want of `fullCheckCommand`: nothing that delivers starts. The hold goes to
 * the status file (gate.holds, as the quota's do, which the review reports list) and is said once in the log.
 */
const fullCheckHeld = (paths, settings, dryRun) => {
  const hold = checksHold(settings);
  if (hold === null) {
    checksHoldSaid = false;
    return false;
  }
  if (!checksHoldSaid) console.log(`nothing starts: ${hold.reason}`);
  checksHoldSaid = true;
  if (dryRun) return true;
  writeStatus(paths, { ...readStatus(paths), state: "waiting-for-checks", gate: { go: false, holds: [hold] } });
  return true;
};

// ---- DSK-S2: Docker cleanup between tasks, the disk hold ----

/** docker with a timeout: { status, out, err, error }, never a throw. */
const docker = (args) => {
  const result = spawnSync("docker", args, { encoding: "utf8", timeout: plainCount(process.env.DIRECTOR_TEST_DOCKER_TIMEOUT_MS) ?? DOCKER_TIMEOUT_MS, killSignal: "SIGKILL" });
  const error = result.error ? (result.error.code === "ETIMEDOUT" ? "timed out" : result.error.message) : undefined;
  return { status: result.status, out: (result.stdout ?? "").trim(), err: (result.stderr ?? "").trim(), error };
};

/**
 * DSK-R1: with no task running, the safe prunes (untagged images, the build cache above its cap), each result said in
 * the log; a failure, or no Docker, never blocks the start (DSK-R2 decides). A dry run runs nothing.
 */
const cleanDocker = (running, dryRun) => {
  if (!cleanupDue(running)) return;
  if (dryRun) {
    console.log(`(dry run) would run: ${cleanupCommands("<size flag>").map((args) => `docker ${args.join(" ")}`).join(", ")}`);
    return;
  }
  const help = docker(["builder", "prune", "--help"]);
  if (help.error) {
    console.log(`docker cleanup skipped: ${help.error}`);
    return;
  }
  // A command that timed out or could not run means a wedged Docker: the next ones would wait as long, so the step stops there.
  for (const args of cleanupCommands(buildCacheFlag(`${help.out}\n${help.err}`))) {
    const result = docker(args);
    console.log(cleanupLine(args, result));
    if (result.error) break;
  }
};

/**
 * Free bytes of the filesystem holding `path` (its nearest readable parent when the path itself can't be reached, as
 * /var/lib/docker for the agent), or undefined. DIRECTOR_TEST_FREE_BYTES: a test's stand-in for the disk.
 */
const freeBytesOf = (path) => {
  // DIRECTOR_TEST_FREE_BYTES_FILE: a file holding the stand-in, read at each measure, so a test changes it between steps.
  const file = process.env.DIRECTOR_TEST_FREE_BYTES_FILE;
  const override = file === undefined ? process.env.DIRECTOR_TEST_FREE_BYTES : readIfPresent(file)?.trim();
  if (override !== undefined) {
    const bytes = freeBytesOverride(override);
    if (bytes !== undefined) return bytes;
    console.log("DIRECTOR_TEST_FREE_BYTES ignored: not a byte count (the real disk is measured)");
  }
  return freeBytesMeasured(path);
};

/** DSK-R2: the disk's hold as measured now, or null. Nothing is cleaned up nor said. */
const measureDiskHold = () => diskHold([homedir(), "/var/lib/docker"].map((path) => ({ path, freeBytes: freeBytesOf(path) })));

// DSK-R2: said once when it starts and once when it lifts.
let diskHoldSaid = false;

/**
 * DSK-R2: whether the disk holds the next start (after DSK-R1's cleanup): the free space of the agent's home and of
 * Docker's root under the floor. The hold goes to the status file (no freesAt) and is said once. A running task is
 * never touched: this is asked only to start one.
 */
const diskHeld = (paths, running, dryRun) => {
  // CHK-D10: nor beside the big tests, which may use an image or the cache as a task does.
  const suite = runningSuite(readQueue(paths));
  if (suite === undefined || !isSuiteRunAlive(suite.run)) cleanDocker(running, dryRun);
  const hold = measureDiskHold();
  if (hold === null) {
    if (diskHoldSaid) console.log("the disk hold is lifted: free space is above the floor");
    diskHoldSaid = false;
    return false;
  }
  if (!diskHoldSaid) console.log(`nothing starts: ${hold.reason}`);
  diskHoldSaid = true;
  if (dryRun) return true;
  writeStatus(paths, { ...readStatus(paths), state: "waiting-for-disk", gate: { go: false, holds: [hold] } });
  return true;
};

// ---- DIR-R16: several builders, once proven ----

const readProofs = (paths) => parseProofs(readIfPresent(join(paths.folder, BUILDERS_PROOF)));
const writeProofs = (paths, state) => writeWhole(paths.folder, join(paths.folder, BUILDERS_PROOF), `${JSON.stringify(state, null, 2)}\n`);

/**
 * DIR-D25: the proofs as they stand, taken back when a full check run since the last one that passed failed beside
 * another and then passed alone: the VM doesn't hold what it proved. Said and committed; a dry run only says it.
 */
const currentProofs = (paths, settings, dryRun) => {
  const state = readProofs(paths);
  const { proven } = buildersAllowed(state, settings);
  if (proven === 1) return state;
  const failed = contendedFailure(readRuns(paths.folder), { since: provenSince(state), commandHash: commandHash(settings.fullCheckCommand) });
  if (failed === undefined) return state;
  const withdrawn = withdrawnProof({ at: new Date(), commit: failed.commit, reason: `the full check of ${failed.commit.slice(0, 12)} failed beside another one, then passed alone` });
  const said = `the proof of ${proven} builders is withdrawn: ${withdrawn.withdrawn.reason}`;
  console.log(`${dryRun ? "(dry run) " : ""}${said}`);
  if (!dryRun && tryWrite(BUILDERS_PROOF, () => writeProofs(paths, withdrawn))) commitFolder(paths.folder, `director: ${said}`.slice(0, 200), [BUILDERS_PROOF]);
  return withdrawn;
};

/** DIR-R16: the status file's `builders`: absent when one is asked. Its text is said in the log each time it changes. */
const recordBuilders = (paths, builders, dryRun) => {
  const { builders: previous, ...status } = readStatus(paths);
  if (JSON.stringify(previous) === JSON.stringify(builders)) return;
  if (builders !== undefined && builders.text !== previous?.text) console.log(builders.text);
  if (!dryRun) writeStatus(paths, builders === undefined ? status : { ...status, builders });
};

/**
 * DIR-R16: the settings with `allowedBuilders`: how many tasks may run now, maxConcurrentTasks counted up to the proven
 * number, and `suiteBeside`: whether the big tests may run while sessions work (CHK-D10).
 */
const withAllowedBuilders = (paths, settings, dryRun) => {
  const { suiteCommand } = settings;
  if (settings.maxConcurrentTasks === 1) {
    recordBuilders(paths, undefined, dryRun);
    return { ...settings, allowedBuilders: 1, suiteBeside: buildersAllowed(readProofs(paths), settings).suiteBeside };
  }
  const state = currentProofs(paths, settings, dryRun);
  const allowed = buildersAllowed(state, settings);
  const text = buildersText(allowed, { suiteCommand, withdrawn: state.withdrawn });
  recordBuilders(paths, { asked: allowed.asked, proven: allowed.proven, ...(suiteCommand === null ? {} : { suiteBeside: allowed.suiteBeside }), text }, dryRun);
  return { ...settings, allowedBuilders: allowed.builders, suiteBeside: allowed.suiteBeside };
};

/**
 * DIR-D24: these checks ({ name, command }) at the same moment, each in its own clean copy of `commit`:
 * director-checks-at-once's answer, or { problem }.
 */
const runAtOnce = (paths, settings, commit, checks) => {
  const copies = checks.map(({ name }) => cleanCopy(paths.checkout, commit, `proof.${name}`));
  try {
    const failed = copies.find((copy) => copy.problem !== undefined);
    if (failed !== undefined) return { problem: `a clean copy of ${commit.slice(0, 12)} could not be made: ${failed.problem}` };
    mkdirSync(paths.sessions, { recursive: true });
    const started = `${stamp(new Date())}-${process.pid}`;
    const asked = {
      checks: checks.map(({ name, command }, index) => ({ command, cwd: copies[index].path, log: join(paths.sessions, `${started}-proof.${name}.check.log`), composeProject: composeProjectOf(copies[index].path) })),
      timeoutMs: Math.round(settings.taskHours * HOUR_MS),
      stopFile: join(paths.folder, ".nbs-stop-requested"),
      groupsFd: 3,
    };
    const ran = spawnSync(process.execPath, [CHECKS_AT_ONCE, JSON.stringify(asked)], { stdio: ["ignore", "pipe", "inherit", "pipe"], encoding: "utf8" });
    if (ran.status !== 0) {
      // It died without ending them: nothing else would, and sessions may start beside them.
      const groups = (ran.output?.[3] ?? "").split("\n").filter(Boolean).map(Number);
      for (const group of groups.filter(groupAlive)) signalGroup(group, "SIGKILL");
      return { problem: `the checks could not be run: ${ran.error?.message ?? ran.signal ?? `exit ${ran.status}`}` };
    }
    return JSON.parse(ran.stdout);
  } catch (error) {
    return { problem: error.message };
  } finally {
    for (const { path } of copies.filter((copy) => copy.path !== undefined)) dropCleanCopy(paths.checkout, path);
  }
};

/** DIR-D24: the proof's runs, one full check alone, then `builders` at once with the big tests beside: { proof }, { stopped } or { problem }. */
const runProof = (paths, settings, about) => {
  const { commit, builders, command, suiteCommand } = about;
  const alone = runAtOnce(paths, settings, commit, [{ name: "single", command }]);
  if (alone.problem !== undefined || alone.stopped) return alone;
  const [single] = alone.runs;
  const { lowestFreeMemoryBytes, highestLoad } = alone;
  if (single.result !== "pass") return { proof: proofRecord({ ...about, at: new Date(), single, runs: [], suite: null, lowestFreeMemoryBytes, highestLoad }) };
  const checks = Array.from({ length: builders }, (_, index) => ({ name: String(index + 1), command }));
  const together = runAtOnce(paths, settings, commit, [...checks, ...(suiteCommand === null ? [] : [{ name: "suite", command: suiteCommand }])]);
  if (together.problem !== undefined || together.stopped) return together;
  const runs = together.runs.slice(0, builders);
  const suite = together.runs[builders] ?? null;
  return { proof: proofRecord({ ...about, at: new Date(), single, runs, suite, lowestFreeMemoryBytes: together.lowestFreeMemoryBytes, highestLoad: together.highestLoad }) };
};

/**
 * DIR-R16, DIR-D24: the proof asked for, run with no session running; while one runs, nothing new starts. Recorded as not
 * passed before it runs, its request gone: a VM that dies under it neither counts it nor tries it again. Returns whether
 * the step was used. `isSuiteRunning`: whether the big tests run now: the proof runs them too, and never two at a time (CHK-D10).
 */
const proofStep = (paths, settings, { running, isSuiteRunning, dryRun }) => {
  const requestPath = join(paths.folder, PROOF_REQUEST);
  const request = readIfPresent(requestPath);
  if (request === undefined) return false;
  const builders = parseRequest(request);
  const refusal = builders === null ? `${JSON.stringify(request.trim().slice(0, 50))} is not ${PROOF_NUMBERS}` : checksHold(settings)?.reason;
  if (refusal !== undefined) {
    console.log(`${dryRun ? "(dry run) " : ""}the proof of several builders is refused, its request removed: ${refusal}`);
    if (!dryRun) rmSync(requestPath, { force: true });
    return false;
  }
  const name = `the proof of ${builders} builders`;
  if (running.length > 0 || isSuiteRunning) {
    console.log(`${name} waits for the ${running.length > 0 ? "running sessions" : "big tests"} to end: nothing new starts before it`);
    return true;
  }
  if (dryRun) {
    console.log(`(dry run) would run ${name}: ${settings.fullCheckCommand}`);
    return true;
  }
  if (startsHold(paths) !== null || diskHeld(paths, [], dryRun)) return true;
  const fetched = git(paths.checkout, "fetch", "-q", "origin");
  const main = git(paths.checkout, "rev-parse", "-q", "--verify", "origin/main");
  if (fetched.status !== 0 || main.status !== 0) {
    console.log(`${name} waits: the mailbox's main can't be read: ${fetched.err || main.err || "timed out"}`);
    return true;
  }
  // ROL-R18: again, the cleanup and the fetch take minutes.
  if (startsHold(paths) !== null) return true;
  const about = { commit: main.out, builders, command: settings.fullCheckCommand, suiteCommand: settings.suiteCommand };
  const earlier = readIfPresent(join(paths.folder, BUILDERS_PROOF));
  const state = parseProofs(earlier);
  const notEnded = proofRecord({ ...about, at: new Date(), single: null, runs: [], suite: null, lowestFreeMemoryBytes: null, highestLoad: null });
  if (!tryWrite(BUILDERS_PROOF, () => writeProofs(paths, withProof(state, notEnded)))) return true;
  rmSync(requestPath, { force: true });
  console.log(`${name} runs, on main at ${main.out.slice(0, 12)}: one full check alone, then ${builders} at once`);
  const { proof, stopped, problem } = runProof(paths, settings, about);
  if (proof === undefined) {
    tryWrite(BUILDERS_PROOF, () => (earlier === undefined ? rmSync(join(paths.folder, BUILDERS_PROOF), { force: true }) : writeWhole(paths.folder, join(paths.folder, BUILDERS_PROOF), earlier)));
    if (stopped) tryWrite(PROOF_REQUEST, () => writeWhole(paths.folder, requestPath, request));
    console.log(stopped ? `${name} is stopped on request: it runs again at the next start` : `${name} could not be run, ask for it again: ${problem}`);
    return true;
  }
  if (tryWrite(BUILDERS_PROOF, () => writeProofs(paths, withProof(state, proof)))) commitFolder(paths.folder, `director: proof of ${builders} builders ${proof.passed ? "passed" : "failed"} at ${main.out.slice(0, 12)}`, [BUILDERS_PROOF]);
  console.log(proofText(proof));
  return true;
};

/** DIR-R2: the gate, as a script: { go, report }. Its errors are said, and wait. */
const askGate = (project, dryRun) => {
  const gate = spawnSync(process.execPath, [GATE, ...(dryRun ? ["--dry-run"] : []), project], { encoding: "utf8" });
  const report = `${gate.stdout}${gate.stderr}`.trim();
  if (gate.status === 2 || gate.status === null) console.error(`director-gate failed: ${report}`);
  return { go: gate.status === 0, report };
};

/** DIR-R3: a task session's prompt; its texts that may be "" (place, generalReview, fold) are left out then. */
const prompt = ({ project, item, task, outcomePath, conflict, place, fullCheckCommand, reuseFullCheck, generalReview, fold }) =>
  [
    `You are a task session of the director of ${project}, working unattended. Follow ${TASK_RULES} (a task session's rules: they say which parts of the director's rules in ${SKILL} apply to you) and the project's AGENTS.md.`,
    `Your task, one roadmap item: ${item.id}: ${item.title}. Work on the branch ${item.branch} (already checked out); commit your work there.`,
    place ? `Your branch's place in its stack (REV-D5): ${place}. In your review document's \`- **PR:**\` header line, write it in place of \`base: main\` (DIR-D23).` : "",
    conflict ? conflictText(conflict, item.branch) : "",
    task?.attempts.length ? `Earlier attempts of this task: ${task.attempts.map((attempt, index) => `attempt ${index + 1}: ${attempt.result}${attempt.reason ? ` (${attempt.reason})` : ""}`).join("; ")}.` : "",
    lastCheckText(task),
    fullCheckAdvice(fullCheckCommand, { reuse: reuseFullCheck }),
    retryReviewText(task?.attempts ?? []),
    generalReview,
    fold,
    `Before you end, write ${outcomePath} as JSON: {"outcome": "done", "summary": "<what you did>"} when the task is done and its checks pass (optionally with "reviewTime": "<your estimate of the review time, and what deserves the most attention>"), or {"outcome": "blocked", "summary": "<where it stands>", "question": "<one question, with your recommended answer>"} when it needs the user.`,
  ]
    .filter(Boolean)
    .join("\n\n");

/**
 * The base merged into what the checkout has, git's result as it is (a conflict left in progress). FLW-D16: the host
 * pushes to GitHub only merges with this exact message. --ff: a fast-forward when possible, whatever merge.ff says. `config`: git's own options, before the command; `flags`: more of the merge's.
 */
const mergeCommit = (checkout, branch, base, commit, { config = [], flags = [] } = {}) =>
  git(checkout, ...config, "merge", "-q", "--ff", "--no-edit", ...flags, "-m", baseMergeSubject(base, branch), commit);

/**
 * ROL-R8, R9: a merge in the corrector's worktree. It runs no commit hook (DSK-Q4): what one needs may not be installed there
 * yet. A conflict shows the base's text between the two sides', whatever the user's git configuration says.
 */
const CORRECTOR_MERGE = { config: ["-c", "merge.conflictStyle=zdiff3"], flags: ["--no-verify"] };

/**
 * DIR-R10, FLW-R3, DIR-D20: the base (main, or the unmerged branch the task stacks on) merged into what the folder given
 * has (the checkout or a worktree on the task's branch, or the corrector's at FLW-R4's detached tip; clean): { merged } (it changed it), { conflict } (aborted: as it
 * was), or { problem } (aborted). `commit`: what to merge, the mailbox's base by default;
 * `options`: mergeCommit's.
 */
const mergeBase = (checkout, branch, base, commit = `origin/${base}`, options = {}) => {
  const before = git(checkout, "rev-parse", "HEAD").out;
  const merge = mergeCommit(checkout, branch, base, commit, options);
  if (merge.status === 0) return { merged: git(checkout, "rev-parse", "HEAD").out !== before };
  const conflicted = git(checkout, "diff", "--name-only", "--diff-filter=U").out;
  // A merge left in progress is aborted; one refused before it began (nothing to abort) leaves the branch as it was.
  if (git(checkout, "rev-parse", "-q", "--verify", "MERGE_HEAD").status === 0) git(checkout, "merge", "--abort");
  if (git(checkout, "rev-parse", "HEAD").out !== before) git(checkout, "reset", "-q", "--hard", before);
  const clean = git(checkout, "rev-parse", "-q", "--verify", "MERGE_HEAD").status !== 0 && git(checkout, "status", "--porcelain").out === "" && git(checkout, "rev-parse", "HEAD").out === before;
  if (!clean) return { problem: `can't merge ${base} into ${branch}, and ${checkout} couldn't be put back as it was` };
  if (conflicted) return { conflict: conflicted.split("\n") };
  const why = merge.status === null ? "timed out" : (merge.err || merge.out).trim().split("\n").at(-1);
  return { problem: `can't merge ${base} into ${branch}: ${why}` };
};

/**
 * ROL-R8, FLW-D22: before a folder leaves the commit it is at on no branch: a commit that no branch holds (someone's, made
 * there) is kept at a ref, said. Null, or why it couldn't be kept: the folder then stays there.
 */
const keepLooseCommit = (folder) => {
  if (git(folder, "branch", "--show-current").out !== "") return null;
  const head = git(folder, "rev-parse", "-q", "--verify", "HEAD");
  if (head.status !== 0 || git(folder, "for-each-ref", "--count=1", "--contains", head.out, "refs/heads", "refs/remotes/origin", "refs/nbs/found").out !== "") return null;
  const ref = `refs/nbs/found/${stamp(new Date())}-head`;
  const kept = git(folder, "update-ref", ref, head.out);
  if (kept.status !== 0) return `the commit ${head.out.slice(0, 12)} in ${folder} is on no branch and couldn't be kept: ${kept.err}`;
  console.log(`${folder} was at ${head.out.slice(0, 12)}, a commit on no branch: kept at ${ref}`);
  return null;
};

/** ROL-R8: before a session starts on a local branch, one strictly behind the mailbox's catches up: its move was refused earlier. */
const catchUpLocalBranch = (checkout, branch) => {
  const [local, pushed] = [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`].map((ref) => git(checkout, "rev-parse", "-q", "--verify", ref));
  if (local.status !== 0 || pushed.status !== 0 || local.out === pushed.out || !contains(checkout, local.out, pushed.out)) return;
  if (git(checkout, "branch", "--show-current").out === branch) leaveBranch(checkout);
  moveLocalBranch(checkout, branch, pushed.out);
};

/** DIR-R3, REV-R5: switches the checkout to the task's branch (new: from its base in the mailbox); null, or why it can't. */
const switchBranch = (checkout, branch, base) => {
  // S6 (review): records of worktrees whose folder is gone would hold their branch.
  git(checkout, "worktree", "prune");
  if (git(checkout, "status", "--porcelain").out) return `uncommitted changes in ${checkout}: nothing starts until they are put away, or committed on a branch of their own`;
  const fetch = git(checkout, "fetch", "-q", "origin");
  if (fetch.status !== 0) return `can't fetch the mailbox: ${fetch.err || "timed out"}`;
  const loose = keepLooseCommit(checkout);
  if (loose !== null) return loose;
  catchUpLocalBranch(checkout, branch);
  const exists = (ref) => git(checkout, "rev-parse", "-q", "--verify", ref).status === 0;
  const args = exists(`refs/heads/${branch}`) ? [branch] : exists(`refs/remotes/origin/${branch}`) ? ["-c", branch, "--track", `origin/${branch}`] : ["-c", branch, "--no-track", `origin/${base}`];
  const result = git(checkout, "switch", "-q", ...args);
  return result.status === 0 ? null : `can't switch to ${branch}: ${result.err}`;
};

/** DIR-D21: a worktree whose attempt ended, removed when clean (its work is on its branch); otherwise kept, said. */
const removeWorktree = (checkout, worktree) => {
  const removed = git(checkout, "worktree", "remove", worktree);
  if (removed.status !== 0) console.log(`the worktree ${worktree} is kept: ${removed.err}`);
};

/** DIR-D21: a task's worktree: `<id>`, then `<id>.2`, `<id>.3`… beside the ones kept (no id holds a dot). */
const worktreePath = (paths, id, number) => join(paths.worktrees, number === 1 ? id : `${id}.${number}`);

/** The worktrees left to a task, any number missing in between. */
const leftWorktrees = (paths, id) => {
  if (!existsSync(paths.worktrees)) return [];
  const isTaskWorktree = (name) => name === id || (name.startsWith(`${id}.`) && /^\d+$/.test(name.slice(id.length + 1)));
  return readdirSync(paths.worktrees).filter(isTaskWorktree).map((name) => join(paths.worktrees, name));
};

/** A left worktree's fate (worktreeFate) with the commit it is at, "" when it has none. `isSafe`: the commit is held elsewhere. */
const leftWorktreeFate = (worktree, branch, isSafe) => {
  const head = git(worktree, "rev-parse", "-q", "--verify", "HEAD");
  const onBranch = git(worktree, "branch", "--show-current").out === branch;
  return { ...worktreeFate({ onBranch, headSafe: head.status === 0 && isSafe(head.out) }), commit: head.out };
};

/** A branch, local or the mailbox's as last fetched, holds the commit. */
const onSomeBranch = (checkout, commit) => git(checkout, "for-each-ref", "--count=1", "--contains", commit, "refs/heads", "refs/remotes/origin").out !== "";

/**
 * DIR-D21, FLW-S8's rule: an earlier attempt's worktree removed when clean and nothing lives in it alone, kept and said
 * with its commit when its HEAD is on no branch: null, or the problem that holds the task.
 */
const clearWorktree = (checkout, item, path) => {
  const status = git(path, "status", "--porcelain");
  if (status.status !== 0) return `${path} is in the way and isn't a worktree of ${checkout}: nothing starts until it is moved`;
  if (status.out) return `${path} has uncommitted changes: nothing starts until they are committed or put away`;
  const fate = leftWorktreeFate(path, item.branch, (commit) => onSomeBranch(checkout, commit));
  if (fate.keep !== undefined) {
    console.log(`${item.id}: the worktree ${path} is kept: ${fate.keep} (at ${fate.commit.slice(0, 12) || "no commit"})`);
    return null;
  }
  const removed = git(checkout, "worktree", "remove", path);
  return removed.status === 0 ? null : `can't remove the earlier worktree ${path}: ${removed.err}`;
};

/**
 * DIR-R6, DIR-D21: a worktree of the checkout for the item, on its branch (local, else the mailbox's, else new from
 * the mailbox's main): { checkout } or { problem }. The worktrees left by earlier attempts are cleared first; the new one
 * takes the first free number.
 */
const prepareWorktree = (paths, item, running, base) => {
  const checkout = paths.checkout;
  const fetch = git(checkout, "fetch", "-q", "origin");
  if (fetch.status !== 0) return { problem: `can't fetch the mailbox: ${fetch.err || "timed out"}` };
  git(checkout, "worktree", "prune");
  for (const left of leftWorktrees(paths, item.id)) {
    const problem = clearWorktree(checkout, item, left);
    if (problem !== null) return { problem };
  }
  let number = 1;
  while (existsSync(worktreePath(paths, item.id, number))) number += 1;
  const path = worktreePath(paths, item.id, number);
  // A branch checked out in the checkout (an earlier run at 1) can't have a worktree: the checkout leaves it.
  if (git(checkout, "branch", "--show-current").out === item.branch) {
    const inCheckout = running.find((task) => task.attempts.at(-1).checkout === undefined);
    if (inCheckout) return { problem: `${item.branch} is checked out in ${checkout}, where ${inCheckout.id} runs: it waits for its end` };
    if (git(checkout, "status", "--porcelain").out) return { problem: `${item.branch} is checked out in ${checkout} with uncommitted changes: nothing starts until they are committed or put away` };
    const detached = git(checkout, "switch", "-q", "--detach");
    if (detached.status !== 0) return { problem: `can't detach ${checkout} from ${item.branch}: ${detached.err}` };
  }
  catchUpLocalBranch(checkout, item.branch);
  mkdirSync(paths.worktrees, { recursive: true });
  const exists = (ref) => git(checkout, "rev-parse", "-q", "--verify", ref).status === 0;
  const branch = item.branch;
  const args = exists(`refs/heads/${branch}`) ? [path, branch] : exists(`refs/remotes/origin/${branch}`) ? ["--track", "-b", branch, path, `origin/${branch}`] : ["--no-track", "-b", branch, path, `origin/${base}`];
  const added = git(checkout, "worktree", "add", "-q", ...args);
  return added.status === 0 ? { checkout: path } : { problem: `can't make a worktree for ${branch}: ${added.err}` };
};

/**
 * A headless claude session started detached in its own process group, its output appended to its log in sessions/:
 * its pid, or undefined when it couldn't start (said on standard error as `<what> failed: …`).
 */
const spawnClaude = (paths, session, { prompt: text, flags, cwd, env, what }) => {
  mkdirSync(paths.sessions, { recursive: true });
  const output = openSync(join(paths.sessions, session), "a");
  const child = spawn("claude", ["-p", text, "--output-format", "stream-json", "--verbose", ...flags], { cwd, detached: true, stdio: ["ignore", output, output], env: { ...process.env, ...env } });
  closeSync(output);
  child.on("error", (error) => console.error(`${what} failed: ${error.message}`));
  // S2a runs by hand: a long-lived loop leaves each ended session a zombie until it exits (reaped by S2b's service).
  if (child.pid !== undefined) child.unref();
  return child.pid;
};

/**
 * DIR-R3: one headless session for the item, detached, its output in the sessions folder: true when it started.
 * FLW-R9: with `correction` ({ file, filePath, fromSuite }), the attempt runs that correction: its prompt and rules, its file named
 * on the attempt and in DIRECTOR_CORRECTION (a new task, FLW-Q6, comes in `tasks` with its `correctionOf`).
 */
const startSession = (paths, project, item, tasks, settings, running, { base, stack, correction }) => {
  const hold = startsHold(paths);
  if (hold !== null) {
    console.log(`${item.id}: not started: ${hold}`);
    return false;
  }
  // S6: above one task at once, each in its own worktree; at one, in the checkout as before. REV-R5: a new branch
  // starts from its base (the unmerged task it stacks on, else main).
  const place = settings.allowedBuilders > 1 ? prepareWorktree(paths, item, running, base) : { problem: switchBranch(paths.checkout, item.branch, base), inCheckout: true };
  if (place.problem) {
    console.log(`${item.id}: ${place.problem}`);
    return false;
  }
  const checkout = place.inCheckout ? paths.checkout : place.checkout;
  // FLW-R3: the base as it is now: its later commits (a correction, a refresh) reach the new attempt.
  const merge = mergeBase(checkout, item.branch, base);
  if (merge.problem) {
    console.log(`${item.id}: ${merge.problem}`);
    return false;
  }
  if (merge.merged) console.log(`${item.id}: ${base} merged into ${item.branch}`);
  if (merge.conflict) console.log(`${item.id}: ${base} conflicts with ${item.branch} (${listed(merge.conflict)}): the session merges it`);
  const conflict = merge.conflict ? { base, files: merge.conflict } : undefined;
  const now = new Date();
  const session = `${stamp(now)}-${process.pid}-${item.id}.jsonl`;
  mkdirSync(paths.tasks, { recursive: true });
  const outcomePath = join(paths.tasks, `${item.id}.outcome.json`);
  if (existsSync(outcomePath)) renameSync(outcomePath, `${outcomePath}.${stamp(now)}`);
  const placeLine = stack ? stackLine(stack, base) : undefined;
  const known = tasks[item.id];
  // DSK-Q4: the rescue commits an earlier attempt left on the branch, for the session to fold into proper commits.
  const fold = foldAdvice(wipCommits(git(checkout, "log", "--format=%s", `origin/${base}..HEAD`).out.split("\n").filter(Boolean), item.id));
  const generalReview = generalReviewText(settings.generalReviewCommand, base);
  const { fullCheckCommand, reuseFullCheck } = settings;
  const told = { project, task: known, outcomePath, place: placeLine, conflict, fullCheckCommand, reuseFullCheck, generalReview, fold };
  // ROL-R16: an interrupted task goes on in its session.
  const continues = correction ? undefined : resumableSession(known);
  const chooseText = () => {
    if (correction) return correctionPrompt({ ...told, branch: item.branch, file: correction.file, filePath: correction.filePath, fromSuite: correction.fromSuite, rules: CORRECTION_RULES });
    return continues ? resumePrompt({ item, outcomePath, merged: merge.merged ? base : undefined, conflict, fold }) : prompt({ ...told, item });
  };
  const pid = spawnClaude(paths, session, {
    prompt: chooseText(),
    flags: [...claudeFlags(settings, "task"), ...(continues ? ["--resume", continues] : [])],
    cwd: checkout,
    env: { DIRECTOR_TASK: item.id, DIRECTOR_BRANCH: item.branch, DIRECTOR_OUTCOME: outcomePath, ...(correction ? { DIRECTOR_CORRECTION: correction.filePath } : {}) },
    what: `${item.id}: the session`,
  });
  // A session that can't start (no claude on the PATH) records no attempt: nothing ran, nothing counts.
  if (pid === undefined) {
    console.log(`${item.id}: claude could not be started: no attempt recorded`);
    return false;
  }
  // REV-R2, R5, REV-D11: this attempt's base and place, kept for its push (a base merged since an earlier attempt is
  // main now, as the prompt said).
  const resumes = correction && known?.state === "blocked" ? known.question : undefined;
  // CUT-R6: a resumed session has the command its first prompt gave, whatever the settings became.
  const commandGiven = continues ? known.attempts.at(-1).generalReviewCommand : settings.generalReviewCommand;
  const started = startAttempt(known, item, { now, session, pid, identity: identityOf(pid), checkout: place.inCheckout ? undefined : checkout, correction: correction?.file, resumes, generalReviewCommand: commandGiven, continues });
  const task = { ...started, base, stack };
  writeTask(paths.tasks, task);
  commitFolder(paths.folder, `director: start ${item.id} (attempt ${task.attempts.length})${correction ? ` for the correction ${correction.file}` : ""}`);
  console.log(`${item.id}: started attempt ${task.attempts.length} on ${item.branch}${base === "main" ? "" : ` (stacked on ${base})`}${place.inCheckout ? "" : ` in ${checkout}`}${correction ? ` for the correction ${correction.file}` : ""}${continues ? ", going on in the interrupted session" : ""} (session ${session})`);
  return true;
};

// ---- FLW-S2: done branches follow their base ----

/**
 * FLW-R4: the mailbox's branches and their tips. Fetched first; a dry run reads them with ls-remote (no fetch, nothing
 * changed), a tip it doesn't hold then counting as not contained. The one exception: dryRunMain (FLW-R15) fetches
 * main's objects, no ref moved, to see a merge since the last fetch.
 */
const mailboxTips = (checkout, dryRun, flags = []) => {
  if (dryRun) {
    const heads = git(checkout, "ls-remote", "--heads", "origin");
    if (heads.status !== 0) return null;
    return new Map(heads.out.split("\n").filter(Boolean).map((line) => line.split("\t")).map(([sha, ref]) => [ref.replace(/^refs\/heads\//, ""), sha]));
  }
  return git(checkout, "fetch", "-q", ...flags, "origin").status === 0 ? fetchedTips(checkout) : null;
};

/** The checkout, always first, and its worktrees: { folder, ref }, `ref` undefined on a detached HEAD. */
const worktreesOf = (checkout) =>
  git(checkout, "worktree", "list", "--porcelain")
    .out.split("\n\n")
    .map((entry) => entry.split("\n"))
    .map(([folder, ...rest]) => ({ folder: folder.replace(/^worktree /, ""), ref: rest.find((line) => line.startsWith("branch "))?.replace(/^branch /, "") }));

/** The first of these worktrees (worktreesOf) that has the branch checked out, its folder; null when none. */
const folderOn = (worktrees, branch) => worktrees.find(({ ref }) => ref === `refs/heads/${branch}`)?.folder ?? null;

/**
 * ROL-R8: the local branch moved to the new tip by compare-and-swap, when it was behind it and is checked out nowhere:
 * else left, said. Never a throw: the push it follows is recorded already (review).
 */
const moveLocalBranch = (checkout, branch, tip) => {
  const local = git(checkout, "rev-parse", "-q", "--verify", `refs/heads/${branch}`);
  if (local.status !== 0 || local.out === tip) return;
  const checkedOutIn = folderOn(worktreesOf(checkout), branch);
  const moved = () => {
    const update = git(checkout, "update-ref", `refs/heads/${branch}`, tip, local.out);
    return update.status === 0 ? null : update.err || `update-ref exit ${update.status}`;
  };
  const why = checkedOutIn !== null ? `checked out in ${checkedOutIn}` : !contains(checkout, local.out, tip) ? "commits the mailbox hasn't" : moved();
  if (why !== null) console.log(`${branch}: the local branch is left at ${local.out.slice(0, 12)} (${why})`);
};

/** FLW-R4, R5: a tip pushed to the mailbox's branch: null, or { reason } it wasn't, `refused` when the mailbox said no. `flags`: git push's. */
const pushTip = (checkout, tip, branch, flags = []) => {
  const push = git(checkout, "push", "-q", ...flags, "origin", `${tip}:refs/heads/${branch}`);
  if (push.status === 0) return null;
  return { refused: isPushRefused(push.err), reason: `the push to the mailbox failed: ${push.err.split("\n").filter(Boolean).slice(-2).join(" ") || `exit ${push.status}`}` };
};

// ---- ROL-R8: the corrector's worktree ----

/** An absolute path git knows in a folder (git rev-parse's options), "" when there is none. */
const gitPathOf = (folder, ...what) => git(folder, "rev-parse", "--path-format=absolute", ...what).out;

/** Whether a folder is the checkout, or a worktree of its repository. */
const isWorktreeOf = (checkout, folder) =>
  // Without its .git, git would act on a repository above the folder, if there is one.
  existsSync(join(folder, ".git")) && gitPathOf(folder, "--git-common-dir") === gitPathOf(checkout, "--git-common-dir");

/** Whether a folder is a worktree of the checkout's repository that git can work in: at a commit, no lock left by a killed git. */
const isUsableWorktree = (checkout, folder) => {
  if (!isWorktreeOf(checkout, folder)) return false;
  if (existsSync(gitPathOf(folder, "--git-path", "index.lock"))) return false;
  return [["rev-parse", "-q", "--verify", "HEAD"], ["status", "--porcelain"]].every((args) => git(folder, ...args).status === 0);
};

/**
 * ROL-D22: what ends an operation left open in the corrector's worktree; each does nothing when there is none. git switch
 * refuses to leave a rebase, a cherry-pick or revert of several commits, or an am, and git reset ends none of them. A rebase
 * and a bisect go back to the commit they started from, which may have no other name (keepLooseCommit then sees it); the
 * second command of each is for when it can't.
 */
const OPEN_OPERATIONS = [["rebase", "--abort"], ["rebase", "--quit"], ["cherry-pick", "--quit"], ["am", "--quit"], ["bisect", "reset"], ["bisect", "reset", "HEAD"]];

/**
 * ROL-R8: the corrector's one worktree, made when it is missing; a broken one is renamed beside (it may hold someone's
 * files), said, and made again. A merge left in progress, by a loop killed in a refresh, is undone. Null, or why there is none.
 * What a session left open is ended (OPEN_OPERATIONS).
 */
const prepareCorrector = ({ checkout, corrector }) => {
  if (isUsableWorktree(checkout, corrector)) {
    if (mergeInProgress(corrector)) git(corrector, "reset", "-q", "--hard");
    for (const args of OPEN_OPERATIONS) git(corrector, ...args);
    return null;
  }
  if (existsSync(corrector)) {
    const aside = `${corrector}.broken-${stamp(new Date())}`;
    try {
      renameSync(corrector, aside);
    } catch (error) {
      return `${corrector} is no usable worktree of ${checkout}, and can't be put aside: ${error.message}`;
    }
    console.log(`${corrector} is no usable worktree of ${checkout}: kept as ${aside}, to remove by hand, and made again`);
    // Its record follows it, when it still has one: the new worktree would take it, and git run in the old folder would act on the new.
    git(checkout, "worktree", "repair", aside);
  }
  // The record of a worktree whose folder is gone would hold its place.
  git(checkout, "worktree", "prune");
  // --force twice: a git killed while it made the worktree leaves its record locked.
  const added = git(checkout, "worktree", "add", "-q", "--force", "--force", "--detach", corrector, "origin/main");
  return added.status === 0 ? null : `can't make the worktree ${corrector}: ${added.err || "timed out"}`;
};

/**
 * ROL-R9: what an earlier job left uncommitted in the corrector's worktree, named, then removed; what git ignores (installed
 * dependencies, built output) stays. Null, or what git keeps: a repository made there, whose commits may be nowhere else.
 */
const clearCorrector = ({ corrector }) => {
  const filesLeft = () => git(corrector, "status", "--porcelain").out.split("\n").filter(Boolean);
  const left = filesLeft();
  if (left.length === 0) return null;
  console.log(`${corrector}: clearing the files an earlier job left: ${left.join(", ")}`);
  git(corrector, "reset", "-q", "--hard");
  git(corrector, "clean", "-q", "-f", "-d");
  const still = filesLeft();
  return still.length > 0 ? `files left in ${corrector} that git doesn't remove (${listed(still)}): to remove by hand, or to move elsewhere` : null;
};

/** ROL-R8, R9: the corrector's worktree made ready for a job (a refresh, an upkeep or impact session): made or put right, then cleared. Null, or why none can start there. */
const readyCorrector = (paths) => prepareCorrector(paths) ?? keepLooseCommit(paths.corrector) ?? clearCorrector(paths);

/**
 * FLW-R4, ROL-R8: one branch refreshed in the corrector's worktree, on a detached HEAD at its mailbox tip (the local
 * branch untouched until the push): the base merged in, the check, the push. { tip } pushed, { upkeep } (FLW-R5: the
 * conflict or the check's failure, for an upkeep session), { reason } it can't follow, or { later } (why the push failed for
 * now, not refused: tried again at the next step, ROL-D23).
 */
const refreshBranch = (paths, task, settings, base, baseTip) => {
  const { corrector } = paths;
  const detached = git(corrector, "switch", "-q", "--detach", `origin/${task.branch}`);
  if (detached.status !== 0) return { reason: `can't check out its tip: ${detached.err}` };
  const merge = mergeBase(corrector, task.branch, base, baseTip, CORRECTOR_MERGE);
  // FLW-R5: a conflict or a failing check needs judgment: an upkeep session.
  if (merge.conflict) return { upkeep: { kind: "conflict", files: merge.conflict } };
  if (merge.problem) return { reason: merge.problem };
  // REV-R3: read before the check, which may move HEAD: the commit checked is the one pushed.
  const tip = mustGit(corrector, "rev-parse", "HEAD");
  // FLW-Q3, CHK-R6: the light check (checkCommand) on every refreshed branch; the full one comes once for its stack (checkNextStack).
  const failure = runCheck(paths, task, settings, corrector);
  if (failure !== null) return { upkeep: { kind: "check", reason: failure } };
  // ROL-D23: no pre-push hook: what one needs may not be installed here, and a push that always fails would hold the walk for good.
  const unpushed = pushTip(corrector, tip, task.branch, ["--no-verify"]);
  if (unpushed === null) return { tip };
  return unpushed.refused ? { reason: unpushed.reason } : { later: unpushed.reason };
};

// ---- CHK-D8: one full check per refreshed stack, on its top ----

/** CHK-R6: a pushed tip's full check written on the branch: its review copy, then its record; whether it was. */
const recordFullCheck = (paths, task, tip, fields) => {
  // CHK-D7: the refresh's push wrote the copy before this check ran. Before the record: once it is there, the check isn't
  // run again, so a loop that dies in between would lose the line. Whatever the result: one a lost run left goes.
  tryWrite(`${task.id}: its review copy`, () => writeReviewCopy(paths, task, paths.checkout, tip, fields.note));
  return tryWrite(`${task.id}: its checks record`, () => writeChecksRecord(paths, task, { sha: tip, level: "full", ...fields }));
};

/**
 * CHK-D8: what each stack's verdicts already say of its other branches (coveredBy), written on them, each at its own tip:
 * the pass of a branch above, or a failure below. No check runs. Left to the caller to commit; whether anything was written.
 */
const recordCovered = (paths, settings, { tasks, tips, stacks, recordOf, verdictOf, isDocumentsOnly }) => {
  const plans = stacks.filter((stack) => !stackWaits(stack, tasks)).map((stack) => stackPlan(stack, verdictOf, isDocumentsOnly));
  let wrote = false;
  for (const { id, by, result } of coveredBy(plans)) {
    const { log, note: noteAbove } = recordOf(by);
    const note = result === "pass" ? throughNote(tasks[by].branch, noteAbove) : belowFailsNote(tasks[by].branch);
    if (!recordFullCheck(paths, tasks[id], tips.get(tasks[id].branch), { checkCommand: settings.fullCheckCommand, result, log, note })) continue;
    console.log(`${id}: ${note}`);
    wrote = true;
  }
  return wrote;
};

/** CHK-D8: the status file's `fullChecks`: the refreshed branches whose tip has no full check yet, or failed it; absent when there is none. */
const recordFullChecks = (paths, { tasks, tips, stacks, verdictOf, isDocumentsOnly }) => {
  const lacking = codeBranches([...new Set(stacks.flat())], isDocumentsOnly)
    .filter((id) => verdictOf(id) !== "pass")
    .map((id) => ({ branch: tasks[id].branch, tip: tips.get(tasks[id].branch), check: verdictOf(id) === "fail" ? "failed" : UNCHECKED }));
  recordStatusField(paths, "fullChecks", lacking.length ? lacking : undefined);
};

/**
 * CHK-D8: the done tasks whose branch is no base for a new item: `unchecked` (no full check of its tip yet), `failing` (it
 * failed), on the mailbox as last fetched, as `merged` is; documents are what the code below them is (CHK-D13). None without a full check command: its hold is what is said (CHK-R3).
 */
const fullChecksMissing = (paths, { fullCheckCommand }, merged) => {
  if (fullCheckCommand === null) return {};
  const read = readStacks(paths, fetchedTips(paths.checkout), merged);
  const withVerdict = (verdict) => new Set(read.stacks.flatMap((stack) => stack.filter((id) => baseVerdict(stack, id, read) === verdict)));
  return { unchecked: withVerdict(undefined), failing: withVerdict("fail") };
};

/** FLW-D12: the tips whose arrival in main says a task is merged: its work tip, its tip. */
const tipsOf = (task) => [workTipOf(task), task.tip].filter((tip) => tip !== undefined);

/** FLW-D12: whether main, as last fetched, holds the task's pushed work. */
const isInMain = (checkout) => (task) => tipsOf(task).some((tip) => contains(checkout, tip, "origin/main"));

/** CHK-D8: whether the mailbox moved since the refreshes: a merged branch to retire, or a branch that no longer holds its base. */
const refreshesDue = (checkout, { tasks, tips }, merged) =>
  [...merged].some((id) => !isRetired(tasks[id])) || followOrder(tasks, merged).some((id) => followDueIn(checkout, tips, tasks[id], followBase(tasks[id], tasks, merged)).decision === "refresh");

/** CHK-D8: a judged full check of `task` written, on its branch and on those of the stacks it covers; whether it was. */
const recordStackCheck = (paths, settings, { task, stack, tips, merged }, { failure, recordExtras }) => {
  const tip = tips.get(task.branch);
  const result = failure === null ? "pass" : "fail";
  if (!recordFullCheck(paths, task, tip, { checkCommand: settings.fullCheckCommand, result, ...recordExtras })) return false;
  console.log(`${task.id}: its full check ${failure === null ? "passed: the branch is ready" : `failed: ${failure.reason}`}`);
  const judged = readStacks(paths, tips, merged);
  recordCovered(paths, settings, judged);
  recordFullChecks(paths, readStacks(paths, tips, merged));
  commitFolder(paths.folder, `director: ${task.id} full check ${result} at ${tip.slice(0, 12)}`.slice(0, 200));
  const { fault } = stackPlan(stack, judged.verdictOf, judged.isDocumentsOnly);
  if (fault !== undefined && codeBranches(stack, judged.isDocumentsOnly).length > 1) console.log(`${fault}: ${judged.tasks[fault].branch} is the lowest branch of its stack that fails the full check`);
  return true;
};

/**
 * CHK-D8: one judged run of the full check, on the first stack that needs one (stackToCheck), in a clean copy of the
 * branch's tip; ended if it, or a branch below it, is merged meanwhile (what is left of the stack then moves). The mailbox
 * is read again first: only the last tips are checked. A run that can't be judged (exit 75, no copy, no record) is said,
 * its task added to `unjudged` (the step's own set), and the next stack is tried. Nothing is pushed. Never throws.
 * Returns whether the step was used: a run judged or ended, or the mailbox moved, so that the refreshes come first (not when
 * they can't go on, readyCorrector: the roadmap doesn't wait for them, ROL-D21), or a correction arrived during a run
 * that wasn't judged.
 */
const checkNextStack = (paths, settings, { dryRun, ids, unjudged = new Set() }) => {
  if (settings.fullCheckCommand === null || startsHold(paths) !== null) return false;
  const checkout = paths.checkout;
  const tips = mailboxTips(checkout, dryRun);
  if (tips === null) return false;
  const merged = mergedTasks(checkout, readTasks(paths.tasks), { fetch: false });
  const read = readStacks(paths, tips, merged);
  const next = stackToCheck(read, ids, unjudged);
  if (next === undefined) return false;
  const { stack, task } = next;
  if (dryRun) {
    console.log(`(dry run) ${task.id}: would run the full check of ${task.branch}`);
    return true;
  }
  if (refreshesDue(checkout, read, merged)) {
    // The refreshes can't go on: neither can the checks, and the roadmap doesn't wait for them.
    const problem = readyCorrector(paths);
    if (problem !== null) {
      console.log(`the full checks wait: ${problem}`);
      return false;
    }
    console.log("the full checks wait: the mailbox moved: the done branches follow it first");
    return true;
  }
  const tip = tips.get(task.branch);
  const pendingBefore = new Set(pendingCorrections(paths));
  console.log(`${task.id}: the full check of ${task.branch} at ${tip.slice(0, 12)}${stack.length === 1 ? "" : `, for its stack (${listed(stack.map((id) => read.tasks[id].branch))})`}`);
  const checked = stack.slice(0, stack.indexOf(task.id) + 1).map((id) => read.tasks[id]);
  const run = runFullCheck(paths, task, settings, checkout, tip, { watch: { checkout, tips: checked.flatMap(tipsOf) } });
  if (run.merged) {
    const gone = checked.filter(isInMain(checkout));
    console.log(`${task.id}: its full check is ended: ${listed(gone.map((one) => one.branch))} was merged meanwhile`);
    return true;
  }
  // A code failure (the verdict keeps the check for a retry's prompt) is a verdict on the tip; the environment's
  // (exit 75), a clean copy that couldn't be made, a watcher that died are not.
  const isJudged = run.failure === null || (run.failure.result === "failed" && run.failure.check !== undefined);
  if (isJudged && recordStackCheck(paths, settings, { task, stack, tips, merged }, run)) return true;
  if (!isJudged) console.log(`${task.id}: its full check could not be judged, tried again later: ${run.failure.reason}`);
  unjudged.add(task.id);
  // FLW-R8: a correction sent meanwhile goes first, at the next step; one that waited already can't start now (ROL-D23).
  return pendingCorrections(paths).some((file) => !pendingBefore.has(file)) || checkNextStack(paths, settings, { dryRun, ids, unjudged });
};

// ---- CHK-D10: the big tests, one run at a time in their queue ----

const readQueue = (paths) => parseQueue(readIfPresent(join(paths.folder, SUITE_QUEUE)));
const runningSuite = (entries) => entries.find((entry) => entry.run !== undefined);

/** The queue written when it changed, and the status file's `suite` from it; `when` and `failed` (suiteStatus's) as the status has them unless given. */
const saveQueue = (paths, entries, { when, failed } = {}) => {
  const path = join(paths.folder, SUITE_QUEUE);
  const text = `${JSON.stringify({ entries }, null, 2)}\n`;
  if (readIfPresent(path) !== text) writeWhole(paths.folder, path, text);
  const known = readStatus(paths).suite;
  recordStatusField(paths, "suite", suiteStatus({ when: when ?? known?.when, entries, failed: failed ?? known?.failed ?? [] }));
};

/** A branch's record of its big tests written whole; whether it was. */
const writeSuiteRecord = (paths, branch, record) =>
  tryWrite(`${branch}: the record of its big tests`, () => {
    const path = join(paths.folder, suiteRecordPath(branch));
    mkdirSync(dirname(path), { recursive: true });
    writeWhole(paths.folder, path, `${JSON.stringify(record, null, 2)}\n`);
  });

/** A task's corrections, pending, ended and refused: `names`, whatever is there, and `files`, { name, text } each (FLW-D19: a folder or a link is no correction). */
const correctionsOf = (paths, id) => {
  const entries = ["", "done", "refused"]
    .map((sub) => join(correctionsFolder(paths), sub))
    .filter((folder) => existsSync(folder))
    .flatMap((folder) => readdirSync(folder, { withFileTypes: true }))
    .filter(({ name }) => isCorrectionOf(name, id));
  const files = entries.filter((entry) => entry.isFile()).map(({ name, parentPath }) => ({ name, text: readFileSync(join(parentPath, name), "utf8") }));
  return { names: entries.map(({ name }) => name), files };
};

/**
 * CHK-R5, CHK-D11: what the branch at fault of a stack gets (nextOnFault): the loop's own correction, written among the user's and
 * run as one, or, after suiteCorrections of them, its record that says it is failing. The file before the record: the count is the
 * files'. Whether anything was written.
 */
const correctFault = (paths, { suiteCommand, suiteCorrections: limit }, { id, branch }, record, dryRun) => {
  const { names, files } = correctionsOf(paths, id);
  const next = nextOnFault(record, { command: suiteCommand, made: suiteCorrectionsMade(files, id), limit });
  if (next === null) return false;
  if (dryRun) {
    console.log(`(dry run) ${id}: would ${next.correct === undefined ? `record ${branch} as failing the big tests` : `write correction ${next.correct} of at most ${limit} for ${branch}`}`);
    return false;
  }
  if (next.correct === undefined) {
    const wrote = writeSuiteRecord(paths, branch, { ...record, state: "failing", corrections: next.failing });
    if (wrote) console.log(`${id}: suite failing: ${branch} fails the big tests after ${next.failing} correction${next.failing === 1 ? "" : "s"}, nothing more is tried on it; log: ${record.log}`);
    return wrote;
  }
  const { sha: tip, kind: command, note, log } = record;
  const file = suiteCorrectionName(new Date(), id, names);
  const text = suiteCorrectionText({ branch, tip, number: next.correct, limit, command, note, log, logText: readFrom(log, 0) });
  const isWritten = tryWrite(`corrections/${file}`, () => {
    mkdirSync(correctionsFolder(paths), { recursive: true });
    writeWhole(paths.folder, join(correctionsFolder(paths), file), text);
  });
  if (!isWritten) return false;
  console.log(`${id}: ${branch} is the lowest branch of its stack that fails the big tests: correction ${next.correct} of at most ${limit} written: ${file}`);
  writeSuiteRecord(paths, branch, { ...record, state: "correcting", corrections: next.correct });
  return true;
};

/** CHK-D11: the record of a blocked task whose own correction asked the user says failed again: nothing corrects it any more. Whether any was written. */
const releaseBlocked = (paths, tasks) =>
  Object.values(tasks)
    .filter((task) => task.state === "blocked")
    .map(({ branch }) => ({ branch, record: readSuiteRecord(paths, branch) }))
    .filter(({ record }) => record?.state === "correcting")
    .map(({ branch, record }) => writeSuiteRecord(paths, branch, { ...record, state: "failed" }))
    .includes(true);

/**
 * CHK-D11: what the big tests' failures call for, written: each branch at fault corrected, or said to be failing
 * (correctFault); the blocked ones released. `records`: each delivered task's, by id. Returns what was written, in words for
 * the folder's commit, or null.
 */
const actOnFaults = (paths, settings, view, records, dryRun) => {
  const { tasks } = view;
  const atFault = suiteFaults(view).filter((id) => correctFault(paths, settings, tasks[id], records.get(id), dryRun));
  const isReleased = !dryRun && releaseBlocked(paths, tasks);
  if (atFault.length > 0) return `the big tests fail on ${listed(atFault.map((id) => tasks[id].branch))}`;
  return isReleased ? "a correction of what the big tests fail on is blocked" : null;
};

/** CHK-D12: the requests for the big tests, the oldest first: { name, request }, `request` null when it can't be read. */
const readSuiteRequests = (paths) =>
  readdirSync(paths.folder)
    .filter((name) => name.startsWith(SUITE_REQUEST))
    .sort()
    .map((name) => {
      try {
        return { name, request: parseSuiteRequest(readFileSync(join(paths.folder, name), "utf8"), new Date()) };
      } catch {
        return { name, request: null };
      }
    });

/** CHK-D12: the status file's `suiteRequests`, { at, branch? } each: absent when there is none. */
const recordSuiteRequests = (paths, dryRun) => {
  const requests = readSuiteRequests(paths).flatMap(({ request }) => request ?? []);
  if (!dryRun) recordStatusField(paths, "suiteRequests", requests.length > 0 ? requests : undefined);
};

/** CHK-D12: requests that ask for nothing more, { name, request, why } each, said and removed. */
const endSuiteRequests = (paths, over, dryRun) => {
  for (const { name, request, why } of over) {
    console.log(`${dryRun ? "(dry run) " : ""}${request === null ? `the request ${name}` : `the big tests asked for ${requestTarget(request)}`}: ${why}`);
    if (!dryRun) tryWrite(name, () => rmSync(join(paths.folder, name), { force: true }));
  }
  if (over.length > 0) recordSuiteRequests(paths, dryRun);
};

/** CHK-D10: the folder of the results, there before any run: the host knows by it that this loop runs the big tests. */
const makeSuitesFolder = (paths, { suiteCommand }) => {
  const suites = join(paths.folder, SUITES);
  if (suiteCommand !== null && !existsSync(suites)) tryWrite(SUITES, () => mkdirSync(suites));
};

/** CHK-D13: the record of the big tests of each branch that changes only documents, for its tip, where it isn't there yet. Whether any was written. */
const recordSuiteNotNeeded = (paths, { suiteCommand }, { tasks, tips, records, suiteVerdictOf, isDocumentsOnly }) =>
  [...records.keys()]
    .filter((id) => isDocumentsOnly(id) && suiteVerdictOf(id) !== "passed")
    .map((id) => writeSuiteRecord(paths, tasks[id].branch, suiteNotNeeded({ tip: tips.get(tasks[id].branch), command: suiteCommand, at: new Date() })))
    .includes(true);

/**
 * CHK-D10, CHK-D11: the queue brought up to what the delivered branches need now, a failed stack's trace included, on the
 * mailbox as last fetched, what was asked for first (CHK-D12); gone once the project names no big tests. Then the branches at fault are acted on (actOnFaults: a
 * correction may be written). Returns the queue's entries.
 */
const queueSuites = (paths, settings, dryRun) => {
  const before = readQueue(paths);
  const requests = readSuiteRequests(paths);
  const refusalOf = (request) => {
    if (settings.suiteCommand === null) return "suiteCommand is not set";
    return request === null ? "it can't be read, or its time is still to come" : undefined;
  };
  const refused = requests.map((one) => ({ ...one, why: refusalOf(one.request) })).filter(({ why }) => why !== undefined);
  endSuiteRequests(paths, refused, dryRun);
  const open = requests.filter(({ request }) => refusalOf(request) === undefined);
  if (settings.suiteCommand === null && before.length === 0) {
    if (!dryRun && existsSync(join(paths.folder, SUITE_QUEUE))) {
      rmSync(join(paths.folder, SUITE_QUEUE), { force: true });
      recordStatusField(paths, "suite", undefined);
    }
    return [];
  }
  const view = readSuiteView(paths, settings);
  // Left as they are: no branch read isn't no branch left to run.
  if (view === null) {
    console.log("the big tests wait: the mailbox's branches can't be read");
    return [];
  }
  const { tasks, records, suiteVerdictOf, isDocumentsOnly } = view;
  const isNoted = settings.suiteCommand !== null && !dryRun && recordSuiteNotNeeded(paths, settings, view);
  const answers = askedSuites(view, open.map(({ request }) => request));
  endSuiteRequests(paths, answers.flatMap(({ isOver, why }, index) => (isOver ? { ...open[index], why } : [])), dryRun);
  const wanted = settings.suiteCommand === null ? [] : withAsked(wantedSuites(view), askedEntries(answers));
  const entries = queueAfter(before, wanted, new Date());
  const acted = actOnFaults(paths, settings, view, records, dryRun);
  const recordNow = (id) => (acted === null ? records.get(id) : readSuiteRecord(paths, tasks[id].branch));
  const failed = [...records.keys()]
    .filter((id) => suiteVerdictOf(id) === "failed" && !isDocumentsOnly(id))
    .map((id) => {
      const { sha: tip, at, log, state } = recordNow(id);
      return { branch: tasks[id].branch, tip, at, log, ...(state === "failed" ? {} : { state }) };
    });
  if (!dryRun) tryWrite(SUITE_QUEUE, () => saveQueue(paths, entries, { when: settings.suiteWhen, failed }));
  const written = acted ?? (isNoted ? "no big tests for documents only" : null);
  if (written !== null) tryWrite("the director's folder commit", () => commitFolder(paths.folder, `director: ${written}`.slice(0, 200)));
  return entries;
};

/**
 * CHK-D10: an entry's run started in its copy, and written in the queue first: a loop that dies meanwhile finds it there. Null
 * when it runs, else why not. Ended when a branch it covers is merged, or at the end of the entry's hours.
 */
const launchSuite = (paths, entries, entry, run) => {
  const { notBefore: _earlier, reason: _why, ...kept } = entry;
  const withRun = (started) => entries.map((one) => (one === entry ? { ...kept, run: started } : one));
  const tasks = readTasks(paths.tasks);
  const watched = { command: run.command, timeoutMs: runTimeLeft(run, new Date()), checkout: paths.checkout, tips: entry.covers.flatMap(({ id, tip }) => [tip, ...tipsOf(tasks[id] ?? {})]), endsLeftovers: true };
  // Its own Compose project, as the builders' proof ran it: sessions may work beside it.
  const env = { ...process.env, COMPOSE_PROJECT_NAME: composeProjectOf(run.copy) };
  const answer = join(paths.folder, SUITE_ANSWER);
  let identity;
  try {
    // First: a loop that dies before the start would take an earlier run's answer for this one's.
    rmSync(answer, { force: true });
    saveQueue(paths, withRun({ ...run, bootId: bootId() }));
    identity = startSuiteRun(watched, { cwd: run.copy, env, log: run.log, answer });
    saveQueue(paths, withRun({ ...run, ...identity }));
    return null;
  } catch (error) {
    // Running but not written, it would be unknown to the next step.
    if (identity !== undefined) stopSuiteRun(identity);
    return `it could not be started: ${String(error.message ?? error).split("\n")[0]}`;
  }
};

/** CHK-D10: an entry whose run said nothing of the code: back to waiting, for an hour, so that no task waits for it meanwhile. Whether it was written. */
const postponeSuite = (paths, entries, entry, reason) => {
  const { run: _ended, ...waiting } = entry;
  const notBefore = new Date(Date.now() + RETRY_MS).toISOString();
  console.log(`${entry.id}: the big tests could not be judged, tried again after ${notBefore}: ${reason}`);
  return tryWrite(SUITE_QUEUE, () => saveQueue(paths, entries.map((one) => (one === entry ? { ...waiting, notBefore, reason } : one))));
};

/**
 * CHK-D10: the next entry's run started (nextEntry), in a clean copy of its tip; with sessions running, only where the
 * builders' proof had the big tests beside. Returns whether the step was used: a run started, or held by a stop, a pause or
 * the disk; not one that couldn't start, so that it holds no task.
 */
const startSuite = (paths, settings, entries, { running, ids, dryRun }) => {
  if (running.length > 0 && !settings.suiteBeside) return false;
  const entry = nextEntry(entries, { now: new Date(), ids });
  // Read again: one may have started earlier in this step.
  if (entry === undefined || runningSuite(readQueue(paths)) !== undefined) return false;
  const { id, branch, tip, covers } = entry;
  if (dryRun) {
    console.log(`(dry run) ${id}: would run the big tests of ${branch}`);
    return true;
  }
  if (startsHold(paths) !== null || diskHeld(paths, running, dryRun)) return true;
  // A name no task can have: a task's own copy is named by its id.
  const copy = cleanCopy(paths.checkout, tip, "queue.suite");
  const now = new Date();
  const run = { number: 1, runs: settings.fullCheckRuns, hours: settings.suiteHours, command: settings.suiteCommand, startedAt: now.toISOString(), log: join(paths.sessions, `${stamp(now)}-${process.pid}-suite.${id}.check.log`), copy: copy.path };
  const problem = copy.problem === undefined ? launchSuite(paths, entries, entry, run) : `its clean copy could not be made: ${copy.problem}`;
  if (problem !== null) {
    if (copy.path !== undefined) dropCleanCopy(paths.checkout, copy.path);
    postponeSuite(paths, entries, entry, problem);
    return false;
  }
  console.log(`${id}: the big tests of ${branch} at ${tip.slice(0, 12)}${covers.length === 1 ? "" : `, for its stack (${listed(covers.map((one) => one.branch))})`}`);
  commitFolder(paths.folder, `director: the big tests of ${branch} started at ${tip.slice(0, 12)}`.slice(0, 200));
  return true;
};

/** CHK-D12: the entries asked for whose stack's full check could not be run or judged: put off, as a run that judged nothing, so that no item waits for them. */
const putOffUnchecked = (paths, entries) => {
  const notBefore = new Date(Date.now() + RETRY_MS).toISOString();
  const reason = "the full check of their stack could not be run or judged";
  const isUnchecked = ({ asked, waits }) => asked !== undefined && waits === FULL_CHECK_FIRST;
  for (const { id } of entries.filter(isUnchecked)) console.log(`${id}: the big tests asked for are put off until ${notBefore}: ${reason}`);
  tryWrite(SUITE_QUEUE, () => saveQueue(paths, entries.map((entry) => (isUnchecked(entry) ? { ...entry, notBefore, reason } : entry))));
};

/**
 * CHK-D12: what was asked for, before any new item: its run started, or the full check its stack needs first. Returns whether the
 * step was used, or nothing may start until the running sessions end: the big tests run beside them only with a proof.
 */
const askedStep = (paths, settings, entries, { running, unjudged, dryRun }) => {
  const next = askedNext(entries, new Date());
  if (next === null) return false;
  const isAlone = running.length === 0;
  if (!isAlone && !(next.run !== undefined && settings.suiteBeside)) {
    if (running.length < settings.allowedBuilders) console.log("the big tests asked for wait for the running sessions to end: nothing new starts before them");
    return true;
  }
  if (next.run !== undefined) return startSuite(paths, settings, entries, { running, dryRun });
  if (checkNextStack(paths, settings, { dryRun, ids: next.checkFirst, unjudged })) return true;
  // A stop or a pause requested meanwhile is no reason to wait an hour.
  if (!dryRun && startsHold(paths) === null) putOffUnchecked(paths, entries);
  return false;
};

/** CHK-D10: a verdict written on each branch it is for (suiteRecords); whether all were. */
const recordSuite = (paths, entry, { state, note }, at) => {
  const { command, log } = entry.run;
  const verdictOf = (id) => {
    const { branch, tip } = entry.covers.find((member) => member.id === id);
    return suiteVerdict(readSuiteRecord(paths, branch), tip);
  };
  return suiteRecords(entry, { state, note, at, command, log }, verdictOf).every(({ branch, record }) => writeSuiteRecord(paths, branch, record));
};

/**
 * CHK-D10: the run under way, judged once it has ended, or ended by a stop request (its entry then keeps its place): "running",
 * "settled", "unsaved" (settled, but the queue can't be written: judged again at the next step), or null when there was none. A
 * failed one is run once more in the same copy (CHK-D7), put back at the tip. `suiteCommand`: the project's present one,
 * undefined when its settings can't be read: a run of another command is ended, and says nothing.
 */
const settleSuite = (paths, { suiteCommand, stopRequested, dryRun }) => {
  const entries = readQueue(paths);
  const entry = runningSuite(entries);
  if (entry === undefined) return null;
  const { id, branch, tip, run } = entry;
  const alive = isSuiteRunAlive(run);
  const isUnwanted = suiteCommand !== undefined && suiteCommand !== run.command;
  if (alive && !stopRequested && !isUnwanted) return "running";
  if (dryRun) {
    console.log(`(dry run) ${id}: would ${alive ? "end" : "judge"} the big tests of ${branch}`);
    return "running";
  }
  if (alive) stopSuiteRun(run);
  const answerPath = join(paths.folder, SUITE_ANSWER);
  const answer = readSuiteRunEnd(run, answerPath);
  const judged = runEnd(run, answer);
  if (judged.again && !stopRequested && !isUnwanted) {
    const problem = runTimeLeft(run, new Date()) === 0 ? "no time is left" : restoreCopy(run.copy, tip);
    const second = { ...run, number: 2, firstLog: run.log, log: run.log.replace(/\.log$/, ".2.log") };
    console.log(`${id}: the big tests failed (${judged.reason}): ${problem === null ? "run once more" : `no second run: ${problem}`}`);
    const notStarted = problem === null ? launchSuite(paths, entries, entry, second) : problem;
    if (notStarted === null) return "running";
    if (problem === null) console.log(`${id}: no second run: ${notStarted}`);
  }
  dropCleanCopy(paths.checkout, run.copy);
  // No second run could be: the first one's failure stands.
  const end = judged.again ? runEnd({ ...run, runs: 1 }, answer) : judged;
  const others = entries.filter((one) => one !== entry);
  const save = (left, given) => tryWrite(SUITE_QUEUE, () => saveQueue(paths, left, given));
  const settle = () => {
    if (isUnwanted) {
      console.log(`${id}: the big tests are ended: suiteCommand is no longer the command they run`);
      return save(others);
    }
    if (stopRequested && (judged.again || judged.unjudged !== undefined)) {
      const { run: _ended, ...waiting } = entry;
      console.log(`${id}: the big tests of ${branch} are ended by the stop: they run again at the next start`);
      return save([waiting, ...others]);
    }
    if (end.merged) {
      console.log(`${id}: the big tests are ended: a branch they cover was merged meanwhile`);
      return save(others);
    }
    if (end.unjudged !== undefined) return postponeSuite(paths, entries, entry, end.unjudged);
    const at = new Date();
    if (!recordSuite(paths, entry, end, at)) return postponeSuite(paths, entries, entry, "their record could not be written");
    console.log(`${id}: ${verdictText(end)}`);
    const failed = (readStatus(paths).suite?.failed ?? []).filter((one) => one.branch !== branch);
    return save(others, { failed: end.state === "failed" ? [...failed, { branch, tip, at: at.toISOString(), log: run.log }] : failed });
  };
  // Its answer stays until the queue is written: the next step judges it again from it.
  if (!settle()) return "unsaved";
  rmSync(answerPath, { force: true });
  tryWrite("the director's folder commit", () => commitFolder(paths.folder, `director: the big tests of ${branch} ${end.state ?? "ended"} at ${tip.slice(0, 12)}`.slice(0, 200)));
  return "settled";
};

/**
 * FLW-R15: the mailbox read, and each branch it says merged retired (said only, in a dry run): { tasks (as read before), tips,
 * merged }, or null: no delivered branch, or a mailbox that can't be read (said).
 */
const recordMerges = (paths, dryRun) => {
  const { checkout } = paths;
  const tasks = readTasks(paths.tasks);
  if (!Object.values(tasks).some((task) => task.state === "done")) return null;
  const tips = mailboxTips(checkout, dryRun);
  if (tips === null) {
    console.log("done branches not refreshed: can't read the mailbox");
    return null;
  }
  // Fetched by mailboxTips. FLW-R15: a dry run fetches the mailbox's main as objects only (no ref moves) to see a merge
  // since the last fetch; when that fails, it reads the last fetch, as nextStep does.
  const main = dryRun ? dryRunMain(checkout, tips) : "origin/main";
  const merged = mergedTasks(checkout, tasks, { fetch: false, main });
  const toRetire = [...merged].map((id) => tasks[id]).filter((task) => !isRetired(task));
  if (dryRun) for (const task of toRetire) console.log(`(dry run) ${task.id}: would retire ${task.branch} (merged)`);
  else retireMergedTasks(paths, toRetire);
  return { tasks, tips, merged };
};

/**
 * FLW-R4, R6, ROL-R8: with no session running, every done, unmerged branch brought up to its base, bases first, in the
 * corrector's worktree. A clean merge with a passing check uses no model; a conflict or a failing check makes an upkeep
 * due, and the oldest one due then starts (FLW-R5); a branch that can't follow is marked (FLW-R6) and its dependents get
 * nothing new from it. `correctionFreed`: whether these refreshes let a correction start (ROL-D23): it goes before the sessions.
 * `only` (ROL-R16): the ids of the tasks to repair before anything else (repairStep): they and those below them alone are
 * refreshed, and the lowest repair starts first, an upkeep or an impact, not the oldest upkeep.
 */
const followStep = (paths, settings, dryRun, project, { correctionArrived, correctionFreed, only }) => {
  const { checkout } = paths;
  const read = recordMerges(paths, dryRun);
  if (read === null) return false;
  const { tasks, tips, merged } = read;
  // Read once: each refresh writes only its own task, and a base's new tip comes from `tips` (updated at its push).
  const needed = only && new Set(only.flatMap((id) => [id, ...tasksBelow(tasks[id], { tasks, merged }).map((under) => under.id)]));
  const plan = followOrder(tasks, merged)
    .filter((id) => needed === undefined || needed.has(id))
    .map((id) => ({ task: tasks[id], base: followBase(tasks[id], tasks, merged) }));
  if (dryRun) {
    for (const { task, base } of plan) {
      if (followDueIn(checkout, tips, task, base).decision === "refresh") console.log(`(dry run) ${task.id}: would merge ${base} into ${task.branch}`);
    }
    // An upkeep due goes first (startDueUpkeep), as in a real step.
    const impact = nextUpkeep(tasks, tips, merged) === undefined && nextImpact(tasks, { order: followOrder(tasks, merged), merged, ready: impactReady(checkout, tasks, tips, merged) });
    if (impact) console.log(`(dry run) ${impact.id}: would start an impact session for ${impactFiles(impact)}`);
    return false;
  }
  refreshDoneBranches(paths, settings, plan, tips, correctionArrived);
  // CHK-D8: what the records already say of each stack, before an item is chosen (its base must be checked).
  const refreshed = readStacks(paths, tips, merged);
  const covered = recordCovered(paths, settings, refreshed);
  recordFullChecks(paths, covered ? readStacks(paths, tips, merged) : refreshed);
  if (covered) commitFolder(paths.folder, "director: full checks said on the stacks they cover");
  // FLW-R5, FLW-D18: after the other refreshes, one upkeep session, the gate's go first; FLW-R11, FLW-D21: else one
  // impact session.
  // ROL-R16, FLW-R8: neither before a correction that arrived, or that can start now: it would wait for that session.
  if (startsHold(paths) === null && !correctionArrived() && !correctionFreed()) {
    const refreshedTasks = readTasks(paths.tasks);
    const order = followOrder(refreshedTasks, merged);
    const impact = only && nextImpact(refreshedTasks, { order, merged, ready: impactReady(checkout, refreshedTasks, tips, merged) });
    const lowest = only && order.find((id) => isUpkeepDue(refreshedTasks[id], tips, merged) || id === impact?.id);
    const isSessionStarted = () => Object.values(readTasks(paths.tasks)).some((task) => task.upkeep?.state === "running" || task.impact?.state === "running");
    const isImpactFirst = lowest !== undefined && !isUpkeepDue(refreshedTasks[lowest], tips, merged);
    if (isImpactFirst) startDueImpact(paths, project, settings, refreshedTasks, tips, merged);
    if (!isSessionStarted()) {
      const lowestUpkeep = only && order.find((id) => isUpkeepDue(refreshedTasks[id], tips, merged));
      startDueUpkeep(paths, project, settings, tips, merged, lowestUpkeep === undefined ? refreshedTasks : { [lowestUpkeep]: refreshedTasks[lowestUpkeep] });
    }
    if (!isImpactFirst && !isSessionStarted()) startDueImpact(paths, project, settings, readTasks(paths.tasks), tips, merged);
  }
  return true;
};

// ---- ROL-S5: a branch blocked by its check, checked again when its base moved ----

/** A base's tip merged into a branch's, no folder touched, in the words of the loop's merges (FLW-D16): { tip }, or { problem }: a conflict, or git's failure. */
const mergeInMemory = (checkout, branch, { tip, base, baseTip }) => {
  const merged = git(checkout, "merge-tree", "--write-tree", "--name-only", "--no-messages", tip, baseTip);
  const [tree, ...files] = merged.out.split("\n").filter(Boolean);
  const verdict = mergeTreeVerdict(merged);
  if (verdict === "conflict") return { problem: `${base} conflicts with ${branch} (${listed(files)})` };
  const commit = verdict === "clean" ? git(checkout, "commit-tree", tree, "-p", tip, "-p", baseTip, "-m", baseMergeSubject(base, branch)) : merged;
  return commit.status === 0 ? { tip: commit.out } : { problem: `can't merge ${base} into ${branch}: ${commit.err.split("\n")[0] || "timed out"}` };
};

/**
 * ROL-R7, ROL-D26: the commit to check again: the base merged into the one last checked, or into the mailbox's when an earlier
 * re-check pushed it and its end was lost (the loop killed, the connection cut): { tip }, or mergeInMemory's { problem }.
 */
const recheckTip = (checkout, task, { base, baseTip, pushed }) => {
  const { tip: checkedTip } = task.attempts.at(-1).checked;
  const wasPushed = pushed !== undefined && onlyBaseMerges(checkout, task, checkedTip, pushed);
  const tip = wasPushed ? pushed : checkedTip;
  return contains(checkout, baseTip, tip) ? { tip } : mergeInMemory(checkout, task.branch, { tip, base, baseTip });
};

/**
 * ROL-R7: the full check of recheckTip's commit, then its push: the re-check's end as recheckEnded takes it, with `pushed`, the
 * task's new fields, when done; null when the branch was merged meanwhile. `pushed`: the branch's tip in the mailbox, if any. The
 * local branch stays as it is.
 */
const recheck = (paths, task, settings, { base, baseTip, pushed }) => {
  const { checkout } = paths;
  const merge = recheckTip(checkout, task, { base, baseTip, pushed });
  if (merge.problem !== undefined) return { result: "failed", reason: merge.problem };
  const { level, failure, recordExtras } = checkCommit(paths, task, settings, checkout, merge.tip, { base });
  if (failure !== null) return failure;
  if (mergedMeanwhile(checkout, task)) return null;
  // REV-R3: the commit checked is the one pushed. No pre-push hook: it would run on the checkout's files, which are another commit's.
  const push = git(checkout, "push", "-q", "--no-verify", "origin", `${merge.tip}:refs/heads/${task.branch}`);
  if (push.status !== 0) return pushFailure(task, push);
  const { generalReview } = task.attempts.at(-1).checked;
  const records = recordPush(paths, { ...task, base, generalReview }, settings, checkout, merge.tip, level, { ...recordExtras, note: recheckedNote({ base, baseTip }, recordExtras?.note) });
  return { result: "done", pushed: { ...records, workTip: merge.tip, generalReview } };
};

// DSK-Q7: a re-check's end that couldn't be written (a full disk), { task, ended }: kept in this process, written before the next
// step starts anything. After a restart the re-check is done again, from what it pushed (recheckTip).
let unsavedRecheck = null;

/**
 * ROL-R7: a re-check's end written: the impacts a correction makes due (FLW-R11), first, so that none is lost if the loop dies here;
 * the task; then, delivered, its local branch, which follows once the task says so (nextRecheck compares it). Whether the task was written.
 */
const saveRecheck = (paths, { task, ended }) => {
  const isDone = ended.state === "done";
  const { correction, reason } = ended.attempts.at(-1);
  const hasImpacts = !isDone || !correction || makeImpactsDue(paths, ended, correction, task.tip);
  if (!hasImpacts || !tryWrite(`${task.id}: its task file`, () => writeTask(paths.tasks, ended))) {
    unsavedRecheck = { task, ended };
    return false;
  }
  unsavedRecheck = null;
  if (isDone) {
    // ROL-R8: delivered, it is checked out nowhere.
    leaveDeliveredBranch(paths, false);
    moveLocalBranch(paths.checkout, task.branch, ended.tip);
  }
  tryWrite("the director's folder commit", () => commitFolder(paths.folder, `director: ${task.id} ${ended.state}: ${reason}`.slice(0, 200)));
  console.log(`${task.id}: ${reason}; task ${ended.state}`);
  return true;
};

/**
 * ROL-R7, ROL-D26: with no session running, one branch blocked by its check is checked again when its base moved (nextRecheck).
 * After the refreshes: its base has its own base's tip by then. Returns whether the step was used.
 */
const recheckStep = (paths, settings, dryRun) => {
  const { checkout } = paths;
  const tasks = readTasks(paths.tasks);
  if (settings.fullCheckCommand === null || startsHold(paths) !== null || !Object.values(tasks).some(isBlockedByCheck)) return false;
  const tips = mailboxTips(checkout, dryRun);
  if (tips === null) return false;
  const next = nextRecheck({
    tasks,
    merged: mergedTasks(checkout, tasks, { fetch: false }),
    names: pendingCorrections(paths),
    tips,
    contains: (lower, upper) => contains(checkout, lower, upper),
    localTip: (branch) => git(checkout, "rev-parse", "-q", "--verify", `refs/heads/${branch}`).out,
    isInMain: isInMain(checkout),
  });
  if (next === null) return false;
  const task = tasks[next.id];
  if (dryRun) {
    console.log(`(dry run) ${task.id}: would check ${task.branch} again, ${next.base} merged in`);
    return true;
  }
  console.log(`${task.id}: ${next.base} moved to ${next.baseTip.slice(0, 12)} since the check of ${task.branch} failed: checked again, without a session`);
  const startedAt = new Date();
  const outcome = recheck(paths, task, settings, { ...next, pushed: tips.get(task.branch) });
  if (outcome === null) {
    console.log(`${task.id}: ${task.branch} was merged meanwhile: nothing pushed`);
    return true;
  }
  const now = new Date();
  const ended = { ...recheckEnded(task, { ...next, ...outcome, startedAt, now }), ...(outcome.pushed ?? {}) };
  const { correction, reason } = ended.attempts.at(-1);
  const isCorrected = ended.state === "done" && correction !== undefined;
  saveRecheck(paths, { task, ended: isCorrected ? correctionRechecked(ended, { file: correction, now, summary: reason, tip: ended.tip }) : ended });
  return true;
};

// ---- FLW-S6: the impact sessions ----

const impactAnswerPath = (paths, id) => join(paths.tasks, impactAnswerName(id));
const impactFiles = (task) => listed(task.impact.corrections.map((entry) => entry.file));

/**
 * FLW-R11, FLW-D21: whether a task's impact can start: its mailbox tip holds its base's (it follows it) and each
 * correction's new tip (the correction reached it).
 */
const impactReady = (checkout, tasks, tips, merged) => (task) => {
  const branchTip = tips.get(task.branch);
  const baseTip = tips.get(followBase(task, tasks, merged));
  if (branchTip === undefined || baseTip === undefined) return false;
  return [baseTip, ...task.impact.corrections.map((entry) => entry.to)].every((tip) => contains(checkout, tip, branchTip));
};

/** FLW-R11, ROL-R8: the next impact due and ready, started in the corrector's worktree at its branch's tip, once the quota gate allows it. */
const startDueImpact = (paths, project, settings, tasks, tips, merged) => {
  const { checkout, corrector } = paths;
  const task = nextImpact(tasks, { order: followOrder(tasks, merged), merged, ready: impactReady(checkout, tasks, tips, merged) });
  if (task === undefined) return;
  // CHK-R3, R7: as for an upkeep, its result needs the full command.
  if (settings.fullCheckCommand === null) return;
  const gate = askGate(project, false);
  if (!gate.go) {
    console.log(`${task.id}: its impact session waits for the quota gate: ${gate.report}`);
    return;
  }
  // ROL-R18: asked after the gate, whose probe can take minutes.
  const hold = startsHold(paths);
  if (hold !== null) {
    console.log(`${task.id}: its impact session waits: ${hold}`);
    return;
  }
  // Review: the session's result is judged against the task's recorded tip (deliverImpact): it starts there, and only
  // when the mailbox has the same.
  if (tips.get(task.branch) !== task.tip) {
    console.log(`${task.id}: its impact session waits: the mailbox's ${task.branch} isn't its recorded tip`);
    return;
  }
  const problem = readyCorrector(paths);
  if (problem !== null) {
    console.log(`${task.id}: its impact session waits: ${problem}`);
    return;
  }
  const place = { checkout: corrector, returnTo: { branch: "", sha: task.tip }, localBranches: localBranchTips(checkout) };
  const detached = git(corrector, "switch", "-q", "--detach", task.tip);
  if (detached.status !== 0) {
    console.log(`${task.id}: its impact session waits: can't check out its tip: ${detached.err}`);
    return;
  }
  const now = new Date();
  const session = `${stamp(now)}-${process.pid}-${task.id}-impact.jsonl`;
  const outcomePath = impactAnswerPath(paths, task.id);
  if (existsSync(outcomePath)) renameSync(outcomePath, `${outcomePath}.${stamp(now)}`);
  // Recorded as running before the spawn, as an upkeep (a loop that dies in between never starts a second one).
  writeTask(paths.tasks, impactStarted(task, { now, session, ...place }));
  const pid = spawnClaude(paths, session, {
    prompt: impactPrompt({ project, task, impact: task.impact, outcomePath, checkCommand: settings.checkCommand, fullCheckCommand: toldFullCheck(checkout, settings, { base: task.base ?? "main", commit: task.tip }), correctionsFolder: correctionsFolder(paths), folder: corrector, rules: SKILL }),
    flags: claudeFlags(settings, "upkeep"),
    cwd: corrector,
    env: { DIRECTOR_IMPACT: task.id, DIRECTOR_BRANCH: task.branch, DIRECTOR_OUTCOME: outcomePath },
    what: `${task.id}: the impact session`,
  });
  if (pid === undefined) {
    writeTask(paths.tasks, task);
    console.log(`${task.id}: claude could not be started: its impact session waits`);
    return;
  }
  writeTask(paths.tasks, impactStarted(task, { now, session, pid, identity: identityOf(pid), ...place }));
  commitFolder(paths.folder, `director: ${task.id} impact session started`);
  console.log(`${task.id}: an impact session checks ${task.branch} against the correction ${impactFiles(task)} (session ${session})`);
};

/**
 * FLW-R11: what the session left: { tip, level, recordExtras } pushed after the check, {} when it changed nothing, or { problem }.
 * `changed`: the local branches it changed.
 */
const deliverImpact = (paths, task, settings, changed) => {
  const checkout = paths.checkout;
  const folder = sessionFolder(paths, task.impact);
  const dirty = git(folder, "status", "--porcelain").out !== "";
  const hasTip = contains(folder, task.tip, "HEAD");
  const merges = hasTip ? mergesSince(folder, [task.tip]) : [];
  const problem = impactProblem({ mergeInProgress: mergeInProgress(folder), dirty, hasTip, merges, changed });
  if (problem !== null) return { problem };
  const head = mustGit(folder, "rev-parse", "HEAD");
  if (head === task.tip) return {};
  // REV-R3, CHK-R7: the commit checked, with the command it needs, is the one pushed.
  const { level, failure, recordExtras } = checkCommit(paths, task, settings, checkout, head);
  if (failure !== null) return { problem: `after the session, ${failure.reason}` };
  const unpushed = pushTip(checkout, head, task.branch);
  return unpushed === null ? { tip: head, level, recordExtras } : { problem: unpushed.reason };
};

const SESSION_TEXT_MAX = 300;
/** A session's text cut at SESSION_TEXT_MAX characters, the cut said; undefined stays undefined. */
const cutText = (text) => {
  if (text === undefined) return undefined;
  const characters = [...String(text)];
  return characters.length > SESSION_TEXT_MAX ? `${characters.slice(0, SESSION_TEXT_MAX).join("")} … (cut)` : String(text);
};

/** The impact's result as recorded (FLW-R11): an answer done is changed or unchanged. */
const impactResult = (judged, merged, delivered) => {
  if (merged) return { result: "merged", reason: "its branch was merged meanwhile: nothing pushed" };
  if (delivered.problem) return { result: "failed", reason: delivered.problem };
  if (judged.result === "done") return { result: delivered.tip ? "changed" : "unchanged", reason: judged.reason };
  return judged;
};

/** FLW-R12: the corrected tasks of an impact's `corrections`, each with the `propagation` ({ task, result, summary, question?, tip? }) in its record. */
const withPropagation = (tasks, corrections, propagation) =>
  Object.values(
    corrections.reduce((byId, entry) => {
      const corrected = byId[entry.task] ?? tasks[entry.task];
      if (corrected === undefined) return byId;
      return { ...byId, [entry.task]: propagationRecorded(corrected, { file: entry.file, ...propagation }) };
    }, {}),
  );

/** ROL-R10: `contains`, but null, said, when git can't answer (a timeout, a commit it lacks): an impact ended is never tried again. */
const containsOrUnknown = (checkout) => (lower, upper) => {
  const { status, err } = git(checkout, "merge-base", "--is-ancestor", lower, upper);
  if (status === 0 || status === 1) return status === 0;
  console.log(`git can't tell whether ${upper.slice(0, 12)} has the correction ${lower.slice(0, 12)}: ${err.split("\n")[0] || "timed out"}`);
  return null;
};

/**
 * ROL-R10: ends one of them, `summary` its reason; returns whether all was written. The corrected tasks, which the review report
 * reads, go first: after a write that fails, or a loop that dies, the impact is still due and is ended again.
 */
const endStuckImpact = (paths, { id, corrections, result, summary }) => {
  const tasks = readTasks(paths.tasks);
  const written = withPropagation(tasks, corrections, { task: id, result, summary }).map((corrected) => tryWrite(`${corrected.id}: its task file`, () => writeTask(paths.tasks, corrected)));
  if (written.includes(false)) return false;
  const ended = stuckImpactEnded(tasks[id], { corrections, result, reason: summary, now: new Date() });
  return tryWrite(`${id}: its task file`, () => writeTask(paths.tasks, ended));
};

/**
 * ROL-R10: each impact that can no longer become ready, by the mailbox as last fetched, ended with why. At each
 * step that is neither paused nor stopping, a build session running or not: it would hold the impacts above it until that ends.
 */
const endStuckImpacts = (paths, dryRun) => {
  const tasks = readTasks(paths.tasks);
  // DSK-Q7: a task's end kept in memory is written over its file later in the step: nothing is added to the files before.
  if (unsaved.size > 0 || !Object.values(tasks).some((task) => task.impact?.state === "due")) return;
  const { checkout } = paths;
  const view = { merged: mergedTasks(checkout, tasks, { fetch: false }), tips: fetchedTips(checkout), contains: containsOrUnknown(checkout) };
  const stuck = stuckImpacts(tasks, view).map(({ reason, ...each }) => ({ ...each, summary: cutText(reason) }));
  if (dryRun) {
    for (const { id, result, summary } of stuck) console.log(`(dry run) ${id}: would end its impact (${result}: ${summary})`);
    return;
  }
  const ended = stuck.filter((each) => endStuckImpact(paths, each));
  for (const { id, result, summary } of ended) console.log(`${id}: its impact ended without a session (${result}: ${summary})`);
  if (ended.length > 0) tryWrite("the director's folder commit", () => commitFolder(paths.folder, `director: impacts that can't start ended: ${ended.map(({ id }) => id).join(", ")}`.slice(0, 200)));
};

/**
 * FLW-R11, R12: the running impact session settled, at each step while one runs (the step holds after it): still
 * running (said), or ended: what it changed checked and pushed, its result recorded on the task and on each
 * correction it read; a stop or the quota leave it due. The answer set aside and its folder put back in every case.
 */
const settleImpact = (paths, settings, task, { stopRequested, dryRun }) => {
  const impact = task.impact;
  const alive = sessionAlive(impact);
  const answerPath = impactAnswerPath(paths, task.id);
  // Review: no pid, the loop ended between the record and the spawn: no session ran, so it is due again (as a stop),
  // never a failure (not retried, FLW-D21).
  const judged =
    impact.pid === undefined
      ? { result: "stopped", reason: "the loop ended before its session started" }
      : judgeImpact({ impact, now: new Date(), alive, taskHours: settings.taskHours, quotaRefused: quotaRefused(join(paths.sessions, impact.session)), stopRequested, outcomeText: readIfPresent(answerPath) });
  if (judged === null) {
    console.log(`${task.id}: its impact session is running (since ${impact.startedAt})`);
    return;
  }
  if (dryRun) {
    console.log(`(dry run) ${task.id}: would end its impact session as ${judged.result}: ${judged.reason}`);
    return;
  }
  if (alive) interrupt(impact);
  const now = new Date();
  const checkout = paths.checkout;
  const changed = sessionBranchChanges(checkout, impact, existsSync(answerPath));
  const merged = judged.result === "done" && mergedMeanwhile(checkout, task);
  const delivered = judged.result === "done" && !merged ? deliverImpact(paths, task, settings, changed) : {};
  // Review: the session's texts cut before they are kept twice (the task, the corrected task's record): a task file
  // over the host's limit leaves the review report.
  const { reason, question, ...judgedRest } = impactResult(judged, merged, delivered);
  const result = { ...judgedRest, reason: cutText(reason), question: cutText(question) };
  const pushed = delivered.tip ? recordPush(paths, task, settings, checkout, delivered.tip, delivered.level, delivered.recordExtras) : {};
  if (delivered.tip) moveLocalBranch(checkout, task.branch, delivered.tip);
  const ended = impactEnded({ ...task, ...pushed }, { now, result: result.result, summary: result.reason ?? "", question: result.question, pushed: delivered.tip });
  const setAnswerAside = () => existsSync(answerPath) && renameSync(answerPath, `${answerPath}.${stamp(now)}`);
  // Refused, its folder goes back before the result is written: judged again after a loop that dies in between, it would be at its
  // branch's tip, so "unchanged". Without its answer it has failed, or is due again when its log ends on the quota's refusal.
  if (delivered.problem) setAnswerAside();
  const putSessionBack = () => putFolderBack(paths, `${task.id}: its impact session`, impact, changed);
  // Pushed: its folder goes back only once all is written, as after an upkeep.
  if (!delivered.tip) putSessionBack();
  // FLW-R12: each correction it read gets the propagation, once the session counted (not a stop, not the quota): before the
  // impact's own end, so that a loop that dies in between judges the session again and loses no line of the report.
  if (ended.impact === undefined) {
    for (const corrected of withPropagation(readTasks(paths.tasks), impact.corrections, { task: task.id, result: result.result, summary: result.reason ?? "", question: result.question, tip: delivered.tip })) writeTask(paths.tasks, corrected);
  }
  writeTask(paths.tasks, ended);
  if (delivered.tip) putSessionBack();
  setAnswerAside();
  commitFolder(paths.folder, `director: ${task.id} impact ${result.result}${result.reason ? `: ${result.reason}` : ""}`.slice(0, 200));
  if (delivered.tip) console.log(`${task.id}: the impact session changed ${task.branch}: checked and pushed`);
  else console.log(`${task.id}: its impact session ended (${result.result}: ${result.reason})${ended.impact ? ": tried again later" : ""}`);
};

// ---- FLW-S3: the upkeep session ----

const upkeepAnswerPath = (paths, id) => join(paths.tasks, upkeepAnswerName(id));
const mergeInProgress = (checkout) => git(checkout, "rev-parse", "-q", "--verify", "MERGE_HEAD").status === 0;
/** ROL-R8: the folder an upkeep or impact session runs in: the corrector's worktree; the checkout for one that a loop before ROL-S3 started. */
const sessionFolder = (paths, running) => running.checkout ?? paths.checkout;

/** FLW-R5, R11: the checkout's local branches, branch → commit. */
const localBranchTips = (checkout) =>
  Object.fromEntries(
    mustGit(checkout, "for-each-ref", "--format=%(objectname) %(refname:lstrip=2)", "refs/heads/")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" "))
      .map(([sha, branch]) => [branch, sha]),
  );

/** FLW-R5, R11: the merges HEAD holds that none of these tips does, {sha, parents} each. HEAD must have a commit. */
const mergesSince = (checkout, tips) =>
  mustGit(checkout, "rev-list", "--merges", "--parents", "HEAD", ...tips.map((tip) => `^${tip}`))
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(" "))
    .map(([sha, ...parents]) => ({ sha, parents }));

/**
 * FLW-D22: whether a branch only went forward to commits the mailbox's branch of the same name holds: `nbs start`
 * updating main (CMD-R7), or the loop's own move after a push, when it died before recording it.
 */
const fromMailbox = (checkout, { branch, from, to }) => from !== null && to !== null && contains(checkout, from, to) && contains(checkout, to, `origin/${branch}`);

/**
 * FLW-R5, R11: the local branches changed since the session (`running`: the task's upkeep or impact) started; none for
 * one that never did: no pid, and no answer (`answered`), which one started just before the loop died can leave.
 */
const sessionBranchChanges = (checkout, running, answered) =>
  running.pid === undefined && !answered ? [] : branchChanges(running.localBranches, localBranchTips(checkout)).filter((change) => !fromMailbox(checkout, change));

const NO_COMMIT = "0".repeat(40);

/**
 * FLW-D22: one changed branch put back where it was, the commit found on it kept at `foundRef` first: it may be a
 * person's, made meanwhile. Left as it is when the session made it, or when a folder has it checked out.
 * Returns what was done, in words.
 */
const putBranchBack = (checkout, { branch, from, to }, foundRef) => {
  if (from === null) return "left there";
  const checkedOutIn = to === null ? null : folderOn(worktreesOf(checkout), branch);
  if (checkedOutIn !== null) return `left there: checked out in ${checkedOutIn}`;
  const kept = to === null ? null : git(checkout, "update-ref", foundRef, to);
  if (kept !== null && kept.status !== 0) return `left there: the commit found couldn't be kept: ${kept.err}`;
  const back = git(checkout, "update-ref", `refs/heads/${branch}`, from, to ?? NO_COMMIT);
  if (back.status !== 0) return `it couldn't be put back: ${back.err}`;
  return kept === null ? "put back" : `put back, the commit found kept at ${foundRef}`;
};

/** FLW-R5, R11: the local branches a session (`who`; `running`: the task's upkeep or impact) changed put back, each said. */
const putBranchesBack = (checkout, who, running, changed) => {
  for (const change of changed) {
    const foundRef = `refs/nbs/found/${running.session.replace(/\.jsonl$/, "")}/${change.branch}`;
    console.log(`${who} changed a local branch: ${branchChangeText(change)}: ${putBranchBack(checkout, change, foundRef)}`);
  }
};

/** FLW-R4, R5: a session's folder, or a failed refresh's, put back on `returnTo` (a branch, or a commit), what it left uncommitted undone. */
const putBack = (folder, returnTo) => {
  if (mergeInProgress(folder)) git(folder, "merge", "--abort");
  git(folder, "reset", "-q", "--hard");
  const back = returnTo.branch ? git(folder, "switch", "-q", returnTo.branch) : git(folder, "switch", "-q", "--detach", returnTo.sha);
  if (back.status !== 0) console.log(`${folder} couldn't go back to ${returnTo.branch || returnTo.sha}: ${back.err}`);
};

/**
 * FLW-R5, R11, ROL-R8: once a session (`who`; `running`: the task's upkeep or impact) ended: the local branches it changed
 * put back, then its folder on what it goes back to. Returns whether that folder is still a worktree: git run in one that isn't
 * would act on a repository above it; the next job makes it again (prepareCorrector).
 */
const putFolderBack = (paths, who, running, changed) => {
  const folder = sessionFolder(paths, running);
  const isWorktree = isWorktreeOf(paths.checkout, folder);
  // Off the session's commit, and off a branch to put back, first: a loop that dies in here must not find a refused result
  // at HEAD with its branches in order, and push it.
  if (isWorktree && changed.length > 0) putBack(folder, { branch: "", sha: running.returnTo.sha });
  putBranchesBack(paths.checkout, who, running, changed);
  if (isWorktree) putBack(folder, running.returnTo);
  else console.log(`${who} left ${folder} no worktree of ${paths.checkout}`);
  return isWorktree;
};

/** The text of a file at a commit, null when the commit hasn't it. Throws when git can't tell or can't read it. */
const textAt = (checkout, commit, path) => {
  // ls-tree, since a failing git show doesn't say whether the file is absent or git failed.
  if (mustGit(checkout, "ls-tree", "-z", commit, path) === "") return null;
  const shown = spawnSync("git", ["show", `${commit}:${path}`], { cwd: checkout, encoding: "utf8", env: GIT_ENV, timeout: GIT_TIMEOUT_MS, maxBuffer: 16 * 1024 ** 2 });
  if (shown.status !== 0) throw new Error(`git show ${commit}:${path}: ${String(shown.stderr).trim() || shown.error?.message}`);
  return shown.stdout;
};

/**
 * FLW-D25: the conflict of the merge in progress in a folder: { conflictedFiles, conflict } (readConflict's, null: no size). The
 * paths come from ls-files -z, as they are: a list without -z quotes a name with an accent. A path that one of the tips
 * hasn't was renamed on a side: no size.
 */
const conflictIn = (folder, tips) => {
  const files = unmergedFiles(git(folder, "ls-files", "-u", "-z").out);
  const isInBoth = (path) => tips.every((commit) => git(folder, "ls-tree", "-z", commit, path).out !== "");
  const read = files.map(({ path, plain }) => ({ path, text: plain && isInBoth(path) ? readIfPresent(join(folder, path)) ?? null : null }));
  return { conflictedFiles: files.map(({ path }) => path), conflict: readConflict(read) };
};

/** FLW-D25: the titles of the commits `to` has and `from` hasn't that touch these files, newest first. */
const titlesOn = (folder, from, to, files) =>
  git(folder, "log", "--no-merges", "--format=%s", `${from}..${to}`, "--", ...files.map((file) => `:(literal)${file}`)).out.split("\n").filter(Boolean);

/** FLW-D25: an upkeep in words: a short one is said so. */
const upkeepName = ({ kind }) => (kind === "short" ? "short upkeep" : "upkeep");

/** FLW-D25: which kind of upkeep session runs, or ran last, in the status file. */
const recordUpkeep = (paths, task) => writeStatus(paths, { ...readStatus(paths), upkeep: upkeepStatus(task) });

/**
 * FLW-D25: the session an upkeep gets, its merge made in its folder: { record (its kind, size, minutes and conflictedFiles, for
 * upkeepStarted), role, prompt }: a short one for a small conflict, unless one failed on this pair already; else a long one.
 */
const chooseSession = (folder, task, settings, { project, outcomePath, checkLog }) => {
  const { upkeep } = task;
  const { tip, baseTip, failure } = upkeep;
  const { conflictedFiles, conflict } = failure.kind === "conflict" ? conflictIn(folder, [tip, baseTip]) : { conflictedFiles: [], conflict: null };
  const size = conflict?.size;
  if (!isSmallConflict(conflict, settings) || wasShortTried(task)) {
    const { checkCommand } = settings;
    const fullCheckCommand = toldFullCheck(folder, settings, { base: upkeep.base, commit: tip });
    return { record: { kind: "long", size }, role: "upkeep", prompt: upkeepPrompt({ project, task, upkeep, outcomePath, checkCommand, fullCheckCommand, checkLog, folder, rules: SKILL }) };
  }
  const minutes = settings.upkeepSmallMinutes;
  const titles = { branch: titlesOn(folder, baseTip, tip, conflictedFiles), base: titlesOn(folder, tip, baseTip, conflictedFiles) };
  return { record: { kind: "short", size, minutes, conflictedFiles }, role: "upkeepSmall", prompt: shortUpkeepPrompt({ project, task, upkeep, conflict, titles, minutes, outcomePath, folder }) };
};

/**
 * FLW-R5, FLW-D18, ROL-R8: the first upkeep due whose pair of tips is still the mailbox's, started in the corrector's worktree at the
 * merge (a conflict left in progress, or the merge committed for a failing check), once the quota gate allows it. `tasks`: those
 * to choose among (a walk's or a repair's, only the branch it is at).
 */
const startDueUpkeep = (paths, project, settings, tips, merged, tasks = readTasks(paths.tasks)) => {
  const task = nextUpkeep(tasks, tips, merged);
  if (task === undefined) return;
  // CHK-R3, R7: its result needs the full command; without it the session would only spend quota.
  if (settings.fullCheckCommand === null) return;
  const { checkout, corrector } = paths;
  const { base, tip, baseTip, failure } = task.upkeep;
  const gate = askGate(project, false);
  if (!gate.go) {
    console.log(`${task.id}: its upkeep session waits for the quota gate: ${gate.report}`);
    return;
  }
  // ROL-R18: asked after the gate, whose probe can take minutes.
  const hold = startsHold(paths);
  if (hold !== null) {
    console.log(`${task.id}: its upkeep session waits: ${hold}`);
    return;
  }
  const problem = readyCorrector(paths);
  if (problem !== null) {
    console.log(`${task.id}: its upkeep session waits: ${problem}`);
    return;
  }
  const place = { checkout: corrector, returnTo: { branch: "", sha: tip }, localBranches: localBranchTips(checkout) };
  const detached = git(corrector, "switch", "-q", "--detach", tip);
  const merge = detached.status === 0 ? mergeCommit(corrector, task.branch, base, baseTip, CORRECTOR_MERGE) : detached;
  const conflicted = merge.status !== 0 && mergeInProgress(corrector);
  if (failure.kind === "conflict" ? !conflicted : merge.status !== 0) {
    const why = (merge.err || merge.out || `exit ${merge.status}`).trim().split("\n").at(-1);
    putBack(corrector, place.returnTo);
    // The same pair merging another way (clean, or conflicting) marks the branch; a git failure (a lock, the worktree
    // refusing) leaves the upkeep due, said, tried at the next step.
    if ((failure.kind === "conflict" && merge.status === 0) || (failure.kind === "check" && conflicted)) {
      const { upkeep: _due, ...rest } = task;
      writeTask(paths.tasks, notFollowing(rest, { base, reason: `its merge went another way when made again: ${why}`, baseTip, tip, now: new Date() }));
      commitFolder(paths.folder, `director: ${task.id} upkeep not started: its merge went another way`);
      console.log(`${task.id}: ${task.branch} can't follow ${base}: its merge went another way when made again`);
    } else console.log(`${task.id}: its upkeep session waits: the merge couldn't be made: ${why}`);
    return;
  }
  const now = new Date();
  const session = `${stamp(now)}-${process.pid}-${task.id}-upkeep.jsonl`;
  const outcomePath = upkeepAnswerPath(paths, task.id);
  if (existsSync(outcomePath)) renameSync(outcomePath, `${outcomePath}.${stamp(now)}`);
  const checkLog = checkLogPath(paths, task);
  const { record, role, prompt: text } = chooseSession(corrector, task, settings, { project, outcomePath, checkLog });
  const started = { now, session, ...place, ...record };
  // Recorded as running before the spawn (review): a loop that dies in between finds it held, never starts a second
  // session in the worktree; with no pid, it ends as failed at the next step.
  writeTask(paths.tasks, upkeepStarted(task, started));
  const pid = spawnClaude(paths, session, {
    prompt: text,
    flags: claudeFlags(settings, role),
    cwd: corrector,
    env: { DIRECTOR_UPKEEP: task.id, DIRECTOR_BRANCH: task.branch, DIRECTOR_OUTCOME: outcomePath },
    what: `${task.id}: the upkeep session`,
  });
  if (pid === undefined) {
    putBack(corrector, place.returnTo);
    writeTask(paths.tasks, task);
    console.log(`${task.id}: claude could not be started: its upkeep waits`);
    return;
  }
  const running = upkeepStarted(task, { ...started, pid, identity: identityOf(pid) });
  writeTask(paths.tasks, running);
  recordUpkeep(paths, running);
  commitFolder(paths.folder, `director: ${task.id} ${upkeepName(running.upkeep)} session started`);
  console.log(
    failure.kind === "conflict"
      ? `${task.id}: ${base} conflicts with ${task.branch} (${listed(failure.files)}): ${record.kind === "short" ? "a short" : "an"} upkeep session resolves it (session ${session})`
      : `${task.id}: ${task.branch} fails its check with ${base} merged in (${failure.reason}): an upkeep session fixes it (session ${session})`,
  );
};

/** FLW-D25: why a short session's commit (HEAD) can't be a resolution, or null: a file of the conflict has markers that neither tip has, or can't be read. */
const markerProblem = (folder, { tip, baseTip, conflictedFiles }) => {
  const isMarked = (path) => {
    const [ours, theirs, result] = [tip, baseTip, "HEAD"].map((commit) => textAt(folder, commit, path) ?? "");
    return leftMarkers({ ours, theirs, result }).length > 0;
  };
  try {
    const marked = conflictedFiles.filter(isMarked).map((path) => JSON.stringify(path));
    return marked.length > 0 ? `the session left conflict markers in ${listed(marked)}` : null;
  } catch (error) {
    return `the files in conflict couldn't be read: ${String(error.message).split("\n")[0]}`;
  }
};

/**
 * FLW-D25, CHK-D9: a short session's commit, checked as a refresh's: no marker left, then the light check. Its full check
 * is its stack's (checkNextStack). { problem } (null: fine), the level that passed and what to record.
 */
const checkShortResult = (paths, task, settings, head) => {
  const folder = sessionFolder(paths, task.upkeep);
  const problem = markerProblem(folder, task.upkeep) ?? runCheck(paths, task, settings, folder);
  return { problem, ...afterLightCheck(paths.checkout, settings, { base: task.upkeep.base, commit: head }) };
};

/** CHK-R7: a long session's commit, checked with the command it needs, as checkShortResult says it. */
const checkLongResult = (paths, task, settings, head) => {
  const { level, failure, recordExtras } = checkCommit(paths, task, settings, paths.checkout, head, { base: task.upkeep.base });
  return { problem: failure?.reason ?? null, level, recordExtras };
};

/**
 * FLW-R5: what the session left, pushed: the merge that was asked, finished, checked (FLW-Q3), and no local branch
 * changed (`changed`). { tip, level, recordExtras } pushed, or { problem } why not.
 */
const deliverUpkeep = (paths, task, settings, changed) => {
  const folder = sessionFolder(paths, task.upkeep);
  const { tip, baseTip } = task.upkeep;
  const dirty = git(folder, "status", "--porcelain").out !== "";
  const hasTip = contains(folder, tip, "HEAD");
  const hasBaseTip = contains(folder, baseTip, "HEAD");
  const problem = resultProblem({
    mergeInProgress: mergeInProgress(folder),
    dirty,
    hasTip,
    hasBaseTip,
    tip,
    baseTip,
    commits: hasTip && hasBaseTip ? mergesSince(folder, [tip, baseTip]) : [],
    changed,
  });
  if (problem !== null) return { problem };
  // REV-R3: the commit checked is the one pushed.
  const head = mustGit(folder, "rev-parse", "HEAD");
  const checkResult = task.upkeep.kind === "short" ? checkShortResult : checkLongResult;
  const { problem: failed, level, recordExtras } = checkResult(paths, task, settings, head);
  if (failed !== null) return { problem: `after the session, ${failed}` };
  const unpushed = pushTip(paths.checkout, head, task.branch);
  return unpushed === null ? { tip: head, level, recordExtras } : { problem: unpushed.reason };
};

/**
 * FLW-R5 (review): whether the task's branch was merged while its session ran (FLW-D12: main has its work tip or its
 * tip), the mailbox fetched first: then nothing is pushed, and the next step retires it (FLW-R15).
 */
const mergedMeanwhile = (checkout, task) => mergedNow(checkout, tipsOf(task));

/**
 * FLW-D25: the files a short session left untracked in its folder (clean when it started) stashed at a ref of their own,
 * said: they would hold the long one that comes next. Not on the stash stack, where a later session's `git stash pop`
 * would take them. Whether there was any.
 */
const setLeftFilesAside = (folder, id, session) => {
  const filesLeft = () => git(folder, "status", "--porcelain").out;
  const topStash = () => git(folder, "rev-parse", "-q", "--verify", "refs/stash").out;
  const left = filesLeft();
  if (left === "") return false;
  const ref = `refs/nbs/found-files/${session.replace(/\.jsonl$/, "")}`;
  const before = topStash();
  const push = git(folder, "stash", "push", "-q", "-u", "-m", `left by the short upkeep session of ${id}`);
  // A push that finds nothing it can stash (a repository, a submodule) exits 0 too: the top is then someone else's.
  const made = topStash();
  const isNew = made !== "" && made !== before;
  const isKept = isNew && git(folder, "update-ref", ref, made).status === 0;
  if (isKept) git(folder, "stash", "drop", "-q");
  const still = filesLeft();
  const outcome = [
    isKept && `kept at ${ref}`,
    isNew && !isKept && "kept at the top of its git stash",
    push.status !== 0 && `not all stashed: ${push.err.split("\n")[0]}`,
    still && `still there, to remove by hand: ${listed(still.split("\n"))}`,
  ].filter(Boolean);
  console.log(`${id}: its short upkeep session left files in ${folder} (${listed(left.split("\n"))}): ${outcome.join("; ")}`);
  return true;
};

/**
 * FLW-R5, R6: the running upkeep session settled, at each step while one runs (the step holds after it): still
 * running (said), or ended: its result pushed, the branch marked, or (a stop, the quota, a merge meanwhile) left
 * unmarked; its answer set aside and its folder put back in every case.
 */
const settleUpkeep = (paths, settings, task, { stopRequested, dryRun }) => {
  const upkeep = task.upkeep;
  const alive = sessionAlive(upkeep);
  const answerPath = upkeepAnswerPath(paths, task.id);
  const judged = judgeUpkeep({ upkeep, now: new Date(), alive, taskHours: settings.taskHours, quotaRefused: quotaRefused(join(paths.sessions, upkeep.session)), stopRequested, outcomeText: readIfPresent(answerPath) });
  if (judged === null) {
    console.log(`${task.id}: its upkeep session is running (since ${upkeep.startedAt})`);
    return;
  }
  if (dryRun) {
    console.log(`(dry run) ${task.id}: would end its upkeep session as ${judged.result}: ${judged.reason}`);
    return;
  }
  if (alive) interrupt(upkeep);
  const now = new Date();
  const checkout = paths.checkout;
  const changed = sessionBranchChanges(checkout, upkeep, existsSync(answerPath));
  const merged = judged.result === "done" && mergedMeanwhile(checkout, task);
  const delivered = judged.result === "done" && !merged ? deliverUpkeep(paths, task, settings, changed) : {};
  const result = merged ? { result: "merged", reason: "its branch was merged meanwhile: nothing pushed" } : delivered.problem ? { result: "failed", reason: delivered.problem } : judged;
  // REV-R2, R3: the records of the new tip, written before anything else can fail; the base main once the stack base
  // was merged.
  const pushed = delivered.tip ? { ...recordPush(paths, { ...task, base: upkeep.base }, settings, checkout, delivered.tip, delivered.level, delivered.recordExtras), base: upkeep.base } : {};
  // Moved before its folder goes back: the checkout of an older loop's session, when it was on the branch, goes back to its new tip.
  if (delivered.tip) moveLocalBranch(checkout, task.branch, delivered.tip);
  const ended = upkeepEnded({ ...task, ...pushed }, { now, result: result.result, reason: result.reason, question: result.question, pushed: delivered.tip });
  // Pushed: written before the folder leaves the session's commit. A loop killed in between would find another commit there,
  // and refuse a result already pushed.
  if (delivered.tip) writeTask(paths.tasks, ended);
  const isStillWorktree = putFolderBack(paths, `${task.id}: its upkeep session`, upkeep, changed);
  // Put back again: a file left there may have kept the folder from what it goes back to.
  const folder = sessionFolder(paths, upkeep);
  if (ended.upkeep && isStillWorktree && setLeftFilesAside(folder, task.id, upkeep.session)) putBack(folder, upkeep.returnTo);
  writeTask(paths.tasks, ended);
  recordUpkeep(paths, ended);
  // Judged and recorded: the answer kept beside, never read again (one left by a crash before is set aside at the
  // next start).
  if (existsSync(answerPath)) renameSync(answerPath, `${answerPath}.${stamp(now)}`);
  commitFolder(paths.folder, `director: ${task.id} ${upkeepName(upkeep)} ${result.result}${result.reason ? `: ${result.reason}` : ""}`.slice(0, 200));
  const isShort = upkeep.kind === "short";
  if (delivered.tip) console.log(`${task.id}: the ${upkeepName(upkeep)} session resolved it${isShort ? ` in ${upkeepStatus(ended).seconds} s` : ""}: ${upkeep.base} merged into ${task.branch}, checked and pushed`);
  else if (ended.upkeep) console.log(`${task.id}: the short upkeep session ended (${result.result}: ${result.reason}): a long one comes next`);
  else if (ended.notFollowing) console.log(`${task.id}: ${task.branch} can't follow ${upkeep.base}: ${ended.notFollowing.reason}`);
  else console.log(`${task.id}: its upkeep session ended (${result.result}: ${result.reason})${merged ? "" : ": tried again later"}`);
};

/** FLW-R15: the mailbox's main for a dry run: its objects fetched (no ref moved), else the last fetch's. */
const dryRunMain = (checkout, tips) => {
  const tip = tips.get("main");
  if (tip === undefined) return "origin/main";
  if (git(checkout, "cat-file", "-e", `${tip}^{commit}`).status === 0) return tip;
  // No ref either: objects only (review).
  const fetched = git(checkout, "fetch", "-q", ...SIDE_EFFECT_FREE_FETCH, "--refmap=", "origin", "refs/heads/main");
  return fetched.status === 0 && git(checkout, "cat-file", "-e", `${tip}^{commit}`).status === 0 ? tip : "origin/main";
};

/**
 * FLW-R15, FLW-D17: each merged task retired once: its left worktrees removed when clean, its local branch deleted when
 * nothing on it would be lost and it is checked out nowhere (ROL-R8), else kept and said; its file marked merged. The
 * mailbox is never touched from the VM.
 */
const retireMergedTasks = (paths, tasks) => {
  if (tasks.length === 0) return;
  const checkout = paths.checkout;
  // Records of worktrees whose folder is gone would hold their branch (as startWorktree does).
  git(checkout, "worktree", "prune");
  // Nothing on it is lost: the commit is in main or in the task's last push.
  const isSafe = (task, commit) => contains(checkout, commit, "origin/main") || (Boolean(task.tip) && contains(checkout, commit, task.tip));
  for (const task of tasks) {
    for (const worktree of leftWorktrees(paths, task.id)) {
      const fate = leftWorktreeFate(worktree, task.branch, (commit) => isSafe(task, commit));
      if (fate.remove) removeWorktree(checkout, worktree);
      else console.log(`${task.id}: the worktree ${worktree} is kept: ${fate.keep}`);
    }
    const local = git(checkout, "rev-parse", "-q", "--verify", `refs/heads/${task.branch}`);
    const localTip = local.status === 0 ? local.out : null;
    const safe = localTip !== null && isSafe(task, localTip);
    const fate = branchFate({ localTip, safe, checkedOutIn: folderOn(worktreesOf(checkout), task.branch) });
    const outcome = fate.keep ?? (fate.action === "delete" ? deleteBranch(checkout, task.branch) : null);
    writeTask(paths.tasks, retired(task, new Date()));
    console.log(outcome === null ? `${task.id}: merged; ${task.branch} retired` : `${task.id}: ${task.branch} kept: ${outcome}`);
  }
  commitFolder(paths.folder, `director: merged branches retired: ${tasks.map((task) => task.id).join(", ")}`.slice(0, 200));
};

/** The branch deleted (its work is safe: checked by the caller); null, or why it couldn't be. */
const deleteBranch = (checkout, branch) => {
  const deleted = git(checkout, "branch", "-q", "-D", branch);
  return deleted.status === 0 ? null : `it can't be deleted: ${deleted.err}`;
};

/**
 * FLW-R4: a branch already following whose mailbox tip (`tip`) is another than the one recorded, with only the loop's merges
 * on top: a refresh pushed it and its end was lost (the loop killed, the connection cut). Its records written and its local
 * branch moved, as that refresh would have; the task as it then is, or as it was for anything else on top. A clean merge made
 * by hand in the loop's exact form counts as the loop's (ROL-D19): the light check may not have run there, the stack's full
 * check will, on documents too (CHK-D13). A record already written for that tip says more, or as much: it stays.
 */
const recordLostRefresh = (paths, settings, task, base, tip) => {
  if (task.tip === undefined || tip === task.tip || !onlyBaseMerges(paths.checkout, task, task.tip, tip)) return task;
  console.log(`${task.id}: ${task.branch} was pushed at ${tip.slice(0, 12)} by a refresh whose end was lost: recorded now`);
  const isRecorded = readChecksRecord(paths, task.branch)?.sha === tip;
  const pushed = isRecorded ? {} : recordPush(paths, { ...task, base }, settings, paths.checkout, tip, "light", { note: UNCHECKED_NOTE });
  moveLocalBranch(paths.checkout, task.branch, tip);
  return followed({ ...task, ...pushed, workTip: workTipOf(task) }, { tip, now: new Date() });
};

/**
 * FLW-R4: a branch already following: its mark cleared (FLW-R6), and its base main once the branch it stacked on was
 * merged, its review copy's stack line with it (REV-D11). The task as it was when nothing changes.
 */
const alreadyFollowing = (paths, task, base) => {
  // FLW-R5: an upkeep left due goes with the mark (a running one holds the loop: never seen here).
  const cleared = task.notFollowing || task.upkeep ? followed(task, { tip: task.tip, now: new Date() }) : task;
  if (base === (task.base ?? "main")) return cleared;
  const rebased = { ...cleared, base };
  try {
    // CHK-D7: the tip is the same: what its check's record says still stands.
    const record = readChecksRecord(paths, task.branch);
    if (rebased.tip) writeReviewCopy(paths, rebased, paths.checkout, rebased.tip, record?.sha === rebased.tip ? record.note : undefined);
  } catch (error) {
    console.log(`${task.id}: the review copy keeps its old base: ${String(error.message ?? error).split("\n")[0]}`);
  }
  return rebased;
};

/**
 * FLW-R4, R6, ROL-R8: the refreshes in the corrector's worktree, in order, each on a detached HEAD. A stop or a pause requested, or a
 * correction that arrives meanwhile (`correctionArrived`, ROL-R16), ends them between two branches. Returns { changed }, the
 * ids of the tasks whose file changed (followed, marked, or their upkeep due), and { unpushed }, why each push that failed for
 * now did.
 */
const refreshDoneBranches = (paths, settings, plan, tips, correctionArrived) => {
  const { checkout, corrector } = paths;
  const changed = [];
  const unpushed = [];
  for (const { task, base } of plan) {
    const hold = startsHold(paths);
    if (hold !== null) {
      console.log(`${hold}: the other done branches are refreshed later`);
      break;
    }
    if (correctionArrived()) {
      console.log("a correction arrived: the other done branches are refreshed after it");
      break;
    }
    const { decision, branchTip, baseTip } = followDueIn(checkout, tips, task, base);
    if (decision === "unknown" || decision === "held") continue;
    if (decision === "current") {
      const updated = alreadyFollowing(paths, recordLostRefresh(paths, settings, task, base, branchTip), base);
      if (updated !== task) {
        writeTask(paths.tasks, updated);
        changed.push(task.id);
      }
      continue;
    }
    const problem = readyCorrector(paths);
    if (problem !== null) {
      console.log(`done branches not refreshed: ${problem}`);
      break;
    }
    // CHK-D8: the walk's checks take minutes: a branch merged since it began is left to the next step, which retires it.
    if (mergedMeanwhile(checkout, task)) {
      console.log(`${task.id}: ${task.branch} was merged meanwhile: not refreshed`);
      continue;
    }
    const result = refreshBranch(paths, task, settings, base, baseTip);
    // Undone before the folder moves: a check may have left it on a local branch, which a reset to a commit would move;
    // and not at all when the check removed its .git: git would act on a repository above it (the next job makes it again).
    if (result.tip === undefined && isWorktreeOf(checkout, corrector)) putBack(corrector, { branch: "", sha: branchTip });
    if (result.later !== undefined) {
      console.log(`${task.id}: ${task.branch} not brought up to ${base} yet: ${result.later}`);
      unpushed.push(result.later);
      continue;
    }
    if (result.upkeep !== undefined) {
      // FLW-R5: started after the other refreshes (startDueUpkeep), once the gate allows it.
      writeTask(paths.tasks, upkeepDue(task, { base, tip: branchTip, baseTip, failure: result.upkeep, now: new Date() }));
    } else if (result.reason !== undefined) {
      const { upkeep: _earlier, ...rest } = task;
      writeTask(paths.tasks, notFollowing(rest, { base, reason: result.reason, baseTip, tip: branchTip, now: new Date() }));
      console.log(`${task.id}: ${task.branch} can't follow ${base}: ${result.reason}`);
    } else {
      tips.set(task.branch, result.tip);
      // REV-R2, R3: the records of the new tip, the base main once the stack base is merged; written before
      // anything else can fail (review).
      const { level, recordExtras } = afterLightCheck(checkout, settings, { base, commit: result.tip });
      const pushed = recordPush(paths, { ...task, base }, settings, corrector, result.tip, level, recordExtras);
      writeTask(paths.tasks, followed({ ...task, ...pushed, workTip: workTipOf(task) }, { tip: result.tip, now: new Date() }));
      console.log(`${task.id}: ${base} merged into ${task.branch}, checked and pushed`);
      moveLocalBranch(checkout, task.branch, result.tip);
    }
    changed.push(task.id);
  }
  // Kept: they may be the user's to see. The refreshes don't need the checkout; a task does.
  if (changed.length && git(checkout, "status", "--porcelain").out) console.log(`uncommitted changes in ${checkout}: no session starts there until they are put away, or committed on a branch of their own`);
  if (changed.length) commitFolder(paths.folder, `director: done branches follow their base: ${changed.join(", ")}`.slice(0, 200));
  return { changed, unpushed };
};

// ---- DIR-S4: filling the roadmap ----
// DIR-D19: the fill session works on copies (goals.md, roadmap.md, suggestions.md) in a folder of its own, outside
// the director's folder; the loop merges back only what passes the check. The user's files are never touched by it,
// and the fill's state (fill/ in the director's folder) is outside its working folder.

const readFill = (fillFolder) => {
  const text = readIfPresent(join(fillFolder, "state.json"));
  return text === undefined ? undefined : JSON.parse(text);
};
const writeFill = (fillFolder, state) => {
  mkdirSync(fillFolder, { recursive: true });
  writeFileSync(join(fillFolder, "state.json"), `${JSON.stringify(state, null, 2)}\n`);
};
const hashOf = (path) => createHash("sha256").update(readIfPresent(path) ?? "").digest("hex");
const fillHashes = (folder) => ({ goals: hashOf(join(folder, "goals.md")), settings: hashOf(join(folder, "settings.json")), roadmap: hashOf(join(folder, "roadmap.md")) });
const FILL_FILES = ["goals.md", "roadmap.md", "suggestions.md"];

/**
 * DIR-R9: how many of the mailbox's branches (as last fetched) wait for review, or null when git can't say.
 * `alsoMerged`: branches known merged though main lacks their tip (FLW-S2: refreshed after their merge).
 */
const unreviewedCount = (checkout, alsoMerged = []) => {
  const listed = git(checkout, "for-each-ref", "--format=%(refname)", "refs/remotes/origin/");
  const merged = git(checkout, "for-each-ref", "--format=%(refname)", "--merged", "refs/remotes/origin/main", "refs/remotes/origin/");
  if (listed.status !== 0 || merged.status !== 0 || git(checkout, "rev-parse", "--verify", "-q", "refs/remotes/origin/main").status !== 0) return null;
  const names = (out) => out.split("\n").filter((ref) => ref.startsWith("refs/remotes/origin/") && ref !== "refs/remotes/origin/HEAD").map((ref) => ref.slice("refs/remotes/origin/".length));
  return countUnreviewed(names(listed.out), new Set([...names(merged.out), ...alsoMerged]));
};

const fillPrompt = (project, outcomePath) =>
  [
    `You are the director of ${project}, filling its roadmap, unattended. This folder holds copies of the director's files: goals.md (the user's goals, long-term goals and rules), roadmap.md (the items so far, all done or blocked) and suggestions.md. The project's checkout is ~/${project}: read it, never change it.`,
    "Append to the end of roadmap.md only items that serve a goal or a long-term goal stated in goals.md: one line `- <id>: <title>` each, followed by the line `  - goal: <the goal it serves, as goals.md says it>`, and if needed `  - after: <ids>`. An id is lowercase letters, digits and dashes, at most 63 characters, and new: never one already in roadmap.md, even a removed item's. One item is one reviewable slice of work. Never change, reorder or remove the items already there.",
    "Add every other idea (useful, but serving no stated goal) at the end of suggestions.md, one line each: it is for the user's next review, never coded before the user accepts it. Change nothing already there.",
    "Work only in this folder; run no git command; never push.",
    `Before you end, write ${outcomePath} as JSON: {"outcome": "filled", "summary": "<the items added>"} when you added items, or {"outcome": "nothing", "summary": "<why nothing serves the goals>"}.`,
  ].join("\n\n");

/** DIR-R5, DIR-R9, DIR-D19: the roadmap done: a fill started (on the gate's go), or why not. */
const fillStep = (paths, project, dryRun, settings) => {
  const hashes = fillHashes(paths.folder);
  const tasks = readTasks(paths.tasks);
  // FLW-S2: a branch merged at the tip of its work (refreshed since) is no longer waiting for review.
  const mergedBranches = [...mergedTasks(paths.checkout, tasks, { fetch: false })].map((id) => tasks[id].branch);
  const unreviewed = unreviewedCount(paths.checkout, mergedBranches);
  if (unreviewed === null) {
    console.log("the roadmap is done; the mailbox's branches can't be counted (no origin/main fetched?): no new item until they can");
    return "idle";
  }
  const decision = fillDecision({ keepGoing: settings.keepGoing, unreviewed, limit: settings.unreviewedLimit, lastFill: readFill(paths.fill), hashes, tasks });
  if (decision.kind === "off") {
    console.log("the roadmap is done: nothing more starts until items are added (keepGoing is off)");
    return "idle";
  }
  if (decision.kind === "limit") {
    const one = decision.unreviewed === 1;
    console.log(`the roadmap is done; ${decision.unreviewed} branch${one ? "" : "es"} wait${one ? "s" : ""} for review (limit ${decision.limit}): no new item until some are reviewed`);
    return "idle";
  }
  if (decision.kind === "unchanged") {
    console.log("the roadmap is done; the last fill gave nothing usable: none until goals.md, settings.json or roadmap.md change");
    return "idle";
  }
  const gate = askGate(project, dryRun);
  if (!gate.go) {
    console.log(`the roadmap's fill waits for the quota gate: ${gate.report}`);
    return "idle";
  }
  if (dryRun) {
    console.log(`(dry run) would start a session filling the roadmap, on copies in ${paths.fillWork}`);
    return "idle";
  }
  const hold = startsHold(paths);
  if (hold !== null) {
    console.log(`the roadmap's fill is not started: ${hold}`);
    return "idle";
  }
  const now = new Date();
  const session = `${stamp(now)}-${process.pid}-fill.jsonl`;
  mkdirSync(paths.sessions, { recursive: true });
  // The copies: the session's working folder, and the start kept where it doesn't work.
  rmSync(paths.fillWork, { recursive: true, force: true });
  mkdirSync(paths.fillWork, { recursive: true });
  mkdirSync(join(paths.fill, "start"), { recursive: true });
  for (const name of FILL_FILES) {
    const text = readIfPresent(join(paths.folder, name)) ?? "";
    writeFileSync(join(paths.fillWork, name), text);
    writeFileSync(join(paths.fill, "start", name), text);
  }
  const outcomePath = join(paths.fillWork, "outcome.json");
  const pid = spawnClaude(paths, session, {
    prompt: fillPrompt(project, outcomePath),
    flags: claudeFlags(settings, "director"),
    cwd: paths.fillWork,
    // No repository above the copies: a git command there finds none.
    env: { DIRECTOR_FILL: "1", DIRECTOR_OUTCOME: outcomePath, GIT_CEILING_DIRECTORIES: dirname(paths.fillWork) },
    what: "the fill session",
  });
  if (pid === undefined) {
    console.log("claude could not be started: no fill");
    return "idle";
  }
  writeFill(paths.fill, { running: true, startedAt: now.toISOString(), session, pid, ...identityOf(pid), hashes });
  console.log(`filling the roadmap on copies in ${paths.fillWork} (session ${session})`);
  return "running";
};

const readOutcome = (path) => {
  try {
    const outcome = JSON.parse(readIfPresent(path) ?? "null");
    return ["filled", "nothing"].includes(outcome?.outcome) ? outcome : null;
  } catch {
    return null;
  }
};

/**
 * DIR-D19: a running fill settled: still running (said), or ended (its session gone, past taskHours, or `cutRequested`:
 * a stop, or a correction, ROL-Q20): its
 * copies merged back (lib/fill.mjs mergeFill) and committed, even with nothing changed. Returns the fill's state,
 * with `endedNow` when it ended in this step.
 */
const settleFill = (paths, settings, { cutRequested, dryRun }) => {
  const state = readFill(paths.fill);
  if (!state?.running) return state;
  const alive = sessionAlive(state);
  const late = Date.now() - new Date(state.startedAt).getTime() > settings.taskHours * HOUR_MS;
  if (alive && !late && !cutRequested) {
    console.log(`the roadmap's fill is running (since ${state.startedAt})`);
    return state;
  }
  if (dryRun) {
    console.log("(dry run) would end the roadmap's fill and merge its copies back");
    return state;
  }
  if (alive) interrupt(state);
  const outcome = readOutcome(join(paths.fillWork, "outcome.json"));
  const read = (folder) => ({ roadmap: readIfPresent(join(folder, "roadmap.md")) ?? "", suggestions: readIfPresent(join(folder, "suggestions.md")) ?? "" });
  const merged = mergeFill({
    start: read(join(paths.fill, "start")),
    live: read(paths.folder),
    work: read(paths.fillWork),
    knownIds: Object.keys(readTasks(paths.tasks)),
    cut: alive || quotaRefused(join(paths.sessions, state.session)),
    answered: outcome !== null,
  });
  if (merged.roadmap !== undefined) writeFileSync(join(paths.folder, "roadmap.md"), merged.roadmap);
  if (merged.suggestions !== undefined) writeFileSync(join(paths.folder, "suggestions.md"), merged.suggestions);
  for (const note of merged.notes) console.log(`the fill: ${note}`);
  const message = {
    filled: () => `director: roadmap filled: ${merged.added.join(", ")}`,
    nothing: () => "director: roadmap fill added nothing",
    refused: () => `director: roadmap fill refused: ${merged.reason}`.slice(0, 200),
    failed: () => "director: roadmap fill failed: it gave no answer",
    stopped: () => `director: roadmap fill stopped${merged.reason ? `: ${merged.reason}` : ""}`.slice(0, 200),
    "set-aside": () => `director: roadmap fill set aside: ${merged.reason}`.slice(0, 200),
  }[merged.outcome]();
  commitFolder(paths.folder, message, ["roadmap.md", "suggestions.md"].filter((path) => existsSync(join(paths.folder, path))), { always: true });
  if (outcome?.summary) console.log(`the fill says: ${String(outcome.summary).slice(0, 300)}`);
  const dirty = git(paths.checkout, "status", "--porcelain");
  if (dirty.status === 0 && dirty.out.trim()) console.log(`the fill left changes in the checkout ${paths.checkout}: a task in the checkout can't start until they are dealt with`);
  // The hashes after the merge: a fill that held waits for a change made after it.
  const ended = { running: false, startedAt: state.startedAt, endedAt: new Date().toISOString(), session: state.session, outcome: merged.outcome, ...(merged.reason ? { reason: merged.reason } : {}), added: merged.added, hashes: fillHashes(paths.folder) };
  writeFill(paths.fill, ended);
  console.log(message);
  return { ...ended, endedNow: true };
};

/**
 * One step of the loop: { state ("stopped" when a stop request was answered), settings (the ones it used) }.
 * DIR-S2b: in the long-lived loop (not `once`), a settings.json or roadmap.md the user got wrong is said and starts
 * nothing, but never ends the loop: the running attempt is still settled (with the last good settings) and a stop
 * request still answered. By hand (`once`), it stops the loop with its line, as before.
 */
const step = (paths, project, dryRun, { once = true, lastSettings } = {}) => {
  const outside = outsideChanges(paths.folder);
  // Cut: a sent folder can hold thousands of files, and Linux takes no argument over 128 KiB (CUT-R11).
  if (outside.length && !dryRun) commitFolder(paths.folder, `outside: ${outside.join(", ")} changed`.slice(0, 200), outside);
  if (outside.length && dryRun) console.log(`(dry run) would commit what changed from outside: ${outside.join(", ")}`);
  const parsedSettings = parseSettings(readIfPresent(join(paths.folder, "settings.json")));
  if (!parsedSettings.ok && once) throw new UsageError(`settings.json: ${parsedSettings.error}`);
  const roadmap = parseRoadmap(readIfPresent(join(paths.folder, "roadmap.md")) ?? "");
  if (!roadmap.ok && once) throw new UsageError(`roadmap.md: ${roadmap.error}`);
  if (!parsedSettings.ok) console.error(`settings.json: ${parsedSettings.error}: nothing starts until it is fixed`);
  if (!roadmap.ok) console.error(`roadmap.md: ${roadmap.error}: nothing starts until it is fixed`);
  const settings = parsedSettings.ok ? withAllowedBuilders(paths, parsedSettings.settings, dryRun) : lastSettings;
  if (parsedSettings.ok && !dryRun) makeSuitesFolder(paths, settings);
  const stopRequested = existsSync(join(paths.folder, ".nbs-stop-requested"));
  const pausedAt = pausedSince(paths);
  recordPause(paths, pausedAt, dryRun);
  // Here for the steps that end before the queue is read, a pause's.
  recordSuiteRequests(paths, dryRun);
  // DSK-Q7: before the tasks are read; while it can't be written, nothing starts on what the file still says.
  if (unsavedRecheck !== null && !saveRecheck(paths, unsavedRecheck) && !stopRequested) {
    // DSK-R1: what may free the space it lacks.
    diskHeld(paths, [], dryRun);
    return { state: "idle", settings };
  }
  // ROL-R10: first, so that the impact above an ended one can start in this step.
  if (!stopRequested && pausedAt === null) endStuckImpacts(paths, dryRun);
  const tasks = readTasks(paths.tasks);
  const items = roadmap.ok ? roadmap.items : [];
  // ROL-R16: with wrong settings nothing starts, a correction included: nothing is interrupted for it.
  const interruption = parsedSettings.ok && !stopRequested ? interruptionOf(paths, project, settings, { tasks, items, pausedAt, dryRun }) : NO_INTERRUPTION;
  if (interruption.wait) console.log(`correction ${waitName(interruption.wait)} waits: ${interruption.wait.reason}`);
  if (interruption.wait && !dryRun) recordCorrectionWait(paths, interruption.wait);
  if (interruption.saysStuck && !interruption.wait) sayCorrectionWait(paths, interruption.stuck[0], dryRun);
  const interruptedFor = interruption.cause;
  // S6 (review): on a stop, every running session gets its SIGINT at once; each is then settled in turn. So it is for a
  // correction (ROL-R16).
  const signalled = new Set();
  // Each is judged at this time: the full check of one that ended can take hours, no part of another's time limit.
  const now = new Date();
  if ((stopRequested || interruptedFor !== undefined) && settings && !dryRun) {
    for (const task of Object.values(tasks).filter((task) => task.state === "running")) {
      const attempt = task.attempts.at(-1);
      if (sessionAlive(attempt)) {
        signalled.add(task.id);
        try {
          process.kill(-attempt.pid, "SIGINT");
        } catch {}
      }
    }
  }
  // The signalled ones first: none is checked, and until its end is written a loop that dies leaves it a failed attempt.
  const toSettle = Object.values(tasks).filter((task) => task.state === "running").sort((a, b) => Number(signalled.has(b.id)) - Number(signalled.has(a.id)));
  // Without settings ever read (wrong from the start), the running attempt waits for them; a stop is still answered.
  const settled = settings ? toSettle.map((task) => settleRunning(paths, task, settings, { now, stopRequested, interruptedFor, dryRun, signalled })) : [];
  const fill = settings ? settleFill(paths, settings, { cutRequested: stopRequested || interruptedFor !== undefined, dryRun }) : readFill(paths.fill);
  // FLW-R5, FLW-D18: a running upkeep session holds the loop, like a fill; a stop interrupts it.
  const upkeeps = settings ? Object.values(tasks).filter((task) => task.upkeep?.state === "running") : [];
  for (const task of upkeeps) settleUpkeep(paths, settings, task, { stopRequested, dryRun });
  // FLW-R11: a running impact session too.
  const impacts = settings ? Object.values(tasks).filter((task) => task.impact?.state === "running") : [];
  for (const task of impacts) settleImpact(paths, settings, task, { stopRequested, dryRun });
  if (upkeeps.length > 0 || impacts.length > 0) leaveDeliveredBranch(paths, dryRun);
  const suite = settleSuite(paths, { suiteCommand: parsedSettings.ok ? settings.suiteCommand : undefined, stopRequested, dryRun });
  if (stopRequested) {
    if (dryRun) {
      console.log("(dry run) a stop is requested: would answer wrapped-up and exit");
      return { state: "stopped", settings };
    }
    tryWrite("the director's folder commit", () => commitFolder(paths.folder, "director: stopped on request"));
    tryWrite(".nbs-wrapped-up", () => writeFileSync(join(paths.folder, ".nbs-wrapped-up"), `${new Date().toISOString()}\n`));
    console.log("a stop was requested: wrapped up");
    return { state: "stopped", settings };
  }
  // ROL-R20: here for the steps that end before nextStep, which looks again once the mailbox is fetched.
  if (settings) recordUnmergedHold(paths, settings, dryRun);
  // A step that ends an attempt (or a fill) starts nothing: the next step does. A running fill holds the roadmap.
  const running = settled.filter((task) => task.state === "running" && !task.wouldEnd);
  // DSK-R1: what may free the space the queue lacks.
  if (suite === "unsaved") diskHeld(paths, running, dryRun);
  if (settled.length > running.length || fill?.running || fill?.endedNow || upkeeps.length || impacts.length || suite === "settled" || suite === "unsaved") return { state: "running", settings };
  // ROL-R18, ROL-Q8: what ran has settled; paused, only the merges on main are recorded.
  if (pausedAt !== null) {
    if (running.length === 0) recordMerges(paths, dryRun);
    return { state: running.length > 0 ? "running" : "idle", settings };
  }
  // CHK-D10: without a proof that had them beside, the big tests hold every start, a correction's and a refresh's included.
  if (suite === "running" && !settings?.suiteBeside) {
    const { branch, run } = runningSuite(readQueue(paths));
    console.log(`the big tests of ${branch} run since ${run.startedAt}: nothing starts before their end, ${run.hours} h at most`);
    return { state: running.length > 0 ? "running" : "idle", settings };
  }
  // FLW-R8: with no session running, a pending correction goes before the refreshes, the roadmap and the fill; a stop
  // item doesn't hold it (the roadmap may even be unreadable: its items only name a correction's task).
  const alreadyPending = new Set(pendingCorrections(paths));
  const correctionArrived = () => pendingCorrections(paths).some((file) => !alreadyPending.has(file));
  // FLW-R8: one that the refreshes of this step let start goes first, at the next step.
  const stuckBefore = running.length === 0 ? stuckNames(paths, items) : new Set();
  const correctionFreed = () => {
    if (stuckBefore.size === 0) return false;
    const stillStuck = stuckNames(paths, items);
    return [...stuckBefore].some((file) => !stillStuck.has(file));
  };
  const arrivals = { correctionArrived, correctionFreed };
  if (parsedSettings.ok && running.length === 0 && repairStep(paths, project, settings, dryRun, items, arrivals)) return { state: "running", settings };
  if (parsedSettings.ok && running.length === 0) {
    const correction = correctionStep(paths, project, settings, dryRun, { items });
    if (correction === "started") return { state: "running", settings };
    if (correction === "held") return { state: "idle", settings };
  }
  // ROL-R16: an interrupted task goes on once the corrections are done, the repairs too: never beside one, nor while one waits for the
  // running sessions' end.
  const correcting = interruption.wait !== undefined || running.some((task) => task.attempts.at(-1).correction !== undefined);
  const resumed = parsedSettings.ok && !correcting && running.length < settings.allowedBuilders ? resumeInterrupted(paths, project, settings, items, running, dryRun) : null;
  if (resumed === "started") return { state: "running", settings };
  // FLW-R8, R9 (review): while sessions run, a pending correction (or one running, its file still pending) holds every
  // new start: the running sessions end, then it goes first, its retries with it, never as a plain roadmap attempt. Not one
  // that can't start even then (ROL-D23).
  const stuck = new Set(interruption.stuck.map(({ file }) => file));
  // ROL-R13: nor beside a branch's correction that waits for their end.
  if (running.length > 0 && (interruption.wait !== undefined || pendingCorrections(paths).some((file) => !stuck.has(file)))) {
    if (running.length >= settings.allowedBuilders) return { state: "running", settings };
    console.log("a correction is pending: nothing else starts until the running sessions end");
    return { state: "running", settings };
  }
  // DIR-R16: after the corrections, before anything else new.
  if (parsedSettings.ok && proofStep(paths, settings, { running, isSuiteRunning: suite === "running", dryRun })) return { state: running.length ? "running" : "idle", settings };
  // FLW-R4: between tasks, before the next item is chosen (it may stack on a branch refreshed here).
  const fetched = settings && running.length === 0 ? followStep(paths, settings, dryRun, project, arrivals) : false;
  if (correctionArrived() || correctionFreed()) return { state: "running", settings };
  // FLW-R5, R11: an upkeep or impact session started here holds the rest of the step.
  if (Object.values(readTasks(paths.tasks)).some((task) => task.upkeep?.state === "running" || task.impact?.state === "running")) return { state: "running", settings };
  if (settings && running.length === 0 && recheckStep(paths, settings, dryRun)) return { state: "idle", settings };
  const queued = settings ? queueSuites(paths, settings, dryRun) : [];
  // CHK-D11: the loop's own, just written, goes first as any other (FLW-R8), at the next step.
  if (correctionArrived()) return { state: "running", settings };
  // CHK-D8: no branch's full check runs twice in a step: filled by checkNextStack.
  const unjudged = new Set();
  if (settings && askedStep(paths, settings, queued, { running, unjudged, dryRun })) return { state: running.length ? "running" : "idle", settings };
  // Read again: askedStep may have put an entry off. Not in a dry run, which writes no queue, nor when nothing may run.
  const suites = dryRun || queued.length === 0 ? queued : readQueue(paths);
  // CHK-D10: beside the sessions, no task waits for them; `idle` still waits until no task can start.
  if (settings?.suiteBeside && settings.suiteWhen !== "idle") startSuite(paths, settings, suites, { running, dryRun });
  // `resumed` held (ROL-R16): no other item goes before the interrupted one.
  if (!parsedSettings.ok || !roadmap.ok || resumed === "held") {
    // CHK-D8, CHK-D10: no item can start: the stacks' checks go on, then the big tests.
    if (settings && running.length === 0 && !checkNextStack(paths, settings, { dryRun, unjudged })) startSuite(paths, settings, suites, { running, dryRun });
    return { state: running.length ? "running" : "idle", settings };
  }
  // DIR-R6: one more task while fewer than the maximum run.
  if (running.length >= settings.allowedBuilders) return { state: "running", settings };
  const started = nextStep(paths, project, dryRun, roadmap, tasks, settings, { running, fetched, suites, unjudged });
  return { state: running.length ? "running" : started, settings };
};

/**
 * The rest of a step: the next item started, if the roadmap, the quota gate and the checkout allow it. `fetched`: the
 * mailbox was fetched in this step already (FLW-R4's refresh). `suites`: the big tests' queue (queueSuites);
 * `unjudged`: the tasks whose full check could not be judged in this step.
 */
const nextStep = (paths, project, dryRun, roadmap, tasks, settings, { running, fetched, suites, unjudged }) => {
  // DIR-R6: the areas of the running tasks, from their items as the roadmap says now (an item gone: everything).
  const busy = running.map((task) => roadmap.items.find((item) => item.id === task.id)?.areas ?? []);
  const taskStates = readTasks(paths.tasks);
  const merged = mergedTasks(paths.checkout, tasks, { fetch: !dryRun && !fetched });
  const { waiting: specWaiting, older } = specsWaiting(paths.checkout, taskStates, merged, readApprovals(paths));
  if (!dryRun) recordOlderSpecs(paths, older);
  const { unchecked, failing } = fullChecksMissing(paths, settings, merged);
  const newItemsHold = recordUnmergedHold(paths, settings, dryRun);
  const next = nextTurn(roadmap.items, withCorrectionsHeld(taskStates, pendingCorrections(paths)), merged, { slicesPerTurn: settings.slicesPerTurn, busy, specWaiting, unchecked, failing, newItemsHold });
  // CHK-D8: the stacks' full checks, one judged run a step, never beside a session: of the chain left before another one's item
  // starts, of every stack when no item can start.
  const checksStack = (ids) => running.length === 0 && checkNextStack(paths, settings, { dryRun, ids, unjudged });
  // CHK-D10: then the big tests, at the same moments; `idle`: only when no item can start.
  const checksThenTests = (ids) => checksStack(ids) || (!(ids && settings.suiteWhen === "idle") && startSuite(paths, settings, suites, { running, ids, dryRun }));
  if (next.kind === "stop") {
    console.log(`stop item next${next.reason ? `: ${next.reason}` : ""}: nothing starts until it is removed from the roadmap`);
    checksThenTests();
    return "idle";
  }
  if (next.kind === "none") {
    if (checksThenTests()) return "idle";
    // A fill only with nothing running (S6: a running task whose item left the roadmap isn't in roadmapDone's view).
    if (running.length > 0 || !roadmapDone(roadmap.items, readTasks(paths.tasks))) {
      console.log(next.why);
      return "idle";
    }
    return fillStep(paths, project, dryRun, settings);
  }
  if (fullCheckHeld(paths, settings, dryRun)) return "idle";
  if (next.checkFirst && checksThenTests(next.checkFirst)) return "idle";
  const gate = askGate(project, dryRun);
  if (!gate.go) {
    console.log(`${next.item.id} waits for the quota gate: ${gate.report}`);
    // A check costs no quota.
    checksThenTests();
    return "idle";
  }
  if (diskHeld(paths, running, dryRun)) return "idle";
  if (dryRun) {
    console.log(`(dry run) would start ${next.item.id} on ${next.item.branch}${next.base === "main" ? "" : ` stacked on ${next.base}`}`);
    return "idle";
  }
  startSession(paths, project, next.item, taskStates, settings, running, next);
  return "running";
};

const main = async (args) => {
  const { dryRun, once, project: named } = parseArguments(args);
  const home = homedir();
  const project = chooseProject(named, home);
  const folder = join(home, "director", project);
  if (!existsSync(folder)) throw new UsageError(`no director's folder: ${folder}`);
  const paths = {
    folder,
    tasks: join(folder, "tasks"),
    fill: join(folder, "fill"),
    worktrees: join(home, `${project}-tasks`),
    fillWork: join(home, ".cache", "nbs-director", project, "fill-work"),
    checkout: join(home, project),
    corrector: join(home, `${project}-corrector`),
    sessions: join(home, ".agent-workflow", "logs", project, "director", "sessions"),
  };
  // One loop per director's folder; the lock is never committed.
  const lock = join(folder, ".nbs-loop.lock");
  const holder = dryRun ? null : takeLock(lock);
  if (holder?.pid !== undefined) throw new UsageError(`another director-loop runs for this project (pid ${holder.pid}, ${lock})`);
  if (holder !== null) throw new UsageError(`another director-loop took the lock for this project first (${lock})`);
  // DIR-S2b: the long-lived loop's own record, next to its sessions (pulled with them; appended, never rewritten).
  if (!dryRun && !once) logTo(join(dirname(paths.sessions), "loop.log"));
  leaveDeliveredBranch(paths, dryRun);
  let lastSettings;
  for (;;) {
    const { state, settings } = step(paths, project, dryRun, { once, lastSettings });
    lastSettings = settings ?? lastSettings;
    if (once || state === "stopped") return 0;
    await pause(join(folder, ".nbs-stop-requested"));
  }
};

/** DIR-S2b: every line the loop says is also appended, timed, to its log file. */
const logTo = (path) => {
  mkdirSync(dirname(path), { recursive: true });
  for (const name of ["log", "error"]) {
    const say = console[name];
    console[name] = (...args) => {
      say(...args);
      // DSK-Q7: a log line that can't be written (a full disk) is lost, never a crash.
      try {
        appendFileSync(path, `${new Date().toISOString()} ${format(...args)}\n`);
      } catch {
        // said on the console above
      }
    };
  }
};

/**
 * DIR-S2b: the pause between steps, in the event loop so Node reaps ended sessions (no zombie); it ends at once on a
 * stop request (checked each second).
 */
const pause = async (request) => {
  for (let waited = 0; waited < STEP_PAUSE_MS && !existsSync(request); waited += 1000) await new Promise((resolve) => setTimeout(resolve, 1000));
};

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(`director-loop: ${error.message}`);
    process.exitCode = 2;
  },
);
