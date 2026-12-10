// The review document a task's branch carries (spec docs/specs/DIR-director.md, DIR-R8, DIR-D18, Contracts, "The
// review document"): which file it is among those the branch adds, and what it lacks. Pure.

/** DIR-R8: the headings every review document holds, each followed by some text ("none" counts). */
export const REVIEW_HEADINGS = ["What and why", "Decisions to confirm", "How to check", "Test results", "Review time"];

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

/** DIR-R8: what the document lacks, one line per heading: `missing: <heading>` or `empty: <heading>`; [] when complete. */
export const reviewDocumentProblems = (text) => {
  const found = sections(text);
  return REVIEW_HEADINGS.flatMap((heading) => {
    if (!found.has(heading)) return [`missing: ${heading}`];
    return found.get(heading).trim() === "" ? [`empty: ${heading}`] : [];
  });
};

/**
 * DIR-R8: the task's review document among the paths a branch adds: under docs/reports/, named `…_<id>.md`; the last
 * in name order when several (the newest of a retried task); null when none.
 */
export const reviewDocumentOf = (addedPaths, id) =>
  addedPaths
    .filter((path) => path.startsWith("docs/reports/") && path.endsWith(`_${id}.md`))
    .sort()
    .at(-1) ?? null;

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
