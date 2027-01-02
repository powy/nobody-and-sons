// The times of a project's items (nbs report times), from the task files the director's loop writes (contract "Task
// state files" of docs/specs/DIR-director.md). Pure. The files come from the VM: untrusted, so only an id, a known
// state, times and numbers are kept of them.
import { isTaskId } from "./correct-plan.mjs";
import { capped, isObject } from "./review-plan.ts";

const TASK_STATES = ["running", "waiting", "done", "blocked"] as const;
type TaskState = (typeof TASK_STATES)[number];

/** checkMs: how long the attempt's checks took, in whole milliseconds; no record holds it yet, so it is read only when it is there. */
type AttemptTimes = { startedAt: string; endedAt: string | null; checkMs: number | null };
export type TaskTimes = { id: string; state: TaskState; attempts: AttemptTimes[] };

export type ItemTimes = {
  id: string;
  state: TaskState;
  startedAt: string | null;
  /** the end of a done item's last attempt; null for an item not delivered */
  deliveredAt: string | null;
  /** the sum of its ended attempts, the waits between them left out */
  timeMs: number;
  attempts: number;
  /** the sum of what its attempts record; null when none does */
  checksMs: number | null;
};

export type TimesReport = {
  project: string;
  since: string | null;
  items: ItemTimes[];
  delivered: { count: number; medianMs: number | null; meanMs: number | null; perDay: { day: string; count: number }[] };
  /** the task files that couldn't be read, and why; the delivered records too (ROL-R4), whose items are in the report */
  notes: string[];
};

// UTC only, as the loop writes them: a time without a zone would be read as the host's local one.
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const isUtcTime = (value: unknown): value is string => typeof value === "string" && UTC_TIME.test(value) && Number.isFinite(Date.parse(value));

const durationMs = ({ startedAt, endedAt }: AttemptTimes): number => (endedAt === null ? 0 : Date.parse(endedAt) - Date.parse(startedAt));

/** One attempt's times, or null when they can't be summed. */
const parseAttempt = (value: unknown, isLast: boolean): AttemptTimes | null => {
  if (!isObject(value) || !isUtcTime(value.startedAt)) return null;
  // Only the last attempt can still run.
  if (value.endedAt === undefined ? !isLast : !isUtcTime(value.endedAt)) return null;
  const checkMs = typeof value.checkMs === "number" && Number.isSafeInteger(value.checkMs) && value.checkMs >= 0 ? value.checkMs : null;
  const attempt = { startedAt: value.startedAt, endedAt: isUtcTime(value.endedAt) ? value.endedAt : null, checkMs };
  return durationMs(attempt) < 0 ? null : attempt;
};

/** A task file's times; {error} when it isn't a task file, or when a time in it is missing or wrong. */
export const parseTaskTimes = (source: string): TaskTimes | { error: string } => {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return { error: "not JSON" };
  }
  if (!isObject(value)) return { error: "not an object" };
  const { id, state } = value;
  if (typeof id !== "string" || !isTaskId(id)) return { error: "its id is not a roadmap id" };
  const knownState = TASK_STATES.find((known) => known === state);
  if (!knownState) return { error: "its state is not one the loop writes" };
  if (!Array.isArray(value.attempts)) return { error: "no list of attempts" };
  const raw: unknown[] = value.attempts;
  const attempts: AttemptTimes[] = [];
  for (const [index, entry] of raw.entries()) {
    const attempt = parseAttempt(entry, index === raw.length - 1);
    if (!attempt) return { error: `the times of attempt ${index + 1} are missing or wrong` };
    attempts.push(attempt);
  }
  if (knownState === "done" && !attempts.at(-1)?.endedAt) return { error: "done, but its last attempt has no end" };
  return { id, state: knownState, attempts };
};

const sum = (numbers: number[]): number => numbers.reduce((total, value) => total + value, 0);

