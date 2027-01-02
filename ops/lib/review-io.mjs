// The review by hand (spec docs/specs/PRM-pr-and-meetings.md, PRM-S4: PRM-R5, R6, R7, PRM-D17), run as the user.
// prepare: the report, from the hourly copy and the staging repo; never the mailbox, the wrapper or gh; never a push.
// push: one fresh bundle, the backup push from the staging repo, draft PRs on the backup repo for the branches whose
// tip matches their passing record and whose branch on GitHub's backup is that commit; never the project repo, never
// forced. Everything the VM wrote reaches the report as one line (oneLine): no line of it is the VM's.
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BRANCH_TYPES } from "../hooks/pre-receive.mjs";
import { readChecksRecord } from "./checks-record-io.ts";
import { isRecordQuestion, parseDeliveredRecord, viewSource } from "./delivered-record.ts";
import { checkoutPath, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { backupUrlFor, correctionLines, keyBranch, listedCorrectionKeys, newRecordKeys, notFollowingLines, oneLine, parsePrepared, parsePreparedCorrections, parsePreparedResolutions, parsePreparedSuggestions, preparedText, progressItems, readiness, recordKeys, reportText } from "./review-report-plan.mjs";
import { reportCounts } from "./prepare-review.ts";
import { listedResolutionKeys, resolutionLines } from "./resolutions-sent.ts";
import { readSent } from "./resolutions-sent-io.ts";
import { copyAge, FILE_MAX, newSuggestions, parseTaskState, reviewFacts, reviewOrder, settleList, shownSuggestions, suggestionLines, waitingTasks } from "./review-plan.ts";
import { branchTitle, checkoutGit, freshStaging, ghList, stagingGit, userRun } from "./pr-io.mjs";
import { branchRefusal, fitBody, isOid, prBody, printable } from "./pr-plan.mjs";
import { shellLine } from "./nbs-steps.mjs";

const HEADS = "refs/heads/";
const PROGRESS_MAX = 1024 * 1024;
const USAGE_MAX = 1024 * 1024;
const RECORDS_MAX = 500;
const failed = (result) => oneLine(result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().split("\n").slice(-3).join(" / "));
const stop = (error) => ({ ok: false, error: printable(error) });

// PRM-D19: the keys of the records the reports covered, per project, next to its reports.
const PREPARED = "prepared.json";
const PREPARED_MAX = 1024 * 1024;

/**
 * A regular file read without following a link, at most max bytes: {text}, {tooBig: true}, or null (missing, a link,
 * not a file, unreadable).
 */
const readPlain = (path, max) => {
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (!fstatSync(descriptor).isFile()) return null;
    const buffer = Buffer.alloc(max + 1);
    let length = 0;
    for (let read = 1; read > 0 && length <= max; length += read) read = readSync(descriptor, buffer, length, max + 1 - length, null);
    return length > max ? { tooBig: true } : { text: buffer.toString("utf8", 0, length) };
  } catch {
    return null;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
};

const lstatOrNull = (path) => {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) ?? null;
  } catch {
    return null;
  }
};

const listOrEmpty = (dir) => {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
};

/** SND-R9: the names of the files in a folder of the copy; none when it is missing, a link, or can't be listed. */
export const listCopyFiles = (dir) => {
  if (!lstatOrNull(dir)?.isDirectory()) return [];
  return listOrEmpty(dir).filter((name) => lstatOrNull(join(dir, name))?.isFile());
};

/**
 * PRM-R5: the checks records of the hourly copy, by branch ({error} when unreadable): only checks/<type>/<slug>.json
 * (a branch is <type>/<slug>, the slug without a slash), no link followed, at most RECORDS_MAX read; others noted.
 */
