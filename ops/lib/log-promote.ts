// LOGS-S2: the pure part of promoting a pass's staged copy of a VM's logs into a log destination (spec
// docs/specs/LOGS-log-retrieval.md, LOGS-R1, R2, R5, R7, R13, LOGS-D5). The file I/O is log-promote-io.ts.

/** One side of a path, observed with lstat (never followed). `other`: a link, a device, a socket, a FIFO. */
export type Entry = { kind: "absent" } | { kind: "file"; size: number } | { kind: "dir" } | { kind: "other" };

/**
 * What the promotion does with one staged entry:
 * - `new`: nothing in the archive: the staged entry moves in;
 * - `identical`: the same bytes: only the archive file's time is set (LOGS-R1);
 * - `grown`: the archive copy is a byte prefix of a longer staged copy: it is set aside, the staged copy takes its
 *   place, and the set-aside copy is removed once the new file is checked to hold its bytes (LOGS-D5). In order: the
 *   staged file flushed to disk (rsync doesn't), the archive copy renamed aside (only to a set-aside path that doesn't
 *   exist, checked under the lock: never renamed over), the staged file renamed into place, the archive folder flushed,
 *   the check, then the set-aside copy removed and its folder flushed. A power loss at any point leaves the bytes in
 *   the archive or set aside, never only in the page cache;
 * - `rewritten`: any other change: the archive copy moves to the pass's history folder, the staged one takes its place
 *   (LOGS-R2);
 * - `descend`: a staged folder over a folder (or nothing): its entries are promoted one by one;
 * - `refuse`: not a regular file or a folder on either side: left staged, named (LOGS-R7).
 */
export type Promotion = "new" | "identical" | "grown" | "rewritten" | "descend" | "refuse";

/** True when deciding needs the archive copy's bytes compared with the staged copy's first bytes (LOGS-D2). */
export const needsPrefixCheck = (archive: Entry, staged: Entry): boolean =>
  archive.kind === "file" && staged.kind === "file" && staged.size >= archive.size;

/**
 * LOGS-R1, R2, D5: the promotion of one staged entry. `prefixMatches`: whether the archive copy's bytes are the staged
 * copy's first bytes, when needsPrefixCheck said to compare (null otherwise).
 */
export const promotionOf = (archive: Entry, staged: Entry, prefixMatches: boolean | null): Promotion => {
  if (archive.kind === "other" || staged.kind === "other" || staged.kind === "absent") return "refuse";
  if (staged.kind === "dir") return archive.kind === "file" ? "rewritten" : "descend";
  if (archive.kind === "absent") return "new";
  if (archive.kind === "dir") return "rewritten";
  if (prefixMatches !== true || !needsPrefixCheck(archive, staged)) return "rewritten";
  return staged.size === archive.size ? "identical" : "grown";
};

/** LOGS-R5: the staging folders of a destination's `incoming/`, oldest first; any other name is not a staging folder. */
export const stagingOrder = (names: readonly string[]): string[] => names.filter((name) => STAMP.test(name)).sort();

/** A pass's stamp, to the second (runStamp in plan.mjs): sorts as it reads, oldest first. */
const STAMP = /^\d{8}T\d{6}Z$/;

/** LOGS-R10's counts for one promotion run: files and bytes per outcome, and the entries left staged (printable). */
export type Counts = {
  new: number;
  identical: number;
  grown: number;
  grownBytes: number;
  rewritten: number;
  rewrittenBytes: number;
  leftStaged: string[];
};

export const emptyCounts = (): Counts => ({ new: 0, identical: 0, grown: 0, grownBytes: 0, rewritten: 0, rewrittenBytes: 0, leftStaged: [] });

/** Two runs' counts added up (new values, the inputs untouched). */
export const addCounts = (a: Counts, b: Counts): Counts => ({
  new: a.new + b.new,
  identical: a.identical + b.identical,
  grown: a.grown + b.grown,
  grownBytes: a.grownBytes + b.grownBytes,
  rewritten: a.rewritten + b.rewritten,
  rewrittenBytes: a.rewrittenBytes + b.rewrittenBytes,
  leftStaged: [...a.leftStaged, ...b.leftStaged],
});

/** LOGS-R10: one module's counts as one journal line. */
export const countsLine = (counts: Counts): string =>
  `${counts.new} new, ${counts.grown} grown (${counts.grownBytes} bytes added), ${counts.identical} identical, ${counts.rewritten} moved to history (${counts.rewrittenBytes} bytes), ${counts.leftStaged.length} left staged`;
