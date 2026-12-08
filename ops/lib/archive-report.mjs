// Pure core of ops/archive-report.mjs (spec docs/specs/LOGS-log-retrieval.md, LOGS-R11): from the files found in a
// project's archive, which history copies are a byte prefix of a later copy of the same file, and the totals the
// report prints. The shell walks the archive and compares bytes; this module plans the comparisons and counts.
import { printable } from "./vm-content.mjs";

// Code-point order, whatever the locale.
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// One file of the archive: the same module and path, whatever the folder (history stamp or current tree).
const fileKey = ({ module, path }) => `${module}\0${path}`;

const groupBy = (items, keyOf) =>
  items.reduce((groups, item) => {
    const key = keyOf(item);
    return groups.set(key, [...(groups.get(key) ?? []), item]);
  }, new Map());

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

/**
 * For each history copy, the later copies of the same file it could be a byte prefix of: those in a later history
 * folder (stamps sort by time) nearest first, then the current copy; only those at least as long (a shorter file
 * can't start with it). The shell compares in this order and stops at the first that starts with the copy.
 * @param {{history: Array<{stamp: string, module: string, path: string, size: number}>,
 *   current: Array<{module: string, path: string, size: number}>}} input
 * @returns {Array<{copy: object, candidates: Array<{stamp: string|null, module: string, path: string, size: number}>}>}
 *   in history's order, `copy` being the history entry as given
 */
export const laterCopies = ({ history, current }) => {
  const historyByFile = groupBy(history, fileKey);
  const currentByFile = groupBy(current, fileKey);
  return history.map((copy) => {
    const later = (historyByFile.get(fileKey(copy)) ?? [])
      .filter((other) => other.stamp > copy.stamp)
      .sort((a, b) => byText(a.stamp, b.stamp))
      .map(({ stamp, module, path, size }) => ({ stamp, module, path, size }));
    const now = (currentByFile.get(fileKey(copy)) ?? []).map(({ module, path, size }) => ({ stamp: null, module, path, size }));
    return { copy, candidates: [...later, ...now].filter((candidate) => candidate.size >= copy.size) };
  });
};

const zero = () => ({ copies: 0, bytes: 0 });
const add = (total, size) => ({ copies: total.copies + 1, bytes: total.bytes + size });

// The class of one copy: no later copy (none in a later folder, none current), redundant (a prefix of a later copy),
// or rewritten (a later copy exists, none starts with it, even when every later copy is shorter).
const classOf = (copy, historyByFile, currentKeys) => {
  const key = fileKey(copy);
  const laterExists = currentKeys.has(key) || (historyByFile.get(key) ?? []).some((other) => other.stamp > copy.stamp);
  if (!laterExists) return "noLaterCopy";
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
 *   isPrefixOfLater: the copy is a byte prefix of one of its laterCopies candidates; skipped: entries neither files
 *   nor folders (links...), never followed; top: how many of the largest files to list
 * @returns {{folders: number, copies: number, bytes: number, redundant: {copies: number, bytes: number},
 *   rewritten: {copies: number, bytes: number}, noLaterCopy: {copies: number, bytes: number}, skipped: number,
 *   modules: Array<{module: string, copies: number, bytes: number, redundant: object, rewritten: object, noLaterCopy: object}>,
 *   largest: Array<{module: string, path: string, copies: number, bytes: number, redundantBytes: number}>}}
 *   modules in name order; largest: each file's copies summed, largest first, ties by module then path
 */
export const reportArchive = ({ history, current, skipped, top }) => {
  const historyByFile = groupBy(history, fileKey);
  const currentKeys = new Set(current.map(fileKey));
  const classed = history.map((copy) => ({ copy, kind: classOf(copy, historyByFile, currentKeys) }));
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
const shown = (text) => printable(text).replace(/[\n\t]/g, "?");

/**
 * The printed report (no final newline).
 * @param {{project: string, archive: string, report: object}} input report as reportArchive returns it
 */
export const formatReport = ({ project, archive, report }) => {
  const skippedLines = report.skipped
    ? [`  not counted: ${counted(report.skipped, "entry", "entries")} neither a file nor a folder (links are never followed)`]
    : [];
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
