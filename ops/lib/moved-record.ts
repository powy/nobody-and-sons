// The move's record and its old root (spec docs/specs/LAY-layout.md, LAY-R8, LAY-S5a, LAY-D7, D8, D9): the old root
// given by --from, checked apart from the new root; the record nbs-instance/state/moved-from.json, {from, moved}, that
// names it and each finished move's target, written only by the user's migrate-layout (pure).

/** LAY-D8, D9: the record as read: its old root and the targets recorded as moved. */
export type MoveRecord = { from: string; moved: string[] };

/** "unreadable": a record that exists but isn't one (never taken as no record). */
export type ReadRecord = MoveRecord | null | "unreadable";

const within = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir}/`);

/** A plain absolute path: no empty, "." or ".." segment, not "/", no trailing slash. */
export const isPlainAbsolute = (path: string): boolean =>
  path.startsWith("/") && path !== "/" && path.slice(1).split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");

/** LAY-D7: why --from can't be the old root of a move to config.root (none when it can). */
export const fromStops = (config: { root: string }, from: string | undefined | null): string[] => {
  if (from === undefined || from === null || from === "") return ["--from <old root> is needed: the old layout's root (paths.root before the switch, e.g. /srv/nbs)"];
  if (!isPlainAbsolute(from)) return [`--from ${from}: an absolute path is needed, without empty, . or .. segments, not /`];
  if (within(from, config.root) || within(config.root, from)) return [`--from ${from} overlaps the new root ${config.root}: the old and new roots must be apart`];
  return [];
};

/**
 * LAY-D8, D9: the record from its text: null when missing, "unreadable" when it isn't one. One rule everywhere: a
 * record without `moved` has no move recorded.
 */
export const parseRecord = (text: string | null | undefined): ReadRecord => {
  if (text === null || text === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "unreadable";
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "unreadable";
  const { from, moved } = value as { from?: unknown; moved?: unknown };
  if (typeof from !== "string" || !isPlainAbsolute(from)) return "unreadable";
  if (moved === undefined) return { from, moved: [] };
  if (!Array.isArray(moved) || !moved.every((target) => typeof target === "string")) return "unreadable";
  return { from, moved };
};

/** The record's text, as written. */
export const recordText = (record: MoveRecord): string => `${JSON.stringify({ from: record.from, moved: record.moved })}\n`;

/** LAY-D9: why a record stops a move from --from: unreadable, or another old root's. */
export const recordStops = (record: ReadRecord, from: string, path: string): string[] => {
  if (record === "unreadable") return [`${path} can't be read (not {"from": <old root>, "moved": [...]}): fix it or remove it, then run again`];
  if (record !== null && record.from !== from) return [`${path} records a move from ${record.from}, not ${from}: a host moves from one old root; run with --from ${record.from}`];
  return [];
};

/** LAY-D9: the record with targets appended once, in order (a new list, the record unchanged). */
export const withMoved = (record: MoveRecord, targets: string[]): MoveRecord => ({
  from: record.from,
  moved: targets.reduce((list, target) => (list.includes(target) ? list : [...list, target]), record.moved),
});

/**
 * LAY-D9: migrate-layout's append of a project's targets, once its move-workspace step exited 0: the record must exist
 * (the record step comes first) and name this --from.
 */
export const recordMoved = (text: string | null, from: string, targets: string[]): { ok: true; text: string } | { ok: false; reason: string } => {
  const record = parseRecord(text);
  if (record === null) return { ok: false, reason: "no record of the move yet: run migrate-layout, which records the old root first" };
  const stops = recordStops(record, from, "the record");
  if (stops.length || record === "unreadable") return { ok: false, reason: stops.join("; ") };
  return { ok: true, text: recordText(withMoved(record, targets)) };
};
