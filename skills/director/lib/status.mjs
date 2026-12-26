// The gate's status file and report (spec docs/specs/DIR-director.md, DIR-R13, DIR-R2). Pure.

const iso = (date) => date.toISOString();
const isoSeconds = (epochSeconds) => new Date(epochSeconds * 1000).toISOString();
/** Times in the report: to the second, UTC, no milliseconds. */
const shortTime = (date) => `${date.toISOString().slice(0, 19)}Z`;

const holdForFile = (hold) => (hold.freesAt ? { ...hold, freesAt: iso(hold.freesAt) } : hold);

/** DIR-R13: the status file's text as an object: empty when absent (undefined), not JSON or `null`. */
export const parseStatus = (text) => {
  try {
    return JSON.parse(text ?? "{}") ?? {};
  } catch {
    return {};
  }
};

/** DIR-R13: the status file's content after one gate step. S2 adds the task states. */
export const gateStatus = (decision, quota, now) => ({
  updatedAt: iso(now),
  state: decision.go ? "ready" : "waiting-for-quota",
  gate: { go: decision.go, holds: decision.holds.map(holdForFile) },
  quota: quota
    ? {
        observedAt: iso(quota.observedAt),
        fiveHour: { usedPercent: quota.fiveHour.usedPercent, resetsAt: isoSeconds(quota.fiveHour.resetsAt), ...(quota.fiveHour.reported === false ? { reported: false } : {}) },
        week: {
          usedPercent: quota.week.usedPercent,
          ...(quota.week.reportedPercent === undefined ? {} : { reportedPercent: quota.week.reportedPercent }),
          resetsAt: isoSeconds(quota.week.resetsAt),
          pacePercent: decision.weeklyPacePercent ?? null,
        },
      }
    : null,
});

const LIMIT_NAMES = { "five-hour": "5-hour window", week: "week", "weekly-pace": "weekly pace" };
const round = (percent) => Math.round(percent * 100) / 100;

const holdLine = (hold) => {
  if (hold.limit === "no-data")
    return `- no quota data: no rate_limit_event from the last hour${hold.freesAt ? `; next probe allowed at ${shortTime(hold.freesAt)}` : ""}`;
  if (hold.limit === "subscription") return `- the subscription refuses (status ${hold.status}), until ${shortTime(hold.freesAt)}`;
  return `- ${LIMIT_NAMES[hold.limit]}: ${round(hold.usedPercent)} % used, limit ${round(hold.limitPercent)} %, frees at ${shortTime(hold.freesAt)}`;
};

/** DIR-R2: what director-gate prints: `go`, or `wait` and each limit that holds. */
export const gateReport = (decision, quota) => {
  const seen = quota
    ? `quota at ${shortTime(quota.observedAt)}: 5-hour window ${quota.fiveHour.reported === false ? "not reported" : `${round(quota.fiveHour.usedPercent)} %`}, week ${round(quota.week.usedPercent)} %${quota.week.reportedPercent === undefined ? "" : ` (reported ${round(quota.week.reportedPercent)} %, an earlier figure this week was higher)`}` +
      (decision.weeklyPacePercent === undefined ? "" : ` (pace ${round(decision.weeklyPacePercent)} %)`)
    : "quota: no data";
  return decision.go ? `go\n${seen}\n` : `wait\n${decision.holds.map(holdLine).join("\n")}\n${seen}\n`;
};
