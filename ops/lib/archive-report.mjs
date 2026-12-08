// Pure core of ops/archive-report.mjs (spec docs/specs/LOGS-log-retrieval.md, LOGS-R11): from the files found in a
// project's archive, which history copies are a byte prefix of a later copy of the same file, and the totals the
// report prints. The shell walks the archive and compares bytes; this module plans the comparisons and counts.
import { printable } from "./vm-content.mjs";

// Code-point order, whatever the locale.
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// One file of the archive: the same module and path, whatever the folder (history stamp or current tree).
const fileKey = ({ module, path }) => `${module}\0${path}`;

// Linear: each group's array is built once and grown in place (a local value, never shared).
const groupBy = (items, keyOf) => {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
};

/** A history folder's name: a UTC stamp to the second (runStamp); anything else in history/ is not counted. */
export const isStamp = (name) => /^\d{8}T\d{6}Z$/.test(name);

/** Text for one line of a terminal or log (VM-D16): printable, with newlines and tabs as "?" too. */
export const printableLine = (text) => printable(String(text)).replace(/[\n\t]/g, "?");

/**
 * Splits a path relative to a history folder (`history/<stamp>/`) or to the archive into its module and the path
 * inside it: the longest known module the path starts with, else its first folder, else "." for a file at the top.
 * @param {string} relativePath with "/" separators
 * @param {string[]} modules the archive's modules (pullSources' `to` folders)
 * @returns {{module: string, path: string}}
 */
export const splitArchivePath = (relativePath, modules) => {
  const known = modules.filter((module) => relativePath.startsWith(`${module}/`)).sort((a, b) => b.length - a.length)[0];
  if (known) return { module: known, path: relativePath.slice(known.length + 1) };
  const slash = relativePath.indexOf("/");
  return slash === -1 ? { module: ".", path: relativePath } : { module: relativePath.slice(0, slash), path: relativePath.slice(slash + 1) };
};

/**
 * The file of one copy in the archive.
 * @param {string} archive the project's archive folder
 * @param {{stamp: string|null, module: string, path: string}} copy stamp null for the current copy
 */
export const copyPath = (archive, { stamp, module, path }) =>
  stamp === null ? `${archive}/${module}/${path}` : `${archive}/history/${stamp}/${module}/${path}`;

// For each position of a list of sizes, the nearest later position whose size is at least as large, or -1: one pass
// from the end with a stack of candidates, linear in the list's length.
const nextAtLeastAsLong = (sizes) => {
  const next = new Array(sizes.length).fill(-1);
  const stack = [];
  for (let index = sizes.length - 1; index >= 0; index -= 1) {
    while (stack.length && sizes[stack.at(-1)] < sizes[index]) stack.pop();
    if (stack.length) next[index] = stack.at(-1);
    stack.push(index);
  }
  return next;
};

// Overview: every file's copies are grouped and sorted once, its history copies by stamp (stamps sort by time), its
// current copy last, with each history copy's nearest later history copy at least as long. Nothing is filtered or
// sorted per copy, so a file kept in thousands of history folders costs n log n, not n².
const fileTimelines = ({ history, current }) => {
  const currentByFile = groupBy(current, fileKey);
  const timelines = new Map();
  const positions = new Map();
  for (const [key, copies] of groupBy(history, fileKey)) {
    const sorted = [...copies].sort((a, b) => byText(a.stamp, b.stamp)).map(({ stamp, module, path, size }) => ({ stamp, module, path, size }));
    const currentCopy = (currentByFile.get(key) ?? []).map(({ module, path, size }) => ({ stamp: null, module, path, size }))[0] ?? null;
    timelines.set(key, { sorted, nextLonger: nextAtLeastAsLong(sorted.map(({ size }) => size)), currentCopy });
    sorted.forEach((entry, index) => positions.set(`${key}\0${entry.stamp}`, index));
  }
  const timelineOf = (copy) => ({ timeline: timelines.get(fileKey(copy)), index: positions.get(`${fileKey(copy)}\0${copy.stamp}`) });
  return { timelineOf };
};

