// The quota gate's decision (spec docs/specs/DIR-director.md, DIR-R2): may a new task start? Pure: the caller reads
// the sessions' output and the clock.

const HOUR_SECONDS = 3600;
const WEEK_SECONDS = 7 * 24 * HOUR_SECONDS;
/** DIR-R2: data older than this counts as no data (the gate probes first). */
export const STALE_AFTER_SECONDS = HOUR_SECONDS;

const isWindow = (window) =>
  typeof window === "object" && window !== null && Number.isFinite(window.utilization) && Number.isFinite(window.resetsAt);

/** One window of a rate_limit_event, in percent (DIR-Q1: utilization is 0–1, resetsAt epoch seconds). */
const toWindow = (window) => ({ usedPercent: Math.round(window.utilization * 10000) / 100, resetsAt: window.resetsAt });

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
  if (!isWindow(windows?.five_hour) || !isWindow(windows?.seven_day)) return undefined;
  const writtenAt = typeof parsed.written_at === "string" ? new Date(parsed.written_at) : undefined;
  return {
    status: typeof info.status === "string" ? info.status : "unknown",
    fiveHour: toWindow(windows.five_hour),
    week: toWindow(windows.seven_day),
    observedAt: writtenAt && !Number.isNaN(writtenAt.getTime()) ? writtenAt : fallbackTime,
  };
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
const ALLOWED_STATUSES = new Set(["allowed", "allowed_warning"]);

/** A window whose reset has passed starts again from zero. */
const current = (window, nowSeconds) => (window.resetsAt <= nowSeconds ? { ...window, usedPercent: 0 } : window);

/**
 * DIR-R2: { go, holds, weeklyPacePercent }. `holds` lists every limit that holds the work back, each with the time it
 * frees; no data, or data older than an hour, holds as "no-data". A running task is never stopped by the gate.
 */
export const gateDecision = (settings, quota, now) => {
  const nowSeconds = now.getTime() / 1000;
  if (!quota || nowSeconds - quota.observedAt.getTime() / 1000 > STALE_AFTER_SECONDS) {
    return { go: false, holds: [{ limit: "no-data" }], weeklyPacePercent: undefined };
  }
  const limits = settings.quota;
  const fiveHour = current(quota.fiveHour, nowSeconds);
  const week = current(quota.week, nowSeconds);
  const pace = weeklyPacePercent(limits, quota.week.resetsAt, now);
  const fiveHourExpired = quota.fiveHour.resetsAt <= nowSeconds;
  const holds = [
    ...(!ALLOWED_STATUSES.has(quota.status) && !fiveHourExpired ? [{ limit: "subscription", status: quota.status, freesAt: new Date(quota.fiveHour.resetsAt * 1000) }] : []),
    ...(fiveHour.usedPercent >= limits.fiveHourPercent
      ? [{ limit: "five-hour", usedPercent: fiveHour.usedPercent, limitPercent: limits.fiveHourPercent, freesAt: new Date(fiveHour.resetsAt * 1000) }]
      : []),
    ...(week.usedPercent >= limits.weekPercent
      ? [{ limit: "week", usedPercent: week.usedPercent, limitPercent: limits.weekPercent, freesAt: new Date(week.resetsAt * 1000) }]
      : []),
    // The pace capped at the weekly limit is the weekly limit itself: named once, as "week".
    ...(week.usedPercent >= pace && pace < limits.weekPercent
      ? [{ limit: "weekly-pace", usedPercent: week.usedPercent, limitPercent: pace, freesAt: paceFreesAt(limits, quota.week.resetsAt, week.usedPercent) }]
      : []),
  ];
  return { go: holds.length === 0, holds, weeklyPacePercent: pace };
};
