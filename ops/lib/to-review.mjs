// The review queue, index/to-review.md (spec docs/specs/HRLY-hourly-service.md, HRLY-R4, HRLY-D2): pure.
import { printable } from "./vm-content.mjs";

/** HRLY-R4: a subject longer than this is cut; past this many reports, the rest are counted. */
export const MAX_SUBJECT = 200;
export const MAX_REPORTS = 20;
/** The largest time a Date holds, in seconds. */
const MAX_SECONDS = 8.64e12;

/** HRLY-D1: branch names from `git for-each-ref --format=%(refname) refs/heads/`, main left out. */
export const parseBranchRefs = (stdout) =>
  stdout
    .split("\n")
    .filter((line) => line.startsWith("refs/heads/"))
    .map((ref) => ref.slice("refs/heads/".length))
    .filter((name) => name !== "main");

const HTML = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };

/**
 * HRLY-R4, VM-D16: text from a branch (VM-made) as one Markdown table cell: printable, on one line, with no HTML, no
 * column break, no link or image whose text could hide its target, and no invisible character that reorders or hides
 * text (bidi controls, zero-width characters, line separators).
 */
export const markdownCell = (text) =>
  printable(String(text).replace(/\n/g, " "))
    .replace(/[\p{Cf}\u2028\u2029]/gu, "?")
    .replace(/[&<>]/g, (char) => HTML[char])
    .replace(/[\\|[\]!`]/g, (char) => `\\${char}`);

/** HRLY-D2: the order of names, by code point: the same under any locale. */
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** A commit date the VM set: seconds since the epoch within Date's range, or null. */
const validSeconds = (seconds) => (Number.isSafeInteger(seconds) && Math.abs(seconds) <= MAX_SECONDS ? seconds : null);

const utc = (seconds) => (seconds === null ? "?" : new Date(seconds * 1000).toISOString().replace("T", " ").slice(0, 16));

const subjectCell = (subject) => markdownCell(subject.length > MAX_SUBJECT ? `${subject.slice(0, MAX_SUBJECT)}…` : subject);

const reportsCell = (reports) =>
  [...reports.slice(0, MAX_REPORTS).map(markdownCell), ...(reports.length > MAX_REPORTS ? [`+${reports.length - MAX_REPORTS} more`] : [])].join("<br>");

const row = (branch) =>
  branch.error !== undefined
    ? `| ${markdownCell(branch.name)} | ? | ? | Could not be read: ${markdownCell(branch.error)} |  |`
    : `| ${[markdownCell(branch.name), branch.ahead, utc(validSeconds(branch.lastCommit)), subjectCell(branch.subject), reportsCell(branch.reports)].join(" | ")} |`;

// Oldest first; dates the VM made unreadable last; ties in name order.
const byDate = (a, b) => {
  const [x, y] = [validSeconds(a.lastCommit), validSeconds(b.lastCommit)];
  if (x !== y) return x === null ? 1 : y === null ? -1 : x - y;
  return byName(a, b);
};

const section = (project) => {
  const title = [`## ${project.name}`, ""];
  if (project.branches === null) return [...title, `Could not be read: ${markdownCell(project.error ?? "unknown reason")}`];
  const unread = project.branches.filter((branch) => branch.error !== undefined).sort(byName);
  const waiting = project.branches.filter((branch) => branch.error === undefined && branch.ahead > 0).sort(byDate);
  const more = project.notRead ? ["", `${project.notRead} more branches not read.`] : [];
  if (!waiting.length && !unread.length) return [...title, "Nothing waiting.", ...more];
  return [...title, "| Branch | Ahead | Committer date (UTC, set in the VM) | Subject | Reports |", "|---|---|---|---|---|", ...[...waiting, ...unread].map(row), ...more];
};

/**
 * HRLY-R4, HRLY-D2: to-review.md's text.
 * @param {Array<{name: string, branches: Array<{name: string, ahead: number, lastCommit: number, subject: string,
 *   reports: string[]} | {name: string, error: string}>|null, error?: string, notRead?: number}> projects lastCommit
 *   in seconds since the epoch, as the VM set it
 * @param {Date} now
 */
export const reviewQueue = (projects, now) =>
  [
    "# To review",
    "",
    `Written ${utc(Math.floor(now.getTime() / 1000))} UTC by ops/hourly.mjs from the projects' mailboxes: the branches with commits not in main, oldest first (by the committer date the VM set). Rewritten every hour.`,
    "",
    ...[...projects].sort(byName).flatMap((project) => [...section(project), ""]),
  ].join("\n");
