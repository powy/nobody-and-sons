// The quota gate's decision (spec docs/specs/DIR-director.md, DIR-R2): may a new task start? Pure: the caller reads
// the sessions' output and the clock.

const HOUR_SECONDS = 3600;
const WEEK_SECONDS = 7 * 24 * HOUR_SECONDS;
/** DIR-R2: data older than this counts as no data (the gate probes first). */
const STALE_AFTER_SECONDS = HOUR_SECONDS;
/** Data dated further ahead than this is not trusted (a clock jump, a hand-written line): it counts as no data. */
const FUTURE_TOLERANCE_SECONDS = 60;

/** DIR-R2: quota data the gate may decide on: present, at most an hour old, not dated in the future. */
export const isFresh = (quota, now) => {
  if (!quota) return false;
  const ageSeconds = (now.getTime() - quota.observedAt.getTime()) / 1000;
  return ageSeconds <= STALE_AFTER_SECONDS && ageSeconds >= -FUTURE_TOLERANCE_SECONDS;
};

const isWindow = (window) =>
  typeof window === "object" && window !== null && Number.isFinite(window.utilization) && Number.isFinite(window.resetsAt);

/** One window of a rate_limit_event, in percent (DIR-Q1: utilization is 0–1, resetsAt epoch seconds); a window without its own status takes the event's. */
const toWindow = (window, eventStatus) => ({
  usedPercent: Math.round(window.utilization * 10000) / 100,
  resetsAt: window.resetsAt,
  status: typeof window.status === "string" ? window.status : eventStatus,
});

/** DIR-D22: a 5-hour window the event doesn't report: never a hold of its own (0 %, its reset at the event's time). */
const unreportedFiveHour = (observedAt, eventStatus) => ({ usedPercent: 0, resetsAt: Math.floor(observedAt.getTime() / 1000), status: eventStatus, reported: false });

/** A parsed event from one output line, or undefined (another type, a cut-off line, a window missing). */
const parseEventLine = (line, fallbackTime) => {
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  const info = parsed?.type === "rate_limit_event" ? parsed.rate_limit_info : undefined;
  const windows = info?.unifiedWindows;
  // DIR-D22: the weekly window is required; the 5-hour one may be absent (not reported, seen since 2026-12-08).
  if (!isWindow(windows?.seven_day) || (windows.five_hour != null && !isWindow(windows.five_hour))) return undefined;
  const writtenAt = typeof parsed.written_at === "string" ? new Date(parsed.written_at) : undefined;
  const status = typeof info.status === "string" ? info.status : "unknown";
  const observedAt = writtenAt && !Number.isNaN(writtenAt.getTime()) ? writtenAt : fallbackTime;
  return {
    status,
    fiveHour: windows.five_hour == null ? unreportedFiveHour(observedAt, status) : toWindow(windows.five_hour, status),
    week: toWindow(windows.seven_day, status),
    observedAt,
  };
};

/** A rate_limit_event line whose overall status is not an allowed one. */
const refusesUnread = (line) => {
  try {
    const parsed = JSON.parse(line);
    return parsed?.type === "rate_limit_event" && !ALLOWED_STATUSES.has(parsed.rate_limit_info?.status);
  } catch {
    return false;
  }
};

/**
 * DIR-R2: the last rate_limit_event of one session's stream-json output, or undefined. `fallbackTime` (the file's
 * last change) times an event written without `written_at`.
 */
export const lastRateLimitEvent = (text, fallbackTime) => {
  const lines = text.split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const found = parseEventLine(lines[index], fallbackTime);
    if (found) return found;
    // DIR-D22 (review): an event refusing work whose windows can't be read ends the search: an older one would let
    // work start against it. null: no data, and no older event either.
    if (refusesUnread(lines[index])) return null;
  }
  return undefined;
};

const wholeHoursSince = (weekStartSeconds, now) => Math.max(0, Math.floor((now.getTime() / 1000 - weekStartSeconds) / HOUR_SECONDS));

/** DIR-R2, DIR-Q8, DIR-D11: the weekly pace at `now`, counted in whole hours since the reset, capped by the weekly limit. */
export const weeklyPacePercent = (quotaSettings, weekResetsAt, now) => {
  const hours = wholeHoursSince(weekResetsAt - WEEK_SECONDS, now);
  return Math.min(quotaSettings.weekPercent, (quotaSettings.weeklyPacePercentPerDay * hours) / 24);
};

/** DIR-D11: the first whole hour at which the pace passes `usedPercent`; the weekly reset if it never does. */
const paceFreesAt = (quotaSettings, weekResetsAt, usedPercent) => {
  const weekStart = weekResetsAt - WEEK_SECONDS;
  const perHour = quotaSettings.weeklyPacePercentPerDay / 24;
  if (perHour <= 0 || usedPercent >= quotaSettings.weekPercent) return new Date(weekResetsAt * 1000);
  const hours = Math.floor(usedPercent / perHour) + 1;
  return new Date(Math.min(weekStart + hours * HOUR_SECONDS, weekResetsAt) * 1000);
};

