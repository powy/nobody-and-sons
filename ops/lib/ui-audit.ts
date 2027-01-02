// RMT-R8: the log of what paired devices did, the pure part: the lines of <state>/ui/audit.jsonl (acts and pairings) and
// of <state>/ui/refusals.jsonl (forms refused on the remote name), and which of them /devices shows. The files are
// written and read by ops/lib/ui-audit-io.ts.
import { isObject } from "./review-plan.ts";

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

const isText = (value: unknown): value is string => typeof value === "string";
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value);
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));

const parseAct = (value: unknown): ActLine | null => {
  if (!isObject(value)) return null;
  const { id, time, device, login, what, project, result } = value;
  const valid = isText(id) && isTime(time) && isText(device) && isText(login) && isText(what) && isTextOrNull(project) && isTextOrNull(result);
  return valid ? { id, time, device, login, what, project, result } : null;
};

const parseRefusal = (value: unknown): RefusalLine | null => {
  if (!isObject(value)) return null;
  const { time, login, device, route, count } = value;
  if (!isTime(time)) return null;
  if (typeof count === "number") return { time, count };
  return isText(login) && isTextOrNull(device) && isText(route) ? { time, login, device, route } : null;
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const parseLines = <Line>(text: string, parse: (value: unknown) => Line | null): Parsed<Line> => {
  const parsed = text.split("\n").filter(Boolean).map((line) => parse(parseJson(line)));
  const lines = parsed.filter((line) => line !== null);
  return { lines, unreadable: parsed.length - lines.length };
};

/** The acts' log from its text. A line that isn't one (cut short by a crash) is only counted. */
export const parseActs = (text: string): Parsed<ActLine> => parseLines(text, parseAct);
/** The refusals from their files' text, in the same way. */
export const parseRefusals = (text: string): Parsed<RefusalLine> => parseLines(text, parseRefusal);

/**
 * The latest acts and pairings, newest first, each once: as its first line says, with the result of its last.
 * `running`: the id of the act whose command runs now; any other without a result was cut off with its server.
 */
export const latestActs = (lines: ActLine[], running: string | undefined): (ActLine & { result: string })[] => {
  const byId = lines.reduce((acts, line) => acts.set(line.id, { ...(acts.get(line.id) ?? line), result: line.result }), new Map<string, ActLine>());
  return [...byId.values()]
    .slice(-ACTS_SHOWN)
    .reverse()
    .map((act) => ({ ...act, result: act.result ?? (act.id === running ? "running" : "result unknown: the server stopped") }));
};

const ROUTES = ["/", "/run", "/pair", "/devices"];
/** The address of a refused form, for its line: one of a fixed list, never the text a caller sent. */
export const routeForLog = (path: string | null): string => ROUTES.find((route) => route === path) ?? "other";

const OWN_LINES_A_MINUTE = 10;
const MINUTE_MS = 60_000;
/** The latest own lines with one more, now; or null when the last minute already had its ten: this refusal is only counted. */
export const giveOwnLine = (given: OwnLines, now: number): OwnLines | null => {
  const recent = given.filter((at) => now - at < MINUTE_MS);
  return recent.length < OWN_LINES_A_MINUTE ? [...recent, now] : null;
};