const readRecords = (checksDir) => {
  const records = new Map();
  const notes = [];
  let seen = 0;
  for (const type of BRANCH_TYPES) {
    const typeDir = join(checksDir, type);
    const stat = lstatOrNull(typeDir);
    if (!stat || !stat.isDirectory()) continue;
    for (const name of listOrEmpty(typeDir)) {
      if (!name.endsWith(".json")) continue;
      const branch = `${type}/${name.slice(0, -".json".length)}`;
      if (seen >= RECORDS_MAX) {
        // PRM-S5 review: past the cap a record isn't read, but still counted by its size and time, so a new one
        // (the copy never deletes: old records pile up) brings a report that names it, never "nothing new".
        if (seen === RECORDS_MAX) notes.push(`more than ${RECORDS_MAX} records: the rest not read (each named "not read")`);
        seen += 1;
        const over = branchRefusal(branch) ? null : lstatOrNull(join(typeDir, name));
        if (over?.isFile()) records.set(branch, { error: `not read: over ${RECORDS_MAX} records (${over.size} bytes, changed ${new Date(over.mtimeMs).toISOString()})` });
        continue;
      }
      seen += 1;
      if (branchRefusal(branch)) {
        notes.push(`a record whose name isn't a branch was not read: ${JSON.stringify(`${type}/${name}`)}`);
        continue;
      }
      const record = readChecksRecord(checksDir, branch);
      if (record) records.set(branch, record);
    }
  }
  return { records, notes };
};

/** The staging repo's branches not in its main, with their tips (as the last bundle showed the mailbox). */
const stagingTips = (staging) => {
  if (!existsSync(staging)) return new Map();
  const hasMain = stagingGit(staging, ["rev-parse", "--verify", "--quiet", `${HEADS}main`]).status === 0;
  const listed = stagingGit(staging, ["for-each-ref", "--format=%(refname) %(objectname)", ...(hasMain ? ["--no-merged", `${HEADS}main`] : []), HEADS]);
  // PRM-S5 review: git that can't run or fails gives no tips (each record then reads as a tip not seen), never a throw.
  if (listed.status !== 0 || typeof listed.stdout !== "string") return new Map();
  return new Map(
    listed.stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" "))
      .filter(([ref, sha]) => ref !== `${HEADS}main` && !branchRefusal(ref.slice(HEADS.length)) && isOid(sha))
      .map(([ref, sha]) => [ref.slice(HEADS.length), sha]),
  );
};

/**
 * PRM-D17: the hourly copy's time and the VM's usage, from usage.json, which each pass that records usage writes whole
 * (HRLY-R7): its time is that pass's (the copied files keep the VM's times); none: both unknown.
 */
export const copyFacts = (logs) => {
  const path = join(logs, "usage.json");
  const stat = lstatOrNull(path);
  if (!stat || !stat.isFile()) return { copyAt: null, usage: null };
  const read = readPlain(path, USAGE_MAX);
  let usage = null;
  try {
    usage = read?.text ? JSON.parse(read.text) : null;
  } catch {
    usage = null;
  }
  return { copyAt: new Date(stat.mtimeMs).toISOString(), usage };
};

/** PRM-R7: the report written: <reportsDir>/<project>/<UTC stamp><suffix>.md, never over another; its path. */
const writeReport = (reportsDir, project, now, text, suffix = "") => {
  const dir = join(reportsDir, project);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = `${now.replace(/[:]/g, "").replace(/\.\d+Z$/, "Z")}${suffix}`;
  const free = [stamp, ...Array.from({ length: 50 }, (_, i) => `${stamp}-${i + 2}`)].find((name) => !existsSync(join(dir, `${name}.md`)));
  if (!free) throw new Error(`no free report name for ${stamp} in ${dir}`);
  const path = join(dir, `${free}.md`);
  writeFileSync(path, text, { flag: "wx", mode: 0o600 });
  return path;
};

/** The report written, or (review) its text shown when it can't be: what was pushed is never lost. */
const saveReport = (reportsDir, project, now, text, suffix, say) => {
  try {
    const report = writeReport(reportsDir, project, now, text, suffix);
    say(`report: ${report}`);
    return { report };
  } catch (error) {
    say("the report can't be written; here it is:");
    for (const line of text.split("\n")) say(line);
    return { error: `the report can't be written: ${oneLine(error.message)}` };
  }
};

/**
 * REV-R8: one file of the copy, read: {text}, or {error} said in the report: a link (never followed), not a file, or
 * over 64 KiB; null when it doesn't exist.
 */
const readCopyFile = (path) => {
  const stat = lstatOrNull(path);
  if (!stat) return null;
  if (stat.isSymbolicLink()) return { error: "not read: a link" };
  if (!stat.isFile()) return { error: "not read: not a file" };
  const read = readPlain(path, FILE_MAX);
  if (!read) return { error: "not read" };
  return read.tooBig ? { error: "not read: over 64 KiB" } : { text: read.text };
};