/** DIR-R2: the subscription's own statuses that still let a session run; the user's limits decide then. */
export const ALLOWED_STATUSES = new Set(["allowed", "allowed_warning"]);

/** A window whose reset has passed starts again from zero. */
const current = (window, nowSeconds) => (window.resetsAt <= nowSeconds ? { ...window, usedPercent: 0 } : window);

/** The week's next reset: a reset already passed rolls forward by whole weeks (DIR-D11: the new week's pace). */
const nextWeekReset = (resetsAt, nowSeconds) =>
  resetsAt > nowSeconds ? resetsAt : resetsAt + Math.ceil((nowSeconds - resetsAt + 1) / WEEK_SECONDS) * WEEK_SECONDS;

const at = (epochSeconds) => new Date(epochSeconds * 1000);

/** DIR-R2: the subscription's own refusals: each refusing window until its reset; else the overall status. */
const subscriptionHolds = (quota, nowSeconds) => {
  // DIR-D22: an unreported window has no reset of its own: never a refusing window (the overall status covers it).
  const refusing = [quota.fiveHour, quota.week].filter((window) => window.reported !== false && !ALLOWED_STATUSES.has(window.status ?? "allowed") && window.resetsAt > nowSeconds);
  if (refusing.length > 0) return refusing.map((window) => ({ limit: "subscription", status: window.status, freesAt: at(window.resetsAt) }));
  // DIR-D22: with the 5-hour window not reported, an overall refusal lasts until the weekly reset.
  const until = quota.fiveHour.reported === false ? quota.week.resetsAt : quota.fiveHour.resetsAt;
  return !ALLOWED_STATUSES.has(quota.status) && until > nowSeconds ? [{ limit: "subscription", status: quota.status, freesAt: at(until) }] : [];
};

/**
 * DIR-D22 (review): the week's use never goes down within one week: the highest earlier figure for the same reset
 * counts (the reported one kept as `reportedPercent`). `earlier`: { usedPercent, resetsAt } seen before.
 */
export const withWeekFloor = (quota, earlier) => {
  if (!quota) return quota;
  const highest = Math.max(...earlier.filter((week) => week.resetsAt === quota.week.resetsAt && Number.isFinite(week.usedPercent)).map((week) => week.usedPercent));
  return highest > quota.week.usedPercent ? { ...quota, week: { ...quota.week, usedPercent: highest, reportedPercent: quota.week.usedPercent } } : quota;
};

/**
 * DIR-R2: { go, holds, weeklyPacePercent }. `holds` lists every limit that holds the work back, each with the time it
 * frees; no data, or data older than an hour, holds as "no-data" (until `nextProbeAt` when the caller may not probe
 * yet). A running task is never stopped by the gate.
 */
export const gateDecision = (settings, quota, now, { nextProbeAt } = {}) => {
  if (!isFresh(quota, now)) {
    return { go: false, holds: [{ limit: "no-data", ...(nextProbeAt ? { freesAt: nextProbeAt } : {}) }], weeklyPacePercent: undefined };
  }
  const nowSeconds = now.getTime() / 1000;
  const limits = settings.quota;
  const fiveHour = current(quota.fiveHour, nowSeconds);
  const week = current(quota.week, nowSeconds);
  const weekResetsAt = nextWeekReset(quota.week.resetsAt, nowSeconds);
  const pace = weeklyPacePercent(limits, weekResetsAt, now);
  const holds = [
    ...subscriptionHolds(quota, nowSeconds),
    ...(fiveHour.usedPercent >= limits.fiveHourPercent
      ? [{ limit: "five-hour", usedPercent: fiveHour.usedPercent, limitPercent: limits.fiveHourPercent, freesAt: at(fiveHour.resetsAt) }]
      : []),
    ...(week.usedPercent >= limits.weekPercent
      ? [{ limit: "week", usedPercent: week.usedPercent, limitPercent: limits.weekPercent, freesAt: at(weekResetsAt) }]
      : []),
    // The pace capped at the weekly limit is the weekly limit itself: named once, as "week".
    ...(week.usedPercent >= pace && pace < limits.weekPercent
      ? [{ limit: "weekly-pace", usedPercent: week.usedPercent, limitPercent: pace, freesAt: paceFreesAt(limits, weekResetsAt, week.usedPercent) }]
      : []),
  ];
  return { go: holds.length === 0, holds, weeklyPacePercent: pace };
};

/**
 * DIR-R11: the status of the last rate_limit_event of a session's output (`allowed`, or the subscription's refusal),
 * whatever windows it carries; undefined without one. A refused session waits for the reset instead of failing.
 */
export const lastRateLimitStatus = (text) =>
  text
    .split("\n")
    .map((line) => {
      try {
        const parsed = JSON.parse(line);
        return parsed?.type === "rate_limit_event" ? parsed.rate_limit_info?.status : undefined;
      } catch {
        return undefined;
      }
    })
    .filter((status) => typeof status === "string")
    .at(-1);
