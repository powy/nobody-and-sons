// REV-S3: which branches can be a base for stacking (spec docs/specs/REV-continuous-review.md, REV-R6, REV-Q3, REV-D14).
// Pure.

/** REV-R6: a spec's `Status:` header value (docs/specs/_template.md), or undefined. */
export const specStatus = (text) => text.match(/^Status:[ \t]*(.*?)[ \t]*$/m)?.[1];

const isSpec = (path) => path.startsWith("docs/specs/") && path.endsWith(".md") && !path.endsWith("/_template.md");

/**
 * REV-R6: the specs waiting for approval on a branch, from what it changes against main ({ status, path }, git's
 * A/M/…) and each spec's Status on main (statusOnMain(path), undefined when absent): those it adds, or changes while
 * still at draft on main. A spec renamed into docs/specs/ counts as added; one it deletes doesn't. A slice's edit of an
 * approved spec (its Slices table) doesn't count, nor does a spec the user approved before its merge
 * (isApproved(path)).
 */
const waitingSpecs = (changes, statusOnMain, isApproved) =>
  changes
    .filter(({ status, path }) => {
      if (!isSpec(path) || status.startsWith("D")) return false;
      return status.startsWith("A") || status.startsWith("R") || /^draft\b/i.test(statusOnMain(path) ?? "");
    })
    .map(({ path }) => path)
    .filter((path) => !isApproved(path));

/** REV-R6: whether a branch is a spec waiting for approval (waitingSpecs). */
export const specWaits = (changes, statusOnMain, isApproved = () => false) => waitingSpecs(changes, statusOnMain, isApproved).length > 0;

/** REV-R6: the specs that wait although an earlier version of them was approved: changed since. */
export const olderApprovals = (changes, statusOnMain, isApproved, approvals) =>
  waitingSpecs(changes, statusOnMain, isApproved).filter((path) => approvals.some((approval) => approval.path === path));

/**
 * REV-R6: the director's folder's `approved-specs`, one `<blob id> <path of the spec>` a line: the approvals, and the
 * malformed lines ({ number, text }), which approve nothing.
 */
export const parseApprovedSpecs = (text) => {
  const lines = (text ?? "")
    .split("\n")
    .map((line, index) => ({ number: index + 1, text: line.trim() }))
    .filter((line) => line.text !== "")
    .map((line) => {
      const [, blob, path] = line.text.match(/^([0-9a-f]{40}|[0-9a-f]{64})\s+(\S.*)$/) ?? [];
      return { ...line, approval: path !== undefined && isSpec(path) ? { blob, path } : undefined };
    });
  return {
    approvals: lines.flatMap(({ approval }) => approval ?? []),
    malformed: lines.filter(({ approval }) => !approval).map(({ number, text }) => ({ number, text })),
  };
};

// The columns of the Slices table (docs/specs/_template.md) a slice fills in on its own row.
const SLICE_COLUMNS = ["PR", "Report", "Status"];
const cellsOf = (row) => row.split(/(?<!\\)\|/).map((cell) => cell.trim());

/** A spec's lines without what each slice updates: the Status header, and the SLICE_COLUMNS of the Slices table. */
const withoutSliceEdits = (text) => {
  const lines = text.split("\n");
  const statusAt = lines.findIndex((line) => line.startsWith("Status:"));
  const tableAt = lines.findIndex((line) => line.startsWith("|") && cellsOf(line)[1] === "Slice");
  const tableLength = tableAt === -1 ? 0 : lines.slice(tableAt).findIndex((line) => !line.startsWith("|"));
  const tableEnd = tableLength === -1 ? lines.length : tableAt + tableLength;
  const ignored = tableAt === -1 ? [] : cellsOf(lines[tableAt]).flatMap((cell, index) => (SLICE_COLUMNS.includes(cell) ? [index] : []));
  return lines.map((line, index) => {
    if (index === statusAt) return "Status:";
    if (index <= tableAt || index >= tableEnd) return line;
    return cellsOf(line).filter((_, cell) => !ignored.includes(cell)).join("|");
  });
};

/** REV-R6: whether a slice's version of a spec is the approved one, apart from what each slice updates in it. */
export const sameSpecForASlice = (approved, slice) => withoutSliceEdits(approved).join("\n") === withoutSliceEdits(slice).join("\n");

/** REV-R6: `git diff --name-status` output as { status, path }, a rename's path being its new one. */
export const parseNameStatus = (text) =>
  text
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"))
    .map((fields) => ({ status: fields[0], path: fields.at(-1) }));
