// The review document a task's branch carries (spec docs/specs/DIR-director.md, DIR-R8, DIR-D23, Contracts, "The
// review document"): the kit's report, so the project's own checks take it. Which file it is among those the branch
// adds, and what it lacks. Pure.

/** DIR-D23: the header lines of the kit's report template, each `- **<field>:** <value>`. */
export const REPORT_HEADER_FIELDS = ["Task ID", "Spec / slice", "Ticket", "PR", "Feature flag"];

/** DIR-R8, DIR-D23: the sections every review document holds, each followed by some text ("none" counts). */
export const REVIEW_SECTIONS = ["Context", "Decisions made during the work", "How to check", "Verification"];

/** DIR-D23: the kit's sections a report holds only when it has something to say. */
export const OPTIONAL_SECTIONS = ["What was tried", "Findings", "Open points"];

// DIR-D23: the kit's places, `docs/reports/<task ID>.md` or `docs/reports/<CODE>/S<n>_<task ID>.md`, and its task ID,
// `<YYYY-MM-DD-HHMM>Z_<ticket digits|none>_<summary>`: the rule the projects' CI applies (snacky-scaffolding).
const REPORT_PATH =
  /^docs\/reports\/(?:[A-Z][A-Z0-9]*\/S[1-9][0-9]*_)?((\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})Z_(?:[0-9]+|none)_[a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;

/** A real date and time, as the kit's checker parses it. */
const realMoment = (year, month, day, hour, minute) => {
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day && date.getUTCHours() === hour && date.getUTCMinutes() === minute;
};

/** DIR-D23: the task ID a kit report's path gives, or null when the path isn't a kit report's. */
export const reportTaskId = (path) => {
  const found = REPORT_PATH.exec(path);
  if (!found) return null;
  const [, taskId, ...moment] = found;
  return realMoment(...moment.map(Number)) ? taskId : null;
};

// A level-2 heading, its optional closing #s and spaces around its text allowed.
const HEADING = /^##[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*\r?$/;

/** The text under each level-2 heading of a Markdown document, by heading. Later sections of the same heading are ignored. */
const sections = (text) => {
  const found = new Map();
  let current = null;
  for (const line of text.split("\n")) {
    const heading = line.match(HEADING);
    if (heading) {
      current = found.has(heading[1]) ? null : heading[1];
      if (current !== null) found.set(current, "");
    } else if (/^#{1,2} /.test(line)) {
      current = null;
    } else if (current !== null) {
      found.set(current, `${found.get(current)}${line}\n`);
    }
  }
  return found;
};

/** DIR-D23: what the kit's header lacks: the title line first, each header line, the Task ID of the file's name. */
const headerProblems = (text, path) => {
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  const first = lines.find((line) => line.trim() !== "") ?? "";
  const title = first.startsWith("# ") ? [] : ["no title: the first line must be '# <PR title>'"];
  const valueOf = (field) => {
    const marker = `- **${field}:**`;
    const line = lines.find((candidate) => candidate.startsWith(marker));
    return line === undefined ? null : line.slice(marker.length).trim();
  };
  const missing = REPORT_HEADER_FIELDS.filter((field) => valueOf(field) === null).map((field) => `no header line: - **${field}:**`);
  const taskId = valueOf("Task ID");
  const fileTaskId = reportTaskId(path);
  const wrongId = taskId !== null && fileTaskId !== null && taskId !== fileTaskId ? [`Task ID: ${taskId}, not the file's ${fileTaskId}`] : [];
  return [...title, ...missing, ...wrongId];
};

/** DIR-D23: whether a roadmap id can be a kit task ID's summary (the roadmap's own rule is looser: `a--b`, `fix-`). */
export const reportableId = (id) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);

/**
 * DIR-R8, DIR-D23: what the document at `path` lacks, one line each: its title, a header line, its Task ID, then per
 * section `missing: <section>` or `empty: <section>`; [] when complete.
 */
export const reviewDocumentProblems = (text, path) => {
  const found = sections(text);
  return [
    ...headerProblems(text, path),
    ...REVIEW_SECTIONS.flatMap((section) => {
      if (!found.has(section)) return [`missing: ${section}`];
      return found.get(section).trim() === "" ? [`empty: ${section}`] : [];
    }),
  ];
};

/**
 * DIR-R8, DIR-D23: the task's review document among the paths a branch adds: a kit report whose task ID ends with
 * `_<id>`; the newest task ID when several (a retried task's last), wherever it sits; null when none.
 */
export const reviewDocumentOf = (addedPaths, id) =>
  addedPaths
    .map((path) => ({ path, taskId: reportTaskId(path) }))
    .filter(({ taskId }) => taskId !== null && taskId.endsWith(`_${id}`))
    .sort((a, b) => (a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0))
    .at(-1)?.path ?? null;

/** REV-R2: where a pushed branch's review document is copied in the director's folder, for the host to read. */
export const reviewCopyPath = (id) => `reviews/${id}.md`;

/**
 * REV-D5, REV-D11: the document with the loop's stack line as its third line, a paragraph of its own after the title
 * (the first line). A `Stack:` paragraph already there (the session's, maybe from an earlier attempt) is replaced, so
 * the copy holds one line, the loop's.
 */
export const withStackLine = (text, line) => {
  const end = text.indexOf("\n");
  if (end === -1) return `${text}\n\n${line}\n`;
  const rest = text.slice(end + 1).replace(/^\n?Stack: [^\n]*\n/, "");
  return `${text.slice(0, end)}\n\n${line}\n${rest}`;
};
