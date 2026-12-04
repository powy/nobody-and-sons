// The review queue, index/to-review.md (spec docs/specs/HRLY-hourly-service.md, HRLY-R4, HRLY-D2): pure.
import { printable } from "./vm-content.mjs";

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
 * column break, and no link or image whose text could hide its target.
 */
export const markdownCell = (text) =>
  printable(String(text).replace(/\n/g, " "))
    .replace(/[&<>]/g, (char) => HTML[char])
    .replace(/[\\|[\]!`]/g, (char) => `\\${char}`);

const utc = (date) => date.toISOString().replace("T", " ").slice(0, 16);

const section = (project) => {
  if (project.branches === null) return [`## ${project.name}`, "", `Could not be read: ${markdownCell(project.error ?? "unknown reason")}`];
  const waiting = project.branches.filter((branch) => branch.ahead > 0).sort((a, b) => a.lastCommit - b.lastCommit || a.name.localeCompare(b.name));
  if (!waiting.length) return [`## ${project.name}`, "", "Nothing waiting."];
  return [
    `## ${project.name}`,
    "",
    "| Branch | Ahead | Last commit (UTC) | Subject | Reports |",
    "|---|---|---|---|---|",
    ...waiting.map((branch) =>
      `| ${[markdownCell(branch.name), branch.ahead, utc(new Date(branch.lastCommit * 1000)), markdownCell(branch.subject), branch.reports.map(markdownCell).join("<br>")].join(" | ")} |`,
    ),
  ];
};

/**
 * HRLY-R4, HRLY-D2: to-review.md's text.
 * @param {Array<{name: string, branches: Array<{name: string, ahead: number, lastCommit: number, subject: string,
 *   reports: string[]}>|null, error?: string}>} projects lastCommit in seconds since the epoch
 * @param {Date} now
 */
export const reviewQueue = (projects, now) =>
  [
    "# To review",
    "",
    `Written ${utc(now)} UTC by ops/hourly.mjs from the projects' mailboxes: the branches with commits not in main, oldest first. Rewritten every hour.`,
    "",
    ...[...projects].sort((a, b) => a.name.localeCompare(b.name)).flatMap((project) => [...section(project), ""]),
  ].join("\n");
