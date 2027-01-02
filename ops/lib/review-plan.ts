// The review report's part for the loop director (spec docs/specs/REV-continuous-review.md, REV-S2: REV-R4, R7, R8):
// the task state files and review documents read from the hourly copy, the review order, and the one list of what
// waits for the user. Pure. Everything here comes from the VM: untrusted (REV-R8).
import { isOid, printable } from "./pr-plan.mjs";

// As review-report-plan's oneLine (not imported: review-report-plan imports this module).
const oneLine = (source: string): string => printable(source).replace(/[\r\n\t]/g, (character: string) => JSON.stringify(character).slice(1, -1));

/** REV-R8: entries shown per list; the rest are counted. */
export const LIST_MAX = 20;
/** REV-R8: bytes read of one file from the copy; a bigger file is named by its path, never read. */
export const FILE_MAX = 64 * 1024;

const TEXT_MAX = 300;

/**
 * REV-R8: text from the VM as one line of the report, as to-review.md's cells are (markdownCell): printable, format
 * characters shown as "?", and the characters that would make Markdown or HTML of it (links, images, tags, code)
 * escaped: shown, never followed. Cut at TEXT_MAX characters (whole ones), the cut said with where the whole text is.
 */
export const untrusted = (value: unknown, where = ""): string => {
  const characters = [...String(value ?? "")];
  const cut = characters.length > TEXT_MAX;
  const kept = characters.slice(0, TEXT_MAX).join("");
  const shown = oneLine(kept)
    .replace(/[\p{Cf}\u2028\u2029]/gu, "?")
    .replace(/[<>&]/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[character] ?? character)
    .replace(/[\\`*_[\]()!#|]/g, (character) => `\\${character}`);
  return cut ? `${shown} …${where ? ` (cut: the whole in ${where})` : " (cut)"}` : shown;
};

// FLW-S5: a correction's record (skills/director/lib/corrections.mjs) and the mark of a branch that can't follow its
// base (skills/director/lib/follow.mjs), their text fields only.
// FLW-S6: a branch the correction was propagated to, with its impact session's result.
export type Propagation = { task: string; result?: string; summary?: string; question?: string; tip?: string };
export type CorrectionRecord = { file: string; task?: string; receivedAt?: string; startedAt?: string; endedAt?: string; result?: string; summary?: string; tip?: string; propagated?: Propagation[] };
export type NotFollowing = { base?: string; reason?: string; question?: string };

/** SND-R9: how an upkeep or an impact stands, when it still has work to do. */
export type SessionState = "due" | "running";

// workTip (FLW-S2): the tip of the task's own work, when the loop recorded one (a refresh moves `tip`, never it).
// upkeep, impact, runningCorrection (the correction file its running attempt runs), retired (FLW-R15): SND-R9.
export type TaskState = {
  id: string;
  branch: string;
  state: string;
  question: string;
  tip: string | null;
  base: string | null;
  pushedAt: string | null;
  reviewTime: string | null;
  workTip?: string;
  corrections?: CorrectionRecord[];
  notFollowing?: NotFollowing;
  upkeep?: SessionState;
  impact?: SessionState;
  runningCorrection?: string;
  retired?: true;
};

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/** The named fields of an object from the VM that are strings; the rest left out. */
const stringFields = (value: Record<string, unknown>, names: readonly string[]): Record<string, string> =>
  Object.fromEntries(names.filter((name) => typeof value[name] === "string").map((name) => [name, value[name] as string]));

const CORRECTION_FIELDS = ["file", "task", "receivedAt", "startedAt", "endedAt", "result", "summary", "tip"] as const;
const NOT_FOLLOWING_FIELDS = ["base", "reason", "question"] as const;

/** FLW-R12: the correction records with a file name; none: left out. */
const correctionsOf = (value: unknown): { corrections?: CorrectionRecord[] } => {
  const records = (Array.isArray(value) ? value : [])
    .filter((record): record is Record<string, unknown> => isObject(record) && typeof record.file === "string")
    .map((raw) => {
      const { task, ...record } = stringFields(raw, CORRECTION_FIELDS) as Omit<CorrectionRecord, "propagated">;
      // Review: `task` says the record ran on a merged task's new task (a "(merged)" line): a roadmap id only.
      return { ...record, ...(task !== undefined && TASK_ID.test(task) ? { task } : {}), ...propagatedOf(raw.propagated) };
    });
  return records.length > 0 ? { corrections: records } : {};
};

const PROPAGATION_FIELDS = ["task", "result", "summary", "question", "tip"] as const;

/** FLW-R12 (S6): the branches a correction was propagated to: entries naming a roadmap id, text fields only; none: left out. */
const propagatedOf = (value: unknown): { propagated?: Propagation[] } => {
  const entries = (Array.isArray(value) ? value : [])
    .filter(isObject)
    .map((entry) => stringFields(entry, PROPAGATION_FIELDS))
    .filter((entry): entry is Propagation => typeof entry.task === "string" && TASK_ID.test(entry.task));
  return entries.length > 0 ? { propagated: entries } : {};
};

/** FLW-R6: the mark of a branch that can't follow its base, when it is one. */
const notFollowingOf = (value: unknown): { notFollowing?: NotFollowing } => (isObject(value) ? { notFollowing: stringFields(value, NOT_FOLLOWING_FIELDS) } : {});

/** SND-R9: the state of an upkeep or an impact, when it is due or running. */
const sessionStateOf = (value: unknown): SessionState | undefined => (isObject(value) && (value.state === "due" || value.state === "running") ? value.state : undefined);

/** SND-R9: the work the loop still has on the task, and whether it retired it (skills/director/lib/retire.mjs). */
const workOf = ({ state, upkeep, impact, merged }: Record<string, unknown>, lastAttempt: unknown): Pick<TaskState, "upkeep" | "impact" | "runningCorrection" | "retired"> => {
  const [upkeepState, impactState] = [sessionStateOf(upkeep), sessionStateOf(impact)];
  const correction = state === "running" && isObject(lastAttempt) ? text(lastAttempt.correction) : "";
  return {
    ...(upkeepState ? { upkeep: upkeepState } : {}),
    ...(impactState ? { impact: impactState } : {}),
    ...(correction ? { runningCorrection: correction } : {}),
    ...(typeof merged === "string" ? { retired: true } : {}),
  };
};
const TASK_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** REV-R2, R4: a task state file (DIR-R11, with S1's tip and base), its delivered record over it (ROL-R4, viewSource), read; {error} when it isn't one. */
export const parseTaskState = (source: string): (TaskState & { error?: undefined }) | { error: string } => {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return { error: "task state unreadable: not JSON" };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { error: "task state unreadable: not an object" };
  const fields = value as Record<string, unknown>;
  if (!text(fields.id) || !text(fields.branch)) return { error: "task state unreadable: no id or branch" };
  // REV-R8: the id names a file of the copy (reviews/<id>.md): a roadmap id only (DIR spec, roadmap.md).
  if (!TASK_ID.test(text(fields.id))) return { error: "task state unreadable: its id is not a roadmap id" };
  if (fields.tip !== undefined && fields.tip !== null && !isOid(fields.tip)) return { error: "task state unreadable: tip is not a full commit id" };
  const attempts = Array.isArray(fields.attempts) ? fields.attempts : [];
  const last = attempts.at(-1) as Record<string, unknown> | undefined;
  return {
    id: text(fields.id),
    branch: text(fields.branch),
    state: text(fields.state),
    question: text(fields.question),
    tip: typeof fields.tip === "string" ? fields.tip : null,
    base: text(fields.base) || null,
    // ROL-R4: the delivered record's, once there is one: a correction is then no attempt of the task.
    pushedAt: text(fields.pushedAt) || (last && typeof last === "object" && text(last.endedAt) ? text(last.endedAt) : null),
    // DIR-D23: the review time the session gave with its done answer; its first line, as the loop keeps it.
    reviewTime: text(fields.reviewTime).trim().split(/\r?\n/)[0].trim() || null,
    // FLW-S2: kept only as a full commit id; anything else is left out (the tip then stands for it).
    ...(isOid(fields.workTip) ? { workTip: fields.workTip as string } : {}),
    ...correctionsOf(fields.corrections),
    ...notFollowingOf(fields.notFollowing),
    ...workOf(fields, last),
  };
};

/**
 * A level-2 heading's text, as the loop's check reads it (skills/director/lib/review.mjs); null for any other line.
 * REV-R8 (review): read without a backtracking regex, so a long line from the VM can't stall the host.
 */
const headingOf = (line: string): string | null => {
  if (!/^##[ \t]/.test(line)) return null;
  const text = line.slice(3).trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end -= 1;
  const closed = end < text.length && end > 0 && /[ \t]/.test(text[end - 1]) ? text.slice(0, end).trim() : text;
  return closed === "" ? null : closed;
};

/** The lines under each level-2 heading, by heading; a later section of the same heading is ignored. */
const sections = (source: string): Map<string, string[]> => {
  const found = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of source.split("\n")) {
    const heading = headingOf(line);
    if (heading !== null) {
      current = found.has(heading) ? null : [];
      if (current) found.set(heading, current);
    } else if (/^#{1,2} /.test(line)) {
      current = null;
    } else if (current) {
      current.push(line.replace(/\r$/, ""));
    }
  }
  return found;
};

const isNone = (line: string): boolean => /^none\.?$/i.test(line.trim());

const ITEM = /^[-*][ \t]+/;
// DIR-D23: a decision the session took alone, in a kit report: an item starting with "To confirm:", bold or not (the
// colon inside the bold or after it).
const TO_CONFIRM = /^(?:\*\*)?to confirm(?::\*\*|\*\*:|:)[ \t]*/i;

/** An old-form document's (before DIR-D23) "Decisions to confirm": its items, or its lines when it has none. */
const oldDecisions = (found: Map<string, string[]>): string[] => {
  const lines = (found.get("Decisions to confirm") ?? []).filter((line) => line.trim() !== "");
  const items = lines.filter((line) => ITEM.test(line)).map((line) => line.replace(ITEM, "").trim());
  return (items.length ? items : lines.map((line) => line.trim())).filter((line) => !isNone(line));
};

// DIR-D23 (review): a top-level item of a list, bulleted or numbered (`1.`, `1)`).
const TOP_ITEM = /^(?:[-*]|\d{1,9}[.)])[ \t]+/;

/** A section's top-level items, each with its indented lines joined to it; a blank or unindented line ends an item. */
const itemsOf = (lines: string[]): string[] =>
  lines
    .reduce<{ items: string[]; open: boolean }>(
      ({ items, open }, line) => {
        if (TOP_ITEM.test(line)) return { items: [...items, line.replace(TOP_ITEM, "").trim()], open: true };
        if (open && /^[ \t]+\S/.test(line)) return { items: [...items.slice(0, -1), `${items.at(-1)} ${line.trim()}`], open };
        return { items, open: false };
      },
      { items: [], open: false },
    )
    .items;

/**
 * DIR-D23: a kit report's decisions to confirm: the top-level items of "Decisions made during the work" marked To
 * confirm, with their continuation lines; one with nothing after its marker is none.
 */
const kitDecisions = (found: Map<string, string[]>): string[] =>
  itemsOf(found.get("Decisions made during the work") ?? [])
    .filter((item) => TO_CONFIRM.test(item))
    .map((item) => item.replace(TO_CONFIRM, "").trim())
    .filter(Boolean);

/**
 * REV-R4, R7: a review document's decisions to confirm, a kit report's (DIR-D23) and an old-form one's; and an
 * old-form document's Review time (its first line of text), null otherwise: a kit report's is in the task's state.
 */
export const reviewFacts = (source: string): { reviewTime: string | null; decisions: string[] } => {
  const found = sections(source);
  const reviewTime = (found.get("Review time") ?? []).map((line) => line.trim()).find(Boolean) ?? null;
  return { reviewTime, decisions: [...oldDecisions(found), ...kitDecisions(found)] };
};

/**
 * REV-R4, R7: the tasks waiting for review: done, with a pushed tip, less those known merged (merged: the branches
 * whose recorded tip the staging repo has in its main). Only that evidence hides one: the staging repo is as the last
 * bundle left it, so a branch pushed since then, which it hasn't seen, still waits (arbiter, REV-S2).
 */
export const waitingTasks = (tasks: TaskState[], { merged }: { merged: Set<string> }): TaskState[] =>
  tasks.filter((task) => task.state === "done" && task.tip !== null && !merged.has(task.branch));

export type Waiting = { branch: string; base: string | null; pushedAt: string | null };

const byPush = (a: Waiting, b: Waiting): number => {
  const left = a.pushedAt ?? "";
  const right = b.pushedAt ?? "";
  return left < right ? -1 : left > right ? 1 : a.branch < b.branch ? -1 : a.branch > b.branch ? 1 : 0;
};

/**
 * REV-R4: the order to review in: a base before the branches stacked on it, then the oldest push first. A base not
 * in the list (main, or a branch already merged) constrains nothing; a loop of bases (never written by the loop) is
 * broken by the push order.
 */
export const reviewOrder = <T extends Waiting>(waiting: T[]): T[] => {
  const names = new Set(waiting.map((entry) => entry.branch));
  const done = new Set<string>();
  const left = [...waiting].sort(byPush);
  const ordered: T[] = [];
  while (left.length) {
    const index = left.findIndex((entry) => !entry.base || !names.has(entry.base) || done.has(entry.base));
    const [next] = left.splice(index < 0 ? 0 : index, 1);
    ordered.push(next);
    done.add(next.branch);
  }
  return ordered;
};

/** REV-R7: the suggestions of suggestions.md: one per line of text (a leading `- ` or `* ` dropped), headings left out. */
export const suggestionLines = (source: string): string[] =>
  source
    .split("\n")
    .map((line) => line.replace(/\r$/, "").trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => line.replace(/^[-*][ \t]+/, ""));

/** REV-R7: the suggestions no earlier report listed; listed null (no list kept yet) lists them all. */
export const newSuggestions = (lines: string[], listed: string[] | null): string[] => {
  const before = new Set(listed ?? []);
  return [...new Set(lines)].filter((line) => !before.has(line));
};

/** line: a suggestion's own line, remembered once a report shows it (REV-R7). */
export type SettleEntry = { kind: "blocked" | "decision" | "suggestion" | "limit"; text: string; answerIn: string; line?: string };

const LIMIT_NAMES: Record<string, string> = { "five-hour": "5-hour window", week: "week", "weekly-pace": "weekly pace", subscription: "subscription", "no-data": "no quota data" };

const holdText = (hold: Record<string, unknown>): string => {
  if (hold.limit === "checks") return `the full checks hold the work: ${untrusted(hold.reason)}`;
  if (hold.limit === "disk") return `low disk space holds the work: ${untrusted(hold.reason)}`;
  const name = LIMIT_NAMES[text(hold.limit)] ?? untrusted(hold.limit);
  const used = Number.isFinite(hold.usedPercent) ? ` ${hold.usedPercent} % used` : "";
  const limit = Number.isFinite(hold.limitPercent) ? `, limit ${hold.limitPercent} %` : "";
  const frees = text(hold.freesAt) ? `, frees at ${untrusted(hold.freesAt)}` : "";
  return `quota holds the work: ${name}${used}${limit}${frees}`;
};

/**
 * REV-R7: one list of what waits for the user, in order: the blocked tasks and their question, the decisions to
 * confirm of the branches not merged, the new suggestions, the limits holding the work (status.json); each names the
 * file where the answer goes. Its texts are made harmless (REV-R8).
 */
export const settleList = ({
  blocked,
  decisions,
  suggestions,
  status,
}: {
  blocked: { branch: string; question: string; where?: string }[];
  decisions: { branch: string; decision: string; where?: string }[];
  suggestions: string[];
  status: unknown;
}): SettleEntry[] => {
  const gate = status && typeof status === "object" ? ((status as Record<string, unknown>).gate as Record<string, unknown> | undefined) : undefined;
  const holds = gate && gate.go === false && Array.isArray(gate.holds) ? gate.holds.filter((hold): hold is Record<string, unknown> => hold !== null && typeof hold === "object") : [];
  return [
    ...blocked.map((task): SettleEntry => ({ kind: "blocked", text: `${untrusted(task.branch)}: ${untrusted(task.question || "blocked, no question given", task.where)}`, answerIn: "roadmap.md" })),
    ...decisions.map((entry): SettleEntry => ({ kind: "decision", text: `${untrusted(entry.branch)}: ${untrusted(entry.decision, entry.where)}`, answerIn: "goals.md" })),
    ...suggestions.map((line): SettleEntry => ({ kind: "suggestion", text: untrusted(line, "suggestions.md"), answerIn: "roadmap.md", line })),
    ...holds.map((hold): SettleEntry => ({ kind: "limit", text: holdText(hold), answerIn: hold.limit === "disk" ? "the VM: free its disk space (no setting lifts this hold)" : "settings.json" })),
  ];
};

/** REV-R8: a list cut at LIST_MAX entries, the rest counted, and where they all are. */
export const capped = <T>(items: T[], render: (item: T) => string, where: string): string[] => [
  ...items.slice(0, LIST_MAX).map(render),
  ...(items.length > LIST_MAX ? [`- … +${items.length - LIST_MAX} more: see ${where}`] : []),
];

/** REV-R7: the suggestions a report shows (the first LIST_MAX entries of its list): those it remembers as listed. */
export const shownSuggestions = (settle: SettleEntry[]): string[] =>
  settle.slice(0, LIST_MAX).flatMap((entry) => (entry.kind === "suggestion" && entry.line !== undefined ? [entry.line] : []));

/** REV-R4: the copy's age at `now`, as a run by hand says it. */
export const copyAge = (copyAt: string | null, now: string): string => {
  if (!copyAt) return "age unknown";
  const minutes = Math.max(0, Math.floor((Date.parse(now) - Date.parse(copyAt)) / 60_000));
  if (!Number.isFinite(minutes)) return "age unknown";
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} hours ${minutes % 60} minutes old` : `${minutes} minutes old`;
};