const notReadNote = (file, error) => `${file} ${error.startsWith("not read") ? error : `not read: ${error}`}`;

/**
 * ROL-R4: a task file's text with its delivered record over it: {source, record} (record null: it has none), or
 * {source, record: null, error} when the record can't be read: the source is then the task file's own.
 */
const withRecord = (source, path, id) => {
  const read = readCopyFile(path);
  if (!read) return { source, record: null };
  if (read.error) return { source, record: null, error: read.error };
  const { record, error } = parseDeliveredRecord(read.text, id);
  if (error) return { source, record: null, error };
  try {
    return { source: viewSource(source, record), record };
  } catch (thrown) {
    // Review: the VM can nest a small file deep enough for this; never a report that fails.
    if (!(thrown instanceof RangeError)) throw thrown;
    return { source, record: null, error: "not read: it or its task file is nested too deep" };
  }
};

/**
 * REV-R2: the task state files of the copy (tasks/<id>.json, not the sessions' outcome files), at most RECORDS_MAX;
 * one whose id isn't its file's name is not read (its review document is never looked for).
 * ROL-R4: each with its delivered record over it; `records`: those records, by task id. One that can't be read is
 * noted, and its task file read alone; `unreadRecords`: the ids of those tasks.
 * @param {string} state the director's folder in the copy
 * @param {(text: string) => any} [parse] a file's text to {id, ...} or {error} (nbs report times reads other fields)
 */
