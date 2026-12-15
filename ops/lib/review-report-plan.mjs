// The review report (spec docs/specs/PRM-pr-and-meetings.md, PRM-S4: PRM-R5, R6, R7, PRM-D17): checks records read, the
// branches' readiness, the director's open items, the report, the backup repo's URL. Pure.
import { isOid, isProjectRemote, printable } from "./pr-plan.mjs";
import { capped, untrusted } from "./review-plan.ts";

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

/** PRM-D19: the list of keys covered, as written (sorted, once each); REV-R7: with the suggestions already listed. */
export const preparedText = (keys, suggestions = []) => `${JSON.stringify({ keys: [...new Set(keys)].sort(), suggestions: [...new Set(suggestions)].sort() }, null, 2)}\n`;

const S5_NOT_BUILT = "FLW-S5: not built yet";

/** FLW-R12, FLW-D20: each correction record's key, `<task> <file>`, of the tasks as parseTaskState gives them. */
export const correctionKeys = (_tasks) => {
  throw new Error(S5_NOT_BUILT);
};

/** FLW-D20: the corrections an earlier report listed, from prepared.json; null when it has none (or isn't readable). */
export const parsePreparedCorrections = (_text) => {
  throw new Error(S5_NOT_BUILT);
};

/**
 * FLW-R12: the report's lines for the correction records no earlier report listed (`listed`: their keys, or null for
 * none), oldest first: `- <task>: <file> <result>: <summary> (tip <sha12>)`, or `- <task> (merged): <file> runs on
 * <new task>`.
 */
export const correctionLines = (_tasks, _listed) => {
  throw new Error(S5_NOT_BUILT);
};

/** FLW-R6: the report's lines for the branches that can't follow their base: `- <task> (<branch>): can't follow <base>: <reason>; <question>`. */
export const notFollowingLines = (_tasks) => {
  throw new Error(S5_NOT_BUILT);
};

/** REV-R7: the suggestions an earlier report listed, from the same file; null when it has none (or isn't readable). */
export const parsePreparedSuggestions = (text) => {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value?.suggestions) && value.suggestions.every((line) => typeof line === "string") ? value.suggestions : null;
  } catch {
    return null;
  }
};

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
  return { sha: value.sha, result: value.result, kind: text64("kind"), at: text64("at"), log: text64("log") };
};

/**
 * PRM-R5, R7, PRM-D10: each branch's state: ready (a pass for the tip last seen, or a tip not seen: claimed,
 * unverified), failed, older (a pass for another tip), noRecord (a branch seen without a record), unreadable;
 * REV-R3: noChecks (a pass with kind none: the project runs no checks, so nothing says it is ready).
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
    return { name, state: tip && tip !== record.sha ? "older" : "ready", record };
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
  ready: (entry) => `claimed ready, unverified (${untrusted(entry.record.kind || "checks")} passed on ${short(entry.record.sha)}, ${untrusted(entry.record.at || "time unknown")})`,
  failed: (entry) => `failed (${untrusted(entry.record.kind || "checks")} on ${short(entry.record.sha)}, log ${untrusted(entry.record.log || "?")})`,
  older: (entry) => `record for an older tip: the tip doesn't match its record (${short(entry.record.sha)}): run the checks again`,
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

export const reportText = ({ project, now, copyAt, entries, progress, pushes = null, usage = null, notes = [], fresh = [], waiting = [], settle = [] }) => {
  const ready = entries.filter((entry) => entry.state === "ready");
  const others = entries.filter((entry) => entry.state !== "ready");
  return [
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
    ...capped(waiting.map((entry, index) => ({ entry, index })), ({ entry, index }) => waitingLine(entry, index), "tasks/ and reviews/ in the hourly copy"),
    "",
    `## To settle (${settle.length})`,
    ...capped(settle, (entry) => `- ${entry.text} (answer in ${entry.answerIn})`, "tasks/, reviews/, suggestions.md and status.json in the hourly copy"),
    "",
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