// LOGS-R11: a copy's candidates, at most two, one at a time: its nearest later history copy at least as long (a
// shorter file can't start with it), then the current copy when it is at least as long. Bounded so a file rewritten
// on every pass (never a prefix) costs two comparisons per copy, not one per later copy; a copy that is a prefix of
// some farther copy only is then counted rewritten: the redundant number can only undercount.
function* candidatesAfter({ sorted, nextLonger, currentCopy }, index, size) {
  if (nextLonger[index] !== -1) yield sorted[nextLonger[index]];
  if (currentCopy && currentCopy.size >= size) yield currentCopy;
}

// Whether any later copy of the file exists (in a later history folder or the current tree).
const hasLaterCopy = ({ sorted, currentCopy }, index) => index < sorted.length - 1 || currentCopy !== null;

/**
 * For each history copy, the at most two later copies of the same file it is compared with: its nearest later
 * history copy at least as long, then the current copy when at least as long. Lazy: each copy's candidates are a
 * generator, so the shell compares in this order, stops at the first that starts with the copy, and no list of
 * candidates is ever built.
 * @param {{history: Array<{stamp: string, module: string, path: string, size: number}>,
 *   current: Array<{module: string, path: string, size: number}>}} input
 * @returns {Array<{copy: object, candidates: Iterator<{stamp: string|null, module: string, path: string, size: number}>}>}
 *   in history's order, `copy` being the history entry as given
 */
export const prefixChecks = ({ history, current }) => {
  const { timelineOf } = fileTimelines({ history, current });
  return history.map((copy) => {
    const { timeline, index } = timelineOf(copy);
    return { copy, candidates: candidatesAfter(timeline, index, copy.size) };
  });
};

/**
 * prefixChecks with each copy's candidates as a full array (for tests and small archives; the shell uses
 * prefixChecks).
 */
export const laterCopies = ({ history, current }) => prefixChecks({ history, current }).map(({ copy, candidates }) => ({ copy, candidates: [...candidates] }));

const zero = () => ({ copies: 0, bytes: 0 });
const add = (total, size) => ({ copies: total.copies + 1, bytes: total.bytes + size });

// The class of one copy: no later copy (none in a later folder, none current), redundant (a prefix of a later copy),
// or rewritten (a later copy exists, none starts with it, even when every later copy is shorter).
const classOf = (copy, timelineOf) => {
  const { timeline, index } = timelineOf(copy);
  if (!hasLaterCopy(timeline, index)) return "noLaterCopy";
  return copy.isPrefixOfLater ? "redundant" : "rewritten";
};

const totalsOf = (copies) =>
  copies.reduce(
    (totals, { copy, kind }) => ({ ...totals, copies: totals.copies + 1, bytes: totals.bytes + copy.size, [kind]: add(totals[kind], copy.size) }),
    { copies: 0, bytes: 0, redundant: zero(), rewritten: zero(), noLaterCopy: zero() },
  );

/**
 * The report's numbers (bookkeeping only: the byte comparisons are the shell's).
 * @param {{history: Array<{stamp: string, module: string, path: string, size: number, isPrefixOfLater: boolean}>,
 *   current: Array<{module: string, path: string, size: number}>, skipped: number, top: number}} input
 *   isPrefixOfLater: the copy is a byte prefix of one of its (at most two) candidates; skipped: entries neither files
 *   nor folders (links...), never followed; top: how many of the largest files to list
 * @returns {{folders: number, copies: number, bytes: number, redundant: {copies: number, bytes: number},
 *   rewritten: {copies: number, bytes: number}, noLaterCopy: {copies: number, bytes: number}, skipped: number,
 *   modules: Array<{module: string, copies: number, bytes: number, redundant: object, rewritten: object, noLaterCopy: object}>,
 *   largest: Array<{module: string, path: string, copies: number, bytes: number, redundantBytes: number}>}}
 *   modules in name order; largest: each file's copies summed, largest first, ties by module then path
 */