const median = (numbers: number[]): number | null => {
  if (numbers.length === 0) return null;
  const sorted = numbers.toSorted((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const dayOf = (time: string): string => time.slice(0, "YYYY-MM-DD".length);

const itemTimes = ({ id, state, attempts }: TaskTimes): ItemTimes => {
  const checks = attempts.map((attempt) => attempt.checkMs).filter((checkMs) => checkMs !== null);
  return {
    id,
    state,
    startedAt: attempts.at(0)?.startedAt ?? null,
    deliveredAt: state === "done" ? (attempts.at(-1)?.endedAt ?? null) : null,
    timeMs: sum(attempts.map(durationMs)),
    attempts: attempts.length,
    checksMs: checks.length > 0 ? sum(checks) : null,
  };
};

/** Whether the item's last attempt still runs, or ended on that UTC day or after. */
const activeSince = ({ attempts }: TaskTimes, since: string): boolean => {
  const last = attempts.at(-1);
  return last !== undefined && (last.endedAt === null || dayOf(last.endedAt) >= since);
};

const perDay = (days: string[]): { day: string; count: number }[] =>
  [...new Set(days)].sort().map((day) => ({ day, count: days.filter((other) => other === day).length }));

const byStart = (left: ItemTimes, right: ItemTimes): number => {
  if (left.startedAt === null || right.startedAt === null) return Number(left.startedAt === null) - Number(right.startedAt === null);
  return Date.parse(left.startedAt) - Date.parse(right.startedAt);
};

/**
 * The report's one value, printed as text (timesText) or as JSON. The count, median, mean and days are of the
 * delivered items: the time of one still in work isn't known yet.
 * since: a day (YYYY-MM-DD, UTC), or null for every item. notes: one line each, already safe to print; the text shows the first ones, the JSON all of them.
 */
export const timesReport = ({ project, since, tasks, notes }: { project: string; since: string | null; tasks: TaskTimes[]; notes: string[] }): TimesReport => {
  const items = tasks
    .filter((task) => since === null || activeSince(task, since))
    .map(itemTimes)
    .sort(byStart);
  const delivered = items.filter((item) => item.deliveredAt !== null);
  const times = delivered.map((item) => item.timeMs);
  return {
    project,
    since,
    items,
    delivered: {
      count: delivered.length,
      medianMs: median(times),
      meanMs: times.length > 0 ? sum(times) / times.length : null,
      perDay: perDay(delivered.flatMap((item) => (item.deliveredAt === null ? [] : [dayOf(item.deliveredAt)]))),
    },
    notes,
  };
};

const hoursAndMinutes = (milliseconds: number): string => {
  const minutes = Math.round(milliseconds / 60_000);
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
};

const itemCount = (count: number): string => `${count} ${count === 1 ? "item" : "items"}`;

const COLUMNS = ["started", "time", "attempts", "checks", "state", "item"];
const row = ({ id, state, startedAt, timeMs, attempts, checksMs }: ItemTimes): string[] => [
  startedAt === null ? "not started" : startedAt.slice(0, "YYYY-MM-DDTHH:MM".length).replace("T", " "),
  hoursAndMinutes(timeMs),
  String(attempts),
  checksMs === null ? "not recorded" : hoursAndMinutes(checksMs),
  state,
  id,
];

const table = (rows: string[][]): string[] => {
  const widths = COLUMNS.map((_, column) => Math.max(...rows.map((cells) => cells[column].length)));
  return rows.map((cells) => cells.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd());
};

/** The report as text, one string per line. */
export const timesText = ({ project, since, items, delivered, notes }: TimesReport): string[] => {
  const { count, medianMs, meanMs } = delivered;
  const averages = medianMs === null || meanMs === null ? "" : `, median ${hoursAndMinutes(medianMs)}, mean ${hoursAndMinutes(meanMs)}`;
  const undelivered = items.length - count;
  return [
    `Times of ${project}'s items${since === null ? "" : ` since ${since}`}, from its last hourly copy (days and hours in UTC)`,
    ...(items.length === 0
      ? ["No item to time."]
      : ["An item's time is the sum of its ended attempts: the one still running and the waits between its attempts are not counted.", "", ...table([COLUMNS, ...items.map(row)])]),
    "",
    `Delivered: ${itemCount(count)}${averages}`,
    ...delivered.perDay.map(({ day, count: dayCount }) => `  ${day}: ${dayCount}`),
    ...(undelivered > 0 ? [`Not delivered: ${itemCount(undelivered)}, left out of the median and the mean`] : []),
    ...(notes.length > 0 ? ["", "Not in this report:", ...capped(notes, (note) => `- ${note}`, "--json")] : []),
  ];
};
