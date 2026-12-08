// The meeting by hand (spec docs/specs/PRM-pr-and-meetings.md, PRM-S4: PRM-R5, R6, R7, PRM-D17), run as the user.
// prepare: the report, from the hourly copy and the staging repo; never the mailbox, the wrapper or gh; never a push.
// push: one fresh bundle, the backup push from the staging repo, draft PRs on the backup repo for the branches whose
// tip matches their passing record; never the project repo, never forced.
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { checkoutPath, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { backupUrlFor, parseChecksRecord, progressItems, readiness, RECORD_MAX, reportText } from "./meeting-plan.mjs";
import { branchTitle, checkoutGit, freshStaging, ghList, stagingGit, userRun } from "./pr-io.mjs";
import { branchRefusal, fitBody, isOid, prBody, printable } from "./pr-plan.mjs";
import { shellLine } from "./nbs-steps.mjs";

const HEADS = "refs/heads/";
const PROGRESS_MAX = 1024 * 1024;
const failed = (result) => (result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().split("\n").slice(-3).join(" / "));
const stop = (error) => ({ ok: false, error: printable(error) });

/** A regular file of at most max bytes, read without following a link; null otherwise. */
const readPlain = (path, max) => {
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(descriptor);
    if (!stat.isFile()) return null;
    if (stat.size > max) return "x".repeat(max + 1);
    return readFileSync(descriptor, "utf8");
  } catch {
    return null;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
};

/** PRM-R5: the checks records of the hourly copy, by branch ({error} when unreadable); names the gate refuses, noted. */
const readRecords = (checksDir) => {
  const records = new Map();
  const notes = [];
  const walk = (dir) => {
    let names;
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names.sort()) {
      const path = join(dir, name);
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (!stat || stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) walk(path);
      else if (stat.isFile() && name.endsWith(".json")) {
        const branch = relative(checksDir, path).slice(0, -".json".length).split(sep).join("/");
        if (branchRefusal(branch)) {
          notes.push(`a record whose name isn't a branch was not read: ${relative(checksDir, path)}`);
          continue;
        }
        const text = readPlain(path, RECORD_MAX);
        records.set(branch, text === null ? { error: "record unreadable" } : parseChecksRecord(text));
      }
    }
  };
  walk(checksDir);
  return { records, notes };
};

/** The staging repo's branches not in its main, with their tips (as the last bundle showed the mailbox). */
const stagingTips = (staging) => {
  if (!existsSync(staging)) return new Map();
  const hasMain = stagingGit(staging, ["rev-parse", "--verify", "--quiet", `${HEADS}main`]).status === 0;
  const listed = stagingGit(staging, ["for-each-ref", "--format=%(refname) %(objectname)", ...(hasMain ? ["--no-merged", `${HEADS}main`] : []), HEADS]);
  return new Map(
    listed.stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" "))
      .filter(([ref]) => ref !== `${HEADS}main`)
      .map(([ref, sha]) => [ref.slice(HEADS.length), sha]),
  );
};

const USAGE_MAX = 1024 * 1024;

/**
 * PRM-D17: the hourly copy's time and the VM's usage, from usage.json, which each pass that records usage writes whole
 * (HRLY-R7): its time is that pass's (the copied files keep the VM's times); none: both unknown.
 */
const copyFacts = (logs) => {
  const path = join(logs, "usage.json");
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat || !stat.isFile()) return { copyAt: null, usage: null };
  const text = readPlain(path, USAGE_MAX);
  let usage = null;
  try {
    usage = text && text.length <= USAGE_MAX ? JSON.parse(text) : null;
  } catch {
    usage = null;
  }
  return { copyAt: new Date(stat.mtimeMs).toISOString(), usage };
};

/** PRM-R7: the report written: <reportsDir>/<project>/<UTC stamp>.md, never over another. */
const writeReport = (reportsDir, project, now, text, suffix = "") => {
  const dir = join(reportsDir, project);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = `${now.replace(/[:]/g, "").replace(/\.\d+Z$/, "Z")}${suffix}`;
  const free = [stamp, ...Array.from({ length: 50 }, (_, i) => `${stamp}-${i + 2}`)].find((name) => !existsSync(join(dir, `${name}.md`)));
  const path = join(dir, `${free}.md`);
  writeFileSync(path, text, { flag: "wx", mode: 0o600 });
  return path;
};

const gather = (config, project, tips) => {
  const paths = workspacePaths(config, project);
  const { records, notes } = readRecords(join(paths.state, "checks"));
  const progressText = readPlain(join(paths.state, "progress.md"), PROGRESS_MAX);
  const progress = progressItems(progressText && progressText.length <= PROGRESS_MAX ? progressText : "");
  return { entries: readiness({ records, tips }), notes, progress, ...copyFacts(paths.logs) };
};

/**
 * PRM-R6, R7: nbs meeting prepare. Options: dryRun; now (UTC ISO); reportsDir; say (one line). Returns {ok, report?}.
 */
export const prepareMeeting = (config, project, { dryRun, now, reportsDir, say }) => {
  if (!usesWorkspaces(config)) return stop("nbs meeting needs workspaces.root (ADR-0015, PRM-D12)");
  const paths = workspacePaths(config, project);
  const facts = gather(config, project, stagingTips(paths.staging));
  const text = reportText({ project, now, ...facts, pushes: null }) + facts.notes.map((note) => `- ${note}\n`).join("");
  if (dryRun) {
    say(`would write the report ${join(reportsDir, project, "<UTC stamp>.md")} (${text.split("\n").length} lines); nothing pushed, nothing asked`);
    return { ok: true };
  }
  const report = writeReport(reportsDir, project, now, printable(text).replace(/\\x0a/g, "\n"));
  say(`report: ${report}`);
  return { ok: true, report };
};