export const reportArchive = ({ history, current, skipped, top }) => {
  const { timelineOf } = fileTimelines({ history, current });
  const classed = history.map((copy) => ({ copy, kind: classOf(copy, timelineOf) }));
  const modules = [...groupBy(classed, ({ copy }) => copy.module)]
    .sort(([a], [b]) => byText(a, b))
    .map(([module, copies]) => ({ module, ...totalsOf(copies) }));
  const largest = [...groupBy(classed, ({ copy }) => fileKey(copy)).values()]
    .map((copies) => ({
      module: copies[0].copy.module,
      path: copies[0].copy.path,
      copies: copies.length,
      bytes: copies.reduce((sum, { copy }) => sum + copy.size, 0),
      redundantBytes: copies.reduce((sum, { copy, kind }) => sum + (kind === "redundant" ? copy.size : 0), 0),
    }))
    .sort((a, b) => b.bytes - a.bytes || byText(a.module, b.module) || byText(a.path, b.path))
    .slice(0, top);
  return {
    folders: new Set(history.map(({ stamp }) => stamp)).size,
    ...totalsOf(classed),
    skipped,
    modules,
    largest,
  };
};

const UNITS = ["KiB", "MiB", "GiB", "TiB"];

/** A size for people: whole bytes below 1 KiB, then binary units with one decimal (up to TiB). */
export const formatBytes = (bytes) => {
  if (bytes < 1024) return `${bytes} B`;
  // The largest unit the size reaches (exact powers of 1024: no logarithm rounding).
  const unit = UNITS.findLastIndex((_, index) => bytes >= 1024 ** (index + 1));
  return `${(bytes / 1024 ** (unit + 1)).toFixed(1)} ${UNITS[unit]}`;
};

const counted = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const copiesText = ({ copies, bytes }) => `${counted(copies, "copy", "copies")}, ${formatBytes(bytes)}`;
// VM-D16: names come from the VM; printable, and one line each.
const shown = printableLine;

/**
 * The printed report (no final newline).
 * @param {{project: string, archive: string, report: object, notStamped?: number}} input report as reportArchive
 *   returns it; notStamped: entries of history/ not named like a stamp (files or folders), not counted (0 if absent)
 */
export const formatReport = ({ project, archive, report, notStamped = 0 }) => {
  const skippedLines = [
    ...(report.skipped ? [`  not counted: ${counted(report.skipped, "entry", "entries")} neither a file nor a folder (links are never followed)`] : []),
    ...(notStamped ? [`history/: ${counted(notStamped, "entry", "entries")} not named like a stamp, not counted`] : []),
  ];
  const header = `archive-report ${shown(project)}: ${shown(archive)} (read only)`;
  if (report.copies === 0) return [header, "history/: empty", ...skippedLines].join("\n");
  const share = report.bytes ? ` (${Math.round((100 * report.redundant.bytes) / report.bytes)}%)` : "";
  return [
    header,
    `history/: ${counted(report.copies, "copy", "copies")} in ${counted(report.folders, "folder", "folders")}, ${formatBytes(report.bytes)}`,
    `  redundant (a byte prefix of a later copy): ${copiesText(report.redundant)}${share}`,
    `  rewritten (a later copy exists, none starts with it): ${copiesText(report.rewritten)}`,
    `  no later copy (none in a later folder, none current): ${copiesText(report.noLaterCopy)}`,
    ...skippedLines,
    "",
    "By module:",
    ...report.modules.map(
      (module) =>
        `  ${shown(module.module)}: ${copiesText(module)}; redundant ${copiesText(module.redundant)}; rewritten ${copiesText(module.rewritten)}; no later copy ${copiesText(module.noLaterCopy)}`,
    ),
    "",
    "Largest files in history/:",
    ...report.largest.map(
      (file) =>
        `  ${formatBytes(file.bytes)}  ${shown(`${file.module}/${file.path}`)}: ${counted(file.copies, "copy", "copies")}, ${formatBytes(file.redundantBytes)} redundant`,
    ),
  ].join("\n");
};
