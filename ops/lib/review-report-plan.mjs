// The review report (spec docs/specs/PRM-pr-and-meetings.md, PRM-S4: PRM-R5, R6, R7, PRM-D17): checks records read, the
// branches' readiness, the director's open items, the report, the backup repo's URL. Pure.
import { isOid, isProjectRemote, printable } from "./pr-plan.mjs";
import { staleCopyLine } from "./prepare-review.ts";
import { capped, LIST_MAX, untrusted } from "./review-plan.ts";

export const RECORD_MAX = 64 * 1024;

/** Review: text from the VM (or from git or gh) as one line of the report: escapes shown, line breaks and tabs spelled out. */
export const oneLine = (text) => printable(String(text)).replace(/[\r\n\t]/g, (character) => JSON.stringify(character).slice(1, -1));
const SHOWN = 12;

/** PRM-R5: a checks record from its text: {sha, result, kind, at, log}, or {error}. */
/** PRM-D19: the projects a review run covers: the one named, or every declared one. */
export const reviewProjects = (config, target) => config.projects.map((project) => project.name).filter((name) => !target || name === target);

/**
 * PRM-D19: each record's key: its branch and what it says (tip, result, time), or its error when unreadable, so a
 * record changed in place is a new key.
 * @param {Map<string, object>} records by branch, as readRecords gives them
 */
export const recordKeys = (records) =>
  [...records.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([branch, record]) => (record.error ? `${branch} unreadable ${record.error}` : `${branch} ${record.sha} ${record.result} ${record.at}`));

/** PRM-D19: the branch a key is for (its first word: a branch name has no space). */
export const keyBranch = (key) => key.split(" ")[0];

/** PRM-D19: the keys no report covered yet; prepared null (no list, or unreadable) covers nothing. */
export const newRecordKeys = (keys, prepared) => (prepared ? keys.filter((key) => !prepared.includes(key)) : keys);

/** PRM-D19: the list of keys covered, read: an array of strings, or null when it isn't one. */
export const parsePrepared = (text) => {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value?.keys) && value.keys.every((key) => typeof key === "string") ? [...value.keys].sort() : null;
  } catch {
    return null;
  }
};

const once = (list) => [...new Set(list)].sort();

/**
 * PRM-D19: the list of keys covered, as written (sorted, once each); REV-R7: with the suggestions already listed;
 * FLW-D20: with the corrections already listed, only when there are some (the file is otherwise as before); FLW-D24:
 * the resolutions sent, likewise.
 */
export const preparedText = (keys, suggestions = [], corrections = [], resolutions = []) =>
  `${JSON.stringify({ keys: once(keys), suggestions: once(suggestions), ...(corrections.length ? { corrections: once(corrections) } : {}), ...(resolutions.length ? { resolutions: once(resolutions) } : {}) }, null, 2)}\n`;

// FLW-R12: a record the report shows: ended (it has a result), or sent to a merged task's new task.
const reported = (record) => typeof record.result === "string" || typeof record.task === "string";