/** PRM-D17: the backup repo's URL for the project, or an error. */
const backupUrl = (config, project) => {
  const declared = config.projects.find((candidate) => candidate.name === project) ?? { name: project };
  const origin = checkoutGit(config, project, ["remote", "get-url", "origin"]);
  const url = backupUrlFor(declared, origin.status === 0 ? origin.stdout : "");
  return url ? { url } : { error: `no backup URL for ${project}: set projects.${project}.backupUrl in the host file, or give the checkout an origin on github.com` };
};

const pushDryRunLines = (config, project, url) => [
  `sudo -u factory <nbs-bundle-branches> ${project} (one fresh branches.bundle into the staging repo)`,
  `${shellLine(["git", `--git-dir=${workspacePaths(config, project).staging}`, "push", url ?? "<backup URL>", "refs/heads/*:refs/heads/*"])} (never forced)`,
  `for each branch whose tip matches its passing record: GH_REPO=<owner>/${project}-nbs-backup gh pr create --draft --base main --head <branch> (unless one is open)`,
  "a report of the run",
];

/**
 * PRM-R6: nbs meeting push, run by the user. Options: dryRun; bundle(), factoryUid, gh as for nbs pr; now; reportsDir;
 * say. Returns {ok, error?, report?}.
 */
export const pushMeeting = (config, project, { dryRun, bundle, factoryUid, gh, now, reportsDir, say = () => {} }) => {
  if (!usesWorkspaces(config)) return stop("nbs meeting needs workspaces.root (ADR-0015, PRM-D12)");
  const paths = workspacePaths(config, project);
  if (!existsSync(`${checkoutPath(config, project)}/.git`)) return stop(`no checkout at ${checkoutPath(config, project)}: clone the project there first`);
  const target = backupUrl(config, project);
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
  const tips = stagingTips(paths.staging);
  const facts = gather(config, project, tips);
  const lines = [];
  // The backup: everything the mailbox holds, as the bundle showed it; the backup repo refuses rewrites.
  const pushWords = ["push", target.url, "refs/heads/*:refs/heads/*"];
  say(`+ ${shellLine(["git", `--git-dir=${paths.staging}`, ...pushWords])}`);
  const pushed = stagingGit(paths.staging, pushWords);
  const backupFailed = pushed.status !== 0 ? `the backup push failed (never forced): ${failed(pushed)}` : null;
  lines.push(backupFailed ? `- backup: push failed: ${failed(pushed)}` : `- backup: pushed to ${target.url}`);
  const backupRepo = `${project}-nbs-backup`;
  const entries = facts.entries.map((entry) => {
    if (entry.state !== "ready") return entry;
    const tip = refs.get(`${HEADS}${entry.name}`);
    if (!isOid(tip) || tip !== entry.record.sha) return { ...entry, pushed: `passing record for ${entry.record.sha.slice(0, 12)}, but the tip doesn't match (${(tip ?? "gone").slice(0, 12)}): no draft PR` };
    if (backupFailed) return { ...entry, pushed: "verified ready; no draft PR: the backup push failed" };
    const open = ghList(config, project, gh, ["--head", entry.name, "--state", "open", "--json", "number,url,headRepositoryOwner"], { repo: backupRepo });
    if (open.error) return { ...entry, pushed: `verified ready; gh: ${open.error}` };
    if (open.prs.length) return { ...entry, pushed: `verified ready; draft PR open: ${open.prs[0].url}` };
    const titled = branchTitle(config, project, entry.name, { gh, commit: tip });
    const title = titled.title ?? entry.name;
    const body = `Checks: ${entry.record.kind || "checks"} passed on ${tip}, ${entry.record.at || "time unknown"} (log in the VM: ${entry.record.log || "?"}).\n\n${titled.content ? prBody(titled.content) : ""}`;
    const words = ["pr", "create", "--draft", "--base", "main", "--head", entry.name, "--title", title, "--body-file", "-"];
    say(`+ GH_REPO=<owner>/${backupRepo} ${shellLine(["gh", ...words])}`);
    const declared = config.projects.find((candidate) => candidate.name === project) ?? {};
    const created = userRun(gh, words, { cwd: checkoutPath(config, project), input: fitBody(body), env: declared.owner ? { GH_REPO: `${declared.owner}/${backupRepo}` } : {} });
    if (created.status !== 0) return { ...entry, pushed: `verified ready; draft PR failed: ${failed(created)}` };
    return { ...entry, pushed: `verified ready; draft PR opened: ${created.stdout.trim()}` };
  });
  const text = reportText({ project, now, copyAt: facts.copyAt, usage: facts.usage, entries, progress: facts.progress, pushes: lines }) + facts.notes.map((note) => `- ${note}\n`).join("");
  const report = writeReport(reportsDir, project, now, printable(text).replace(/\\x0a/g, "\n"), "-push");
  say(`report: ${report}`);
  return backupFailed ? { ok: false, error: printable(backupFailed), report } : { ok: true, report };
};