export const readTasks = (state, parse = parseTaskState) => {
  const tasksDir = join(state, "tasks");
  const deliveredDir = join(state, "delivered");
  const changedAt = (name) => Math.max(...[tasksDir, deliveredDir].map((dir) => lstatOrNull(join(dir, name))?.mtimeMs ?? 0));
  // Review: task files are never deleted, so past the cap the newest are read (by time changed, then name), and the
  // others named: a waiting branch or a question is never dropped for its name. ROL-R4: a delivered task's file no
  // longer changes, its record does.
  const names = listOrEmpty(tasksDir)
    .filter((name) => name.endsWith(".json") && !name.endsWith(".outcome.json"))
    .map((name) => ({ name, at: changedAt(name) }))
    .sort((a, b) => b.at - a.at || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((entry) => entry.name);
  const skipped = names.slice(RECORDS_MAX).sort();
  const notes = skipped.length ? [`${skipped.length} older task files not read (over ${RECORDS_MAX}): ${skipped.slice(0, 10).map((name) => `tasks/${name}`).join(", ")}${skipped.length > 10 ? ", …" : ""}`] : [];
  const tasks = [];
  const records = new Map();
  const unreadRecords = new Set();
  for (const name of names.slice(0, RECORDS_MAX)) {
    const read = readCopyFile(join(tasksDir, name));
    const view = read?.text === undefined ? null : withRecord(read.text, join(deliveredDir, name), name.slice(0, -".json".length));
    const task = !read ? null : read.error ? { error: read.error } : parse(view.source);
    const named = task && !task.error && `${task.id}.json` !== name ? { error: "not read: its id is not its file's name" } : task;
    const isRead = named && !named.error;
    if (view?.error) notes.push(`${notReadNote(`delivered/${name}`, view.error)}${isRead ? `; tasks/${name} read alone` : ""}`);
    if (named?.error) notes.push(notReadNote(`tasks/${name}`, named.error));
    if (!isRead) continue;
    tasks.push(named);
    if (view.record) records.set(named.id, view.record);
    if (view.error) unreadRecords.add(named.id);
  }
  return { tasks, notes, records, unreadRecords };
};

/**
 * REV-R4, R7: the done tasks whose recorded tip is in the staging repo's main (an ancestor of it): merged.
 * FLW-S2: or the tip of their own work (a branch refreshed after it was sent, merged at that earlier tip).
 * A tip it doesn't have, or no staging repo, or git failing: not known merged.
 */
export const mergedTasks = (staging, tasks) => {
  if (!existsSync(staging)) return [];
  const inMain = (commit) => isOid(commit) && stagingGit(staging, ["merge-base", "--is-ancestor", commit, `${HEADS}main`]).status === 0;
  return tasks.filter((task) => task.state === "done" && isOid(task.tip)).filter((task) => inMain(task.tip) || inMain(task.workTip));
};

/** REV-R4, R7: the branches of the tasks known merged. */
const mergedBranches = (staging, tasks) => new Set(mergedTasks(staging, tasks).map((task) => task.branch));

/**
 * REV-R4, R7: what the loop director's files say: its branches waiting for review in their order, each with its review
 * document's facts; the list of what waits for the user; the suggestions it shows. listed: those an earlier report showed.
 * FLW-R12, R6: the corrections no earlier report listed (listedCorrections: their keys), and the branches that can't
 * follow their base.
 */
const loopFacts = (paths, entries, listed, listedCorrections) => {
  const { tasks, notes, records, unreadRecords } = readTasks(paths.state);
  const fileOf = (id, inRecord) => `${inRecord ? "delivered" : "tasks"}/${id}.json`;
  const waiting = reviewOrder(
    waitingTasks(tasks, { merged: mergedBranches(paths.staging, tasks) }).map((task) => {
      const document = `reviews/${task.id}.md`;
      const read = readCopyFile(join(paths.state, document));
      const facts = read?.text !== undefined ? reviewFacts(read.text) : { reviewTime: null, decisions: [] };
      const documentProblem = read?.text !== undefined ? null : read ? read.error : "no review document in the copy";
      // DIR-D23: the review time of the session's answer, kept in the task's state, even when the document can't be
      // read; an old-form document's otherwise. A cut one names the file that holds it whole (REV-R8).
      const fromState = task.reviewTime !== null;
      return {
        branch: task.branch,
        base: task.base,
        pushedAt: task.pushedAt,
        document,
        documentProblem,
        reviewTime: fromState ? task.reviewTime : facts.reviewTime,
        reviewTimeWhere: fromState ? fileOf(task.id, records.has(task.id)) : document,
        decisions: facts.decisions,
        checks: entries.find((entry) => entry.name === task.branch),
      };
    }),
  );
  const suggestionsRead = readCopyFile(join(paths.state, "suggestions.md"));
  const statusRead = readCopyFile(join(paths.state, "status.json"));
  let status = null;
  const statusNotes = [];
  try {
    status = statusRead?.text ? JSON.parse(statusRead.text) : null;
  } catch {
    // Review: never silent: the quota holds would vanish from the list without a word.
    statusNotes.push("status.json not read: not JSON");
  }
  const settle = settleList({
    blocked: tasks.filter((task) => task.state === "blocked").map((task) => ({ branch: task.branch, question: task.question, where: fileOf(task.id, isRecordQuestion(task.question, records.get(task.id))) })),
    decisions: waiting.flatMap((entry) => entry.decisions.map((decision) => ({ branch: entry.branch, decision, where: entry.document }))),
    suggestions: newSuggestions(suggestionLines(suggestionsRead?.text ?? ""), listed),
    status,
  });
  const unread = [[suggestionsRead, "suggestions.md"], [statusRead, "status.json"]].filter(([read]) => read?.error).map(([read, name]) => `${name} ${read.error}`);
  // Review: the memory keeps only the suggestions still in the file (it never grows past what the file holds).
  const current = new Set(suggestionLines(suggestionsRead?.text ?? ""));
  return {
    waiting,
    settle,
    shown: shownSuggestions(settle),
    stillListed: (listed ?? []).filter((line) => current.has(line)),
    // FLW-D20: every correction is listed once (review FLW-F2: the keys kept never grow past what the task files hold).
    corrections: correctionLines(tasks, listedCorrections),
    correctionsListed: listedCorrectionKeys(tasks, listedCorrections, unreadRecords),
    notFollowing: notFollowingLines(tasks),
    recordsRead: records.size > 0,
    loopNotes: [...notes, ...unread, ...statusNotes],
  };
};

// Review: loop false leaves out the loop director's files (and their git checks), for a timer run that may stop at
// "nothing new"; withLoop adds them.
const gather = (config, project, tips, listed = null, { loop = true } = {}) => {
  const paths = workspacePaths(config, project);
  const { records, notes } = readRecords(join(paths.state, "checks"));
  const progressRead = readPlain(join(paths.state, "progress.md"), PROGRESS_MAX);
  const progress = progressItems(progressRead?.text ?? "");
  // Review: an unread progress.md must not look like "nothing open".
  const progressNote = progressRead?.tooBig ? ["progress.md not read: over 1 MiB"] : [];
  const entries = readiness({ records, tips });
  const base = { entries, notes: [...progressNote, ...notes], progress, keys: recordKeys(records), ...copyFacts(paths.logs) };
  return loop ? withLoop(paths, base, listed) : base;
};

const withLoop = (paths, base, listed, listedCorrections) => {
  const { loopNotes, ...facts } = loopFacts(paths, base.entries, listed, listedCorrections);
  return { ...base, notes: [...base.notes, ...loopNotes], ...facts };
};

/**
 * PRM-R6, R7: nbs review prepare. Options: dryRun; now (UTC ISO); reportsDir; say (one line); notRefreshed (PRV-D5: why
 * the copy wasn't refreshed, or null); diskWarnings (HRLY-D12: the lines the report opens with). Returns {ok, report?}.
 */
export const prepareReview = (config, project, { dryRun, now, reportsDir, say: sayRaw, onlyNew = false, notRefreshed = null, diskWarnings = [] }) => {
  const say = (line) => sayRaw(printable(line));
  if (!usesWorkspaces(config)) return stop("nbs review needs the split layout (ADR-0015, PRM-D12)");
  const paths = workspacePaths(config, project);
  const preparedPath = join(reportsDir, project, PREPARED);
  const preparedRead = readPlain(preparedPath, PREPARED_MAX)?.text ?? "";
  const listed = parsePreparedSuggestions(preparedRead);
  const recordFacts = gather(config, project, stagingTips(paths.staging), listed, { loop: false });
  // PRM-D19: the timer's run (--new) acts only on a record no report covered; a list that can't be read covers nothing.
  const fresh = newRecordKeys(recordFacts.keys, parsePrepared(preparedRead));
  if (onlyNew && fresh.length === 0) {
    say(`${project}: nothing new since the last report (no checks record arrived)`);
    return { ok: true, nothingNew: true };
  }
  const loop = withLoop(paths, recordFacts, listed, parsePreparedCorrections(preparedRead));
  const { sent, error: sentError } = readSent(paths);
  const resolutionsListed = parsePreparedResolutions(preparedRead);
  const facts = { ...loop, resolutions: resolutionLines(sent, resolutionsListed), notes: [...loop.notes, ...(sentError ? [sentError] : [])] };
  // REV-R4: a run by hand says how old the copy it reads is.
  say(`${project}: hourly copy ${facts.copyAt ?? "time unknown"} (${copyAge(facts.copyAt, now)})`);
  // PRM-S5 review: what is new heads the report, never cut, so marking it covered never hides it.
  const freshBranches = new Set(fresh.map(keyBranch));
  const text = reportText({ project, now, ...facts, fresh: facts.entries.filter((entry) => freshBranches.has(entry.name)), pushes: null, notRefreshed, diskWarnings });
  if (dryRun) {
    say(`would write the report ${join(reportsDir, project, "<UTC stamp>.md")} (${text.split("\n").length} lines); nothing pushed, nothing asked`);
    return { ok: true };
  }
  const saved = saveReport(reportsDir, project, now, text, "", say);
  if (saved.error) return stop(saved.error);
  // PRM-D19: written after the report, never before: a report that can't be written leaves its records new.
  // REV-R7: the suggestions this report listed are listed no more (those listed before stay so).
  // FLW-D20: the corrections this report listed, likewise.
  const marked = writePrepared(preparedPath, facts.keys, [...facts.stillListed, ...facts.shown], facts.correctionsListed, sentError ? (resolutionsListed ?? []) : listedResolutionKeys(sent, resolutionsListed));
  if (marked) say(`the records this report covers can't be noted (${marked}): the next run of the timer writes another report`);
  // PRV-R6: what the summary line says of this report.
  return { ok: true, report: saved.report, copyAt: facts.copyAt ?? null, counts: reportCounts(facts.entries, facts.settle) };
};

/**
 * PRM-D19: the timer's run, nbs review prepare --new over several projects: each in turn, one that fails (said)
 * never stopping the others. Returns {ok, failed: [project…]}.
 */
export const prepareReviews = (config, projects, { dryRun, now, reportsDir, say, complain = say }) => {
  const failed = projects.filter((project) => {
    // PRM-S5 review: a project that throws is one failure, never the end of the run.
    let result;
    try {
      result = prepareReview(config, project, { dryRun, now, reportsDir, say, onlyNew: true });
    } catch (error) {
      result = { ok: false, error: oneLine(error.message) };
    }
    if (!result.ok) complain(`${project}: ${result.error}`);
    return !result.ok;
  });
  return { ok: failed.length === 0, failed };
};

/** PRM-D19: the keys covered, written whole (aside, then renamed); an error's message, or null. */
const writePrepared = (path, keys, suggestions, corrections, resolutions) => {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    rmSync(temporary, { force: true });
    writeFileSync(temporary, preparedText(keys, suggestions, corrections, resolutions), { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
    return null;
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // a folder at the temporary name: left; the message below says the records weren't noted
    }
    return oneLine(error.message);
  }
};

/** PRM-D17: the backup repo's URL for the project, or an error. */
const backupUrl = (declared, config, project) => {
  const origin = checkoutGit(config, project, ["remote", "get-url", "origin"]);
  const url = backupUrlFor(declared, origin.status === 0 ? origin.stdout : "");
  return url ? { url } : { error: `no backup URL for ${project}: set projects.${project}.backupUrl in the host file, or give the checkout the project's GitHub repo as origin` };
};

const pushDryRunLines = (config, project, url) => [
  `sudo -u factory <nbs-bundle-branches> ${project} (one fresh branches.bundle into the staging repo)`,
  `${shellLine(["git", `--git-dir=${workspacePaths(config, project).staging}`, "push", url ?? "<backup URL>", "refs/heads/*:refs/heads/*"])} (never forced)`,
  `for each branch whose tip matches its passing record and whose branch on GitHub's backup is that commit (gh api): GH_REPO=<owner>/${project}-nbs-backup gh pr create --draft --base main --head <branch> (unless one is open)`,
  "a report of the run",
];

/** Review: the commit GitHub's backup repo holds for a branch (gh api), or null. */
const gitHubBackupTip = (config, project, gh, owner, backupRepo, branch) => {
  const answered = userRun(gh, ["api", `repos/${owner}/${backupRepo}/git/ref/heads/${branch}`], { cwd: checkoutPath(config, project), env: { GH_REPO: `${owner}/${backupRepo}` } });
  if (answered.status !== 0) return null;
  try {
    const sha = JSON.parse(answered.stdout)?.object?.sha;
    return isOid(sha) ? sha : null;
  } catch {
    return null;
  }
};

/** PRM-R6: one ready branch's draft PR on the backup repo, verified; the line the report gives it. */
const draftFor = (config, project, { entry, tip, gh, owner, backupRepo, say }) => {
  const open = ghList(config, project, gh, ["--head", entry.name, "--state", "open", "--json", "number,url,headRepositoryOwner"], { repo: backupRepo });
  if (open.error) return `verified ready; gh: ${oneLine(open.error)}`;
  if (open.prs.length) return `verified ready; draft PR open: ${oneLine(open.prs[0].url)}`;
  // Review: a backupUrl that isn't GitHub's repo (a mirror, an alias) may not have reached it: the PR would show another commit.
  const onGitHub = gitHubBackupTip(config, project, gh, owner, backupRepo, entry.name);
  if (onGitHub !== tip) return `verified ready; GitHub's backup branch isn't the verified commit (${(onGitHub ?? "none").slice(0, 12)}): no draft PR`;
  const titled = branchTitle(config, project, entry.name, { gh, commit: tip });
  const title = titled.title ?? entry.name;
  const titleNote = titled.title ? "" : " (titled with the branch name: no Conventional commit title)";
  const body = `Checks: ${entry.record.kind || "checks"} passed on ${tip}, ${entry.record.at || "time unknown"} (log in the VM: ${entry.record.log || "?"}).\n\n${titled.content ? prBody(titled.content) : ""}`;
  const words = ["pr", "create", "--draft", "--base", "main", "--head", entry.name, "--title", title, "--body-file", "-"];
  say(`+ GH_REPO=${owner}/${backupRepo} ${shellLine(["gh", ...words])}`);
  const created = userRun(gh, words, { cwd: checkoutPath(config, project), input: fitBody(body), env: { GH_REPO: `${owner}/${backupRepo}` } });
  if (created.status !== 0) return `verified ready; draft PR failed: ${failed(created)}`;
  return `verified ready; draft PR opened: ${oneLine(created.stdout.trim())}${titleNote}`;
};

/**
 * PRM-R6: nbs review push, run by the user. Options: dryRun; bundle(), factoryUid, gh as for nbs pr; now; reportsDir;
 * say. Returns {ok, error?, report?}.
 */
export const pushReview = (config, project, { dryRun, bundle, factoryUid, gh, now, reportsDir, say: sayRaw = () => {} }) => {
  // Review: everything said may carry the VM's text (titles, names): shown safe.
  const say = (line) => sayRaw(printable(line));
  if (!usesWorkspaces(config)) return stop("nbs review needs the split layout (ADR-0015, PRM-D12)");
  const paths = workspacePaths(config, project);
  if (!existsSync(`${checkoutPath(config, project)}/.git`)) return stop(`no checkout at ${checkoutPath(config, project)}: clone the project there first`);
  const declared = config.projects.find((candidate) => candidate.name === project) ?? { name: project };
  // Review: without the owner, gh would pick the checkout's repo (the project's): never.
  if (!declared.owner) return stop(`${project} has no GitHub owner in the host file (its github key)`);
  const target = backupUrl(declared, config, project);
  if (dryRun) {
    for (const line of pushDryRunLines(config, project, target.url)) say(line);
    if (target.error) say(target.error);
    return { ok: true };
  }
  if (target.error) return stop(target.error);
  let refs;
  try {
    refs = freshStaging(paths, { bundle, factoryUid });
  } catch (error) {
    return stop(error.message);
  }
  // REV-R7: the suggestions the last prepare listed aren't listed again here (and none are marked by a push).
  const facts = gather(config, project, stagingTips(paths.staging), parsePreparedSuggestions(readPlain(join(reportsDir, project, PREPARED), PREPARED_MAX)?.text ?? ""));
  // The backup: every branch the mailbox holds (it holds no tags: the gate refuses them), as the bundle showed it; the
  // backup repo refuses rewrites.
  const pushWords = ["push", target.url, "refs/heads/*:refs/heads/*"];
  say(`+ ${shellLine(["git", `--git-dir=${paths.staging}`, ...pushWords])}`);
  const pushed = stagingGit(paths.staging, pushWords);
  const refused = pushed.status !== 0 ? String(pushed.stderr).split("\n").filter((line) => /\[rejected\]|\[remote rejected\]/.test(line)).map((line) => oneLine(line.trim())) : [];
  const backupFailed = pushed.status !== 0 ? `the backup push failed (never forced): ${failed(pushed)}` : null;
  const lines = backupFailed ? [`- backup: push failed: ${failed(pushed)}`, ...refused.slice(0, 10).map((line) => `  - ${line}`)] : [`- backup: pushed to ${oneLine(target.url)}`];
  const backupRepo = `${project}-nbs-backup`;
  const entries = facts.entries.map((entry) => {
    if (entry.state !== "ready") return entry;
    const tip = refs.get(`${HEADS}${entry.name}`);
    if (!isOid(tip) || tip !== entry.record.sha) return { ...entry, pushed: `passing record for ${entry.record.sha.slice(0, 12)}, but the tip doesn't match (${(tip ?? "gone").slice(0, 12)}): no draft PR` };
    if (backupFailed) return { ...entry, pushed: "verified ready; no draft PR: the backup push failed" };
    return { ...entry, pushed: draftFor(config, project, { entry, tip, gh, owner: declared.owner, backupRepo, say }) };
  });
  const text = reportText({ project, now, copyAt: facts.copyAt, usage: facts.usage, entries, progress: facts.progress, pushes: lines, notes: facts.notes, waiting: facts.waiting, settle: facts.settle, recordsRead: facts.recordsRead });
  const saved = saveReport(reportsDir, project, now, text, "-push", say);
  if (backupFailed) return { ok: false, error: printable(saved.error ? `${backupFailed}; ${saved.error}` : backupFailed), report: saved.report };
  return saved.error ? stop(saved.error) : { ok: true, report: saved.report };
};