// Every record shown, with its task, oldest first (the file's name starts with its stamp, FLW-D19); FLW-R12 (S6): each
// branch it was propagated to right after it, keyed `<task> <file> <propagated task>`.
const reportedRecords = (tasks) =>
  tasks
    .flatMap((task) =>
      (task.corrections ?? []).flatMap((record) => [
        ...(reported(record) ? [{ task, record, key: `${task.id} ${record.file}` }] : []),
        ...(record.propagated ?? []).map((propagation) => ({ task, record, propagation, key: `${task.id} ${record.file} ${propagation.task}` })),
      ]),
    )
    .sort((a, b) => (a.record.file < b.record.file ? -1 : a.record.file > b.record.file ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

/** FLW-R12, FLW-D20: each correction record's key, `<task> <file>`, of the tasks as parseTaskState gives them. */
export const correctionKeys = (tasks) => reportedRecords(tasks).map(({ key }) => key);

/** One list of strings of prepared.json; null when it has none (or isn't readable). */
const preparedList = (text, field) => {
  try {
    const list = JSON.parse(text)?.[field];
    return Array.isArray(list) && list.every((entry) => typeof entry === "string") ? list : null;
  } catch {
    return null;
  }
};

/** FLW-D20: the corrections an earlier report listed, from prepared.json; null when it has none (or isn't readable). */
export const parsePreparedCorrections = (text) => preparedList(text, "corrections");

/** FLW-D24: the resolutions sent an earlier report listed, likewise. */
export const parsePreparedResolutions = (text) => preparedList(text, "resolutions");

const VM_TEXT_MAX = 300;

/**
 * FLW-R12, R6: a session's text (a summary, a reason, a question) as one line of the report: each of its lines made
 * harmless (untrusted), joined by a plain `\n`, so a line break reads as one (untrusted alone shows it `\\n`; a
 * backslash before a letter does nothing in Markdown). Cut at VM_TEXT_MAX characters, the cut said.
 */
const vmText = (text) => {
  const characters = [...String(text)];
  const kept = characters.slice(0, VM_TEXT_MAX).join("");
  const shown = kept.split(/\r\n|\r|\n/).map((line) => untrusted(line)).join("\\n");
  return characters.length > VM_TEXT_MAX ? `${shown} … (cut)` : shown;
};

// FLW-R12 (S6): `- <propagated task>: impact of <task>'s <file>: <result>: <summary>` with ` (tip <sha12>)` or `; <question>`.
const propagationLine = ({ task, record, propagation: { task: on, result, summary, question, tip } }) => {
  const said = typeof summary === "string" && summary.trim() !== "" ? `: ${vmText(summary)}` : "";
  const end = isOid(tip) ? ` (tip ${short(tip)})` : question ? `; ${vmText(question)}` : "";
  return `- ${on}: impact of ${task.id}'s ${untrusted(record.file)}: ${untrusted(result ?? "ended")}${said}${end}`;
};

const correctionLine = ({ task, record, propagation }) => {
  if (propagation) return propagationLine({ task, record, propagation });
  // The id is a roadmap id (parseTaskState); every other text is the VM's.
  if (typeof record.task === "string") return `- ${task.id} (merged): ${untrusted(record.file)} runs on ${untrusted(record.task)}`;
  const summary = typeof record.summary === "string" && record.summary.trim() !== "" ? `: ${vmText(record.summary)}` : "";
  const tip = isOid(record.tip) ? ` (tip ${short(record.tip)})` : "";
  return `- ${task.id}: ${untrusted(record.file)} ${untrusted(record.result)}${summary}${tip}`;
};

/**
 * FLW-R12: the report's lines for the correction records no earlier report listed (`listed`: their keys, or null for
 * none), oldest first: `- <task>: <file> <result>: <summary> (tip <sha12>)`, or `- <task> (merged): <file> runs on
 * <new task>`.
 */
const unlisted = (tasks, listed) => {
  const seen = new Set(listed ?? []);
  return reportedRecords(tasks).filter(({ key }) => !seen.has(key));
};

export const correctionLines = (tasks, listed) => unlisted(tasks, listed).map(correctionLine);

/**
 * FLW-D20, review FLW-F2: the keys prepared.json keeps: those listed before whose record is still there (or whose task
 * file, or whose delivered record (`unreadRecords`: task ids, ROL-R4), wasn't read this time: its corrections are never
 * listed twice), and those this report shows (the first LIST_MAX
 * of its section, as capped cuts it): one cut off is listed by the next report. Bounded by what the task files hold.
 */
export const listedCorrectionKeys = (tasks, listed, unreadRecords = new Set()) => {
  const current = new Set(correctionKeys(tasks));
  const read = new Set(tasks.map((task) => task.id).filter((id) => !unreadRecords.has(id)));
  const kept = (listed ?? []).filter((key) => current.has(key) || !read.has(key.split(" ")[0]));
  const shown = unlisted(tasks, listed).slice(0, LIST_MAX).map(({ key }) => key);
  return [...kept, ...shown];
};

/** FLW-R6: the report's lines for the branches that can't follow their base: `- <task> (<branch>): can't follow <base>: <reason>; <question>`. */
export const notFollowingLines = (tasks) =>
  tasks
    .filter((task) => task.notFollowing)
    .map(({ id, branch, notFollowing: { base, reason, question } }) => {
      const why = reason ? `: ${vmText(reason)}` : "";
      const asked = question ? `; ${vmText(question)}` : "";
      return `- ${id} (${untrusted(branch)}): can't follow ${untrusted(base ?? "its base")}${why}${asked}`;
    });

/** REV-R7: the suggestions an earlier report listed, from the same file; null when it has none (or isn't readable). */
export const parsePreparedSuggestions = (text) => preparedList(text, "suggestions");

export const parseChecksRecord = (text) => {
  if (text.length > RECORD_MAX) return { error: "record unreadable: too big" };
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { error: "record unreadable: not JSON" };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { error: "record unreadable: not an object" };
  if (!isOid(value.sha)) return { error: "record unreadable: sha is not a full commit id" };
  if (value.result !== "pass" && value.result !== "fail") return { error: "record unreadable: result is not pass or fail" };
  const text64 = (field) => (typeof value[field] === "string" ? oneLine(value[field].slice(0, 200)) : "");
  // CHK-R6: a record without a level (written before it existed), or with one not known here, is a light one.
  const level = value.level === "full" || value.level === "documents" ? value.level : "light";
  return { sha: value.sha, result: value.result, kind: text64("kind"), level, at: text64("at"), log: text64("log") };
};

/**
 * PRM-R5, R7, PRM-D10: each branch's state: ready (a pass for the tip last seen, or a tip not seen: claimed,
 * unverified), failed, older (a pass for another tip), noRecord (a branch seen without a record), unreadable;
 * REV-R3: noChecks (a pass with kind none: the project runs no checks, so nothing says it is ready);
 * CHK-R6: light (a pass for the tip, but of the light check of a refresh: ready needs a full pass).
 * @param {{records: Map<string, object>, tips: Map<string, string>}} facts records by branch ({error} when unreadable)
 */
export const readiness = ({ records, tips }) => {
  const names = [...new Set([...records.keys(), ...tips.keys()])].sort();
  return names.map((name) => {
    const record = records.get(name);
    if (!record) return { name, state: "noRecord" };
    if (record.error) return { name, state: "unreadable", why: record.error };
    if (record.result === "fail") return { name, state: "failed", record };
    if (record.kind === "none") return { name, state: "noChecks", record };
    const tip = tips.get(name);
    if (tip && tip !== record.sha) return { name, state: "older", record };
    // CHK-R6: a full pass for the tip makes a branch ready, or the light pass of documents only (CHK-D13); another light pass (a refresh) waits for the loop's full check.
    return { name, state: record.level === "full" || record.level === "documents" ? "ready" : "light", record };
  });
};

const section = (text, title) => {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^#{2,3}\s/.test(line) && line.replace(/^#+\s*/, "").trim().toLowerCase().startsWith(title));
  if (start < 0) return [];
  const end = lines.findIndex((line, index) => index > start && /^#{1,3}\s/.test(line));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .filter((line) => /^\s*[-*]\s+/.test(line) && !/^\s{2,}/.test(line))
    .map((line) => oneLine(line.replace(/^\s*[-*]\s+/, "").trim()));
};

/** PRM-R7: the director's "To confirm" and "Blocked" items from its progress.md. */
export const progressItems = (text) => ({ toConfirm: section(text, "to confirm"), blocked: section(text, "blocked") });

const cut = (items, render) => [...items.slice(0, SHOWN).map(render), ...(items.length > SHOWN ? [`- … and ${items.length - SHOWN} more`] : [])];
const short = (sha) => (sha ? sha.slice(0, 12) : "?");
const WHY = {
  // REV-R8 (review): a record's fields are the VM's: escaped.
  ready: (entry) => `claimed ready, unverified (${entry.record.level === "documents" ? "documents only, no full check needed; " : ""}${untrusted(entry.record.kind || "checks")} passed on ${short(entry.record.sha)}, ${untrusted(entry.record.at || "time unknown")})`,
  failed: (entry) => `failed (${untrusted(entry.record.kind || "checks")} on ${short(entry.record.sha)}, log ${untrusted(entry.record.log || "?")})`,
  older: (entry) => `record for an older tip: the tip doesn't match its record (${short(entry.record.sha)}): run the checks again`,
  light: (entry) => `light check only (${untrusted(entry.record.kind || "checks")} passed on ${short(entry.record.sha)} after a refresh): not ready until the full check passes`,
  noRecord: () => "no checks record",
  noChecks: (entry) => `no checks run (the project sets no check command; pushed at ${short(entry.record.sha)}): not ready`,
  unreadable: (entry) => entry.why,
};

/** PRM-R7: the quota line from the VM's usage report (HRLY-R7): its last day. */
const quotaLine = (usage) => {
  const last = Array.isArray(usage?.daily) ? usage.daily.at(-1) : null;
  if (!last || typeof last !== "object") return "quota: not known";
  const tokens = Number.isFinite(last.totalTokens) ? `${last.totalTokens} tokens` : "tokens not given";
  const cost = Number.isFinite(last.totalCost) ? `, ${last.totalCost.toFixed(2)}` : "";
  return `quota: ${oneLine(String(last.date ?? "last day").slice(0, 20))}: ${tokens}${cost}`;
};

/**
 * PRM-R7: the report of one run (prepare, or push with its outcomes): one screen per project. Every value from the VM
 * arrives as one line (oneLine): no line of the report is the VM's.
 */
/** REV-R4: one branch waiting for review: its place, document, review time, base and checks. Its texts are the VM's. */
const waitingLine = (entry, index) => {
  const checks = entry.checks ? WHY[entry.checks.state](entry.checks) : WHY.noRecord();
  // DIR-D23 (review): a document that can't be read is said beside the review time, which the task's state may hold.
  const problem = entry.documentProblem ? ` (${untrusted(entry.documentProblem)})` : "";
  const time = entry.reviewTime === null ? "review time not given" : untrusted(entry.reviewTime, entry.reviewTimeWhere ?? entry.document);
  return `- ${index + 1}. ${untrusted(entry.branch)}: review ${untrusted(entry.document)}${problem} (${time}); base ${untrusted(entry.base ?? "unknown")}; checks: ${checks}`;
};

export const reportText = ({ project, now, copyAt, entries, progress, pushes = null, usage = null, notes = [], fresh = [], waiting = [], settle = [], corrections = [], resolutions = /** @type {string[]} */ ([]), notFollowing = [], notRefreshed = null, diskWarnings = [], recordsRead = false }) => {
  const stale = staleCopyLine({ copyAt, now, notRefreshed });
  const ready = entries.filter((entry) => entry.state === "ready");
  const others = entries.filter((entry) => entry.state !== "ready");
  return [
    ...(stale ? [stale, ""] : []),
    // HRLY-D12: in the terminal's words, before the heading: seen without scrolling.
    ...diskWarnings.flatMap((warning) => [`Warning: ${oneLine(warning)}`, ""]),
    `# Review: ${project}, ${now}`,
    "",
    `Hourly copy: ${copyAt ?? "copy time unknown"}; ${quotaLine(usage)}.`,
    "",
    // PRM-S5 review: the records no earlier report covered, all of them (the lists below are cut).
    ...(fresh.length ? [`## New since the last report (${fresh.length})`, ...fresh.map((entry) => `- ${entry.name}: ${entry.pushed ?? WHY[entry.state](entry)}`), ""] : []),
    `## Ready (${ready.length})`,
    ...cut(ready, (entry) => `- ${entry.name}: ${entry.pushed ?? WHY.ready(entry)}`),
    "",
    `## Not ready (${others.length})`,
    ...cut(others, (entry) => `- ${entry.name}: ${entry.pushed ?? WHY[entry.state](entry)}`),
    "",
    // REV-R4, R7: the loop director's branches, in the order to review them, and what waits for the user.
    `## Waiting for review (${waiting.length})`,
    ...capped(waiting.map((entry, index) => ({ entry, index })), ({ entry, index }) => waitingLine(entry, index), `${recordsRead ? "tasks/, delivered/" : "tasks/"} and reviews/ in the hourly copy`),
    "",
    `## To settle (${settle.length})`,
    ...capped(settle, (entry) => `- ${entry.text} (answer in ${entry.answerIn})`, `tasks/, ${recordsRead ? "delivered/, " : ""}reviews/, suggestions.md and status.json in the hourly copy`),
    "",
    // FLW-R12, D20: the corrections no report listed, cut as the other lists (those cut off: the next report, as
    // listedCorrectionKeys remembers only those shown); FLW-R6: the branches that can't follow their base, at every
    // report until they do. Lines made by correctionLines and notFollowingLines.
    ...(corrections.length ? [`## Corrections since the last report (${corrections.length})`, ...capped(corrections, (line) => line, "the next report"), ""] : []),
    // FLW-D24: the resolutions the timer sent to GitHub without the user, to read after the fact (resolutionLines).
    ...(resolutions.length ? [`## Resolutions sent since the last report (${resolutions.length})`, ...capped(resolutions, (line) => line, "the next report"), ""] : []),
    ...(notFollowing.length ? [`## Not following their base (${notFollowing.length})`, ...capped(notFollowing, (line) => line, `tasks/${recordsRead ? " and delivered/" : ""} in the hourly copy`), ""] : []),
    "## Pushes",
    ...(pushes ?? [
      `- prepared: the backup (every branch, never forced) and a draft PR on ${project}-nbs-backup for each ready branch whose tip still matches its record`,
      `- run them: nbs review push ${project}`,
    ]),
    "- branches merged on GitHub: run nbs pr <project> --sync (it lists them)".replace("<project>", project),
    "",
    `## The director: blocked (${progress.blocked.length})`,
    ...cut(progress.blocked, (item) => `- ${untrusted(item, "progress.md")}`),
    "",
    `## The director: to confirm (${progress.toConfirm.length})`,
    ...cut(progress.toConfirm, (item) => `- ${untrusted(item, "progress.md")}`),
    "",
    ...(notes.length ? ["## Notes", ...cut(notes, (note) => `- ${untrusted(note)}`), ""] : []),
  ].join("\n");
};

// GitHub URLs, not layout paths (WS-R2's scan looks for hand-built ".git" paths).
const GIT_SUFFIX = ".git";
const GITHUB_FORMS = [
  [/^git@github\.com:([^/]+)\/[^/]+?(\.git)?$/, (owner, name) => `git@github.com:${owner}/${name}${GIT_SUFFIX}`],
  [/^ssh:\/\/git@github\.com\/([^/]+)\/[^/]+?(\.git)?$/, (owner, name) => `ssh://git@github.com/${owner}/${name}${GIT_SUFFIX}`],
  [/^https:\/\/github\.com\/([^/]+)\/[^/]+?(\.git)?\/?$/, (owner, name) => `https://github.com/${owner}/${name}${GIT_SUFFIX}`],
];

/**
 * PRM-D17: the backup repo's URL: the host file's backupUrl, else origin's form with <owner>/<project>-nbs-backup, only
 * when origin is the project's own repo (never another owner's backup); or null.
 */
export const backupUrlFor = (project, originUrl) => {
  if (project.backupUrl) return project.backupUrl;
  const url = String(originUrl ?? "").trim();
  if (!project.owner || !project.repo || !isProjectRemote(url, project.owner, project.repo)) return null;
  for (const [form, make] of GITHUB_FORMS) if (form.test(url)) return make(project.owner, `${project.name}-nbs-backup`);
  return null;
};
