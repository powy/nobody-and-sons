// RMT-R8: the log of what paired devices did, the pure part: the lines of <state>/ui/audit.jsonl (acts and pairings) and
// of <state>/ui/refusals.jsonl (forms refused on the remote name), and what /devices shows of them. The files are
// written and read by ops/lib/ui-audit-io.ts.

/** One line of the acts' log. An act has two with the same id: `result` is null in the first, written before it starts. */
export type ActLine = { id: string; time: string; device: string; login: string; what: string; project: string | null; result: string | null };
/** A refused form, or how many were refused without a line of their own in the minute before. */
export type RefusalLine = { time: string; login: string; device: string | null; route: string } | { time: string; count: number };
/** When the latest refusals got a line of their own: milliseconds of any clock that never goes back. */
export type OwnLines = readonly number[];
/** What a file's text holds: its lines, oldest first, and how many of them can't be read. */
export type Parsed<Line> = { lines: Line[]; unreadable: number };

/** How many acts and pairings, then refusals, /devices shows at most. */
export const ACTS_SHOWN = 200;
export const REFUSALS_SHOWN = 50;

export const parseActs = (_text: string): Parsed<ActLine> => ({ lines: [], unreadable: 0 });
export const parseRefusals = (_text: string): Parsed<RefusalLine> => ({ lines: [], unreadable: 0 });
export const latestActs = (_lines: ActLine[], _running: string | undefined): (ActLine & { result: string })[] => [];
export const routeForLog = (_path: string | null): string => "";
export const giveOwnLine = (_given: OwnLines, _now: number): OwnLines | null => null;
