// The interface's review reports (spec docs/specs/PRV-prepare-review.md, PRV-S3, PRV-R7): which report a request may
// read, and the reports a real run of nbs review prepare wrote, as links on its page. Pure.
import { escapeHtml } from "./ui.mjs";

export type ReportRef = { project: string; name: string };
export type ReportEntry = ReportRef & { mtimeMs: number };

// PRM-R7: a report's name, as nbs writes it: <UTC stamp>[-push][-N].md (meeting-io's writeReport).
const REPORT_NAME = /^\d{4}-\d\d-\d\dT\d{6}Z(-push)?(-\d+)?\.md$/;
const PUSH_REPORT = /-push(-\d+)?\.md$/;

/**
 * PRV-R7: the report a path after /reports/ names: a declared project and a report's name, nothing else (no other
 * file of the folder, no other folder). Null when it is not one.
 */
export const reportRequest = (path: string, projects: ReadonlyArray<{ name: string }>): ReportRef | null => {
  const parts = path.split("/");
  if (parts.length !== 2) return null;
  const [project, name] = parts;
  if (!projects.some((declared) => declared.name === project) || !REPORT_NAME.test(name)) return null;
  return { project, name };
};

/**
 * PRV-R7, PRV-D7: the prepare reports (not push ones) written since a run started, by project then name. From the
 * start of its second: a filesystem keeping whole seconds would otherwise lose a report of a quick run.
 */
export const reportsSince = (entries: ReadonlyArray<ReportEntry>, sinceMs: number): ReportRef[] =>
  entries
    .filter(({ name, mtimeMs }) => mtimeMs >= Math.floor(sinceMs / 1000) * 1000 && REPORT_NAME.test(name) && !PUSH_REPORT.test(name))
    .map(({ project, name }) => ({ project, name }))
    .sort((a, b) => a.project.localeCompare(b.project) || a.name.localeCompare(b.name));

/** PRV-R7: the links to those reports, for the end of the run page; nothing when there are none. */
export const reportLinksHtml = (reports: ReadonlyArray<ReportRef>): string =>
  reports.length === 0
    ? ""
    : `<p>Reports written: ${reports
        .map(({ project, name }) => `<a href="/reports/${encodeURIComponent(project)}/${encodeURIComponent(name)}">${escapeHtml(`${project}: ${name}`)}</a>`)
        .join(", ")}</p>`;
