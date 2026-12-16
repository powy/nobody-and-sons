import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS } from "./settings.mjs";
import { gateDecision, lastRateLimitEvent, weeklyPacePercent, withWeekFloor } from "./quota.mjs";

// The gate's arithmetic is checked with fixed limits, whatever the defaults become (DIR-D2 changed them on 2026-12-16).
const SETTINGS = { ...DEFAULT_SETTINGS, quota: { fiveHourPercent: 80, weekPercent: 80, weeklyPacePercentPerDay: 18 } };

const HOUR = 3600;
const DAY = 24 * HOUR;
// A week that started on Monday 2026-12-07 01:00 UTC.
const weekStart = Date.UTC(2026, 11, 7, 1) / 1000;
const weekReset = weekStart + 7 * DAY;
const at = (seconds) => new Date(seconds * 1000);

const event = (over = {}) => ({
  status: "allowed",
  fiveHour: { usedPercent: 10, resetsAt: weekStart + 2 * DAY + 3 * HOUR },
  week: { usedPercent: 20, resetsAt: weekReset },
  observedAt: at(weekStart + 2 * DAY),
  ...over,
});

const line = (info, writtenAt) =>
  JSON.stringify({ type: "rate_limit_event", rate_limit_info: info, session_id: "s", ...(writtenAt ? { written_at: writtenAt } : {}) });

const info = (five, seven, status = "allowed") => ({
  status,
  resetsAt: 1796682000,
  rateLimitType: "five_hour",
  unifiedWindows: {
    five_hour: { utilization: five, resetsAt: 1796682000, status },
    seven_day: { utilization: seven, resetsAt: 1796673600, status: "allowed" },
  },
});

test("DIR-R2: the last rate_limit_event of a session's stream-json output is read, with its time", () => {
  const text = [
    JSON.stringify({ type: "system", subtype: "init" }),
    line(info(0.05, 0.4), "2026-12-07T18:00:00.000Z"),
    JSON.stringify({ type: "assistant", message: {} }),
    line(info(0.08, 0.43), "2026-12-07T18:58:32.395Z"),
    JSON.stringify({ type: "result", subtype: "success" }),
    "",
  ].join("\n");
  const found = lastRateLimitEvent(text, new Date("2026-12-07T19:30:00Z"));
  assert.deepEqual(found, {
    status: "allowed",
    fiveHour: { usedPercent: 8, resetsAt: 1796682000, status: "allowed" },
    week: { usedPercent: 43, resetsAt: 1796673600, status: "allowed" },
    observedAt: new Date("2026-12-07T18:58:32.395Z"),
  });
});

test("DIR-R2: without written_at, the event takes the time given (the file's last change)", () => {
  const found = lastRateLimitEvent(line(info(0.1, 0.2)), new Date("2026-12-07T19:30:00Z"));
  assert.deepEqual(found.observedAt, new Date("2026-12-07T19:30:00Z"));
});

test("DIR-R2: no event, a cut-off line or an event without both windows gives nothing", () => {
  assert.equal(lastRateLimitEvent("", new Date()), undefined);
  assert.equal(lastRateLimitEvent('{"type":"rate_limit_event","rate_li', new Date()), undefined);
  const partial = { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.1, resetsAt: 1 } } };
  assert.equal(lastRateLimitEvent(line(partial), new Date()), undefined);
});

test("DIR-R2, DIR-Q8: the weekly pace is 18 % per whole hour-counted day since the reset, never above the weekly limit", () => {
  const quota = SETTINGS.quota;
  assert.equal(weeklyPacePercent(quota, weekReset, at(weekStart)), 0);
  assert.equal(weeklyPacePercent(quota, weekReset, at(weekStart + DAY)), 18);
  assert.equal(weeklyPacePercent(quota, weekReset, at(weekStart + 2 * DAY)), 36);
  assert.equal(weeklyPacePercent(quota, weekReset, at(weekStart + DAY + 12 * HOUR)), 27);
  // Counted hour by hour: 59 minutes into an hour count as the hour before.
  assert.equal(weeklyPacePercent(quota, weekReset, at(weekStart + 2 * HOUR + 59 * 60)), 1.5);
  assert.equal(weeklyPacePercent(quota, weekReset, at(weekStart + 6 * DAY)), 80);
});

test("DIR-R2: under every limit, the gate says go", () => {
  const decision = gateDecision(SETTINGS, event(), at(weekStart + 2 * DAY));
  assert.equal(decision.go, true);
  assert.deepEqual(decision.holds, []);
  assert.equal(decision.weeklyPacePercent, 36);
});

test("DIR-R2: the 5-hour window at or above its limit holds, until its reset", () => {
  const quotaEvent = event({ fiveHour: { usedPercent: 80, resetsAt: weekStart + 2 * DAY + 3 * HOUR } });
  const decision = gateDecision(SETTINGS, quotaEvent, at(weekStart + 2 * DAY));
  assert.equal(decision.go, false);
  assert.deepEqual(decision.holds, [{ limit: "five-hour", usedPercent: 80, limitPercent: 80, freesAt: at(weekStart + 2 * DAY + 3 * HOUR) }]);
});

test("DIR-R2: the weekly limit holds until the weekly reset", () => {
  const quotaEvent = event({ week: { usedPercent: 85, resetsAt: weekReset }, observedAt: at(weekStart + 6 * DAY + 2 * HOUR) });
  const decision = gateDecision(SETTINGS, quotaEvent, at(weekStart + 6 * DAY + 2 * HOUR));
  assert.equal(decision.go, false);
  assert.deepEqual(decision.holds.map((hold) => hold.limit), ["week"]);
  assert.deepEqual(decision.holds[0].freesAt, at(weekReset));
});

test("DIR-R2: ahead of the weekly pace holds until the pace catches up, on a whole hour", () => {
  // Day 2 + 0 h: pace 36 %; 40 % used → the pace reaches 40.5 % at 54 h.
  const quotaEvent = event({ week: { usedPercent: 40, resetsAt: weekReset } });
  const decision = gateDecision(SETTINGS, quotaEvent, at(weekStart + 2 * DAY));
  assert.equal(decision.go, false);
  assert.deepEqual(decision.holds, [{ limit: "weekly-pace", usedPercent: 40, limitPercent: 36, freesAt: at(weekStart + 54 * HOUR) }]);
});

test("DIR-R2: right after the weekly reset the pace is 0 %: any use holds the work until the next hours", () => {
  const quotaEvent = event({ week: { usedPercent: 0.5, resetsAt: weekReset }, observedAt: at(weekStart + 10 * 60) });
  const decision = gateDecision(SETTINGS, quotaEvent, at(weekStart + 10 * 60));
  assert.equal(decision.go, false);
  assert.deepEqual(decision.holds[0].freesAt, at(weekStart + HOUR));
});

test("DIR-R2: a window the subscription already refuses holds, whatever its numbers", () => {
  const decision = gateDecision(SETTINGS, event({ status: "rejected" }), at(weekStart + 2 * DAY));
  assert.equal(decision.go, false);
  assert.equal(decision.holds[0].limit, "subscription");
});

test("DIR-R2: several limits holding are all named", () => {
  const quotaEvent = event({ fiveHour: { usedPercent: 95, resetsAt: weekStart + 2 * DAY + HOUR }, week: { usedPercent: 90, resetsAt: weekReset } });
  const decision = gateDecision(SETTINGS, quotaEvent, at(weekStart + 2 * DAY));
  assert.deepEqual(decision.holds.map((hold) => hold.limit), ["five-hour", "week", "weekly-pace"]);
  // Used at or over the weekly limit, the pace never catches up: it frees at the weekly reset.
  assert.deepEqual(decision.holds[2].freesAt, at(weekReset));
});

test("DIR-R2: a warning from the subscription is still allowed: the user's limits decide", () => {
  const decision = gateDecision(SETTINGS, event({ status: "allowed_warning" }), at(weekStart + 2 * DAY));
  assert.equal(decision.go, true);
});

test("DIR-R2: utilization is turned into a percentage rounded to two decimals", () => {
  const found = lastRateLimitEvent(line(info(0.57, 0.123456)), new Date());
  assert.equal(found.fiveHour.usedPercent, 57);
  assert.equal(found.week.usedPercent, 12.35);
});

test("DIR-R2, DIR-D11: data from before a weekly reset counts the new week from zero, at the new week's pace", () => {
  const reset = weekStart + 2 * DAY - 60;
  const quotaEvent = event({ week: { usedPercent: 79, resetsAt: reset }, observedAt: at(weekStart + 2 * DAY - 120) });
  const decision = gateDecision(SETTINGS, quotaEvent, at(weekStart + 2 * DAY));
  assert.equal(decision.go, false);
  assert.deepEqual(decision.holds, [{ limit: "weekly-pace", usedPercent: 0, limitPercent: 0, freesAt: at(reset + HOUR) }]);
  assert.equal(decision.weeklyPacePercent, 0);
});

test("DIR-R2: a refusing weekly window holds until the weekly reset, not the 5-hour one", () => {
  const quotaEvent = event({ week: { usedPercent: 50, resetsAt: weekReset, status: "rejected" }, observedAt: at(weekStart + 4 * DAY) });
  const decision = gateDecision(SETTINGS, quotaEvent, at(weekStart + 4 * DAY));
  assert.deepEqual(decision.holds[0], { limit: "subscription", status: "rejected", freesAt: at(weekReset) });
});

test("DIR-R2: a window without its own status takes the event's", () => {
  const bare = { status: "rejected", unifiedWindows: { five_hour: { utilization: 0.1, resetsAt: 2e9 }, seven_day: { utilization: 0.1, resetsAt: 2e9 } } };
  const found = lastRateLimitEvent(line(bare), new Date());
  assert.equal(found.fiveHour.status, "rejected");
  assert.equal(found.week.status, "rejected");
});

test("DIR-R2: an event dated more than a minute ahead counts as no data", () => {
  const decision = gateDecision(SETTINGS, event({ observedAt: at(weekStart + 2 * DAY + 120) }), at(weekStart + 2 * DAY));
  assert.equal(decision.holds[0].limit, "no-data");
});

test("DIR-R2, DIR-D12: no data while a probe may not run yet holds until the next probe is allowed", () => {
  const nextProbeAt = at(weekStart + 2 * DAY + 600);
  const decision = gateDecision(SETTINGS, undefined, at(weekStart + 2 * DAY), { nextProbeAt });
  assert.deepEqual(decision.holds, [{ limit: "no-data", freesAt: nextProbeAt }]);
});

test("DIR-R2, DIR-D11: in the first hour after the weekly reset the pace is 0 %: even 0 % used holds (below the pace)", () => {
  const quotaEvent = event({ week: { usedPercent: 0, resetsAt: weekReset }, observedAt: at(weekStart + 30 * 60) });
  const decision = gateDecision(SETTINGS, quotaEvent, at(weekStart + 30 * 60));
  assert.equal(decision.go, false);
  assert.deepEqual(decision.holds[0].freesAt, at(weekStart + HOUR));
});

test("DIR-R2: no data, or data older than an hour, counts as over the limit", () => {
  const none = gateDecision(SETTINGS, undefined, at(weekStart + 2 * DAY));
  assert.equal(none.go, false);
  assert.equal(none.holds[0].limit, "no-data");
  const stale = gateDecision(SETTINGS, event({ observedAt: at(weekStart + 2 * DAY - HOUR - 1) }), at(weekStart + 2 * DAY));
  assert.equal(stale.go, false);
  assert.equal(stale.holds[0].limit, "no-data");
});

test("DIR-R2: a window whose reset has passed counts from zero: its old numbers are history", () => {
  const quotaEvent = event({ fiveHour: { usedPercent: 95, resetsAt: weekStart + 2 * DAY - 60 } });
  const decision = gateDecision(SETTINGS, quotaEvent, at(weekStart + 2 * DAY));
  assert.equal(decision.go, true);
});

// Seen since 2026-12-08 06:05 UTC: the event carries the weekly window alone, though a 5-hour window was still open
// (05:02's event gave it until 08:30): the 5-hour window is not reported.
const weekOnly = (seven, status = "allowed") => ({
  status,
  resetsAt: 1797278400,
  rateLimitType: "seven_day",
  unifiedWindows: { seven_day: { utilization: seven, resetsAt: 1797278400, status } },
});

test("DIR-R2: an event with the weekly window alone is read: the 5-hour window marked not reported (0 %, its reset passed)", () => {
  const found = lastRateLimitEvent(line(weekOnly(0.07), "2026-12-08T06:23:05.895Z"), new Date());
  assert.deepEqual(found, {
    status: "allowed",
    fiveHour: { usedPercent: 0, resetsAt: Math.floor(Date.parse("2026-12-08T06:23:05.895Z") / 1000), status: "allowed", reported: false },
    week: { usedPercent: 7, resetsAt: 1797278400, status: "allowed" },
    observedAt: new Date("2026-12-08T06:23:05.895Z"),
  });
});

test("DIR-R2: with the 5-hour window not reported, the weekly limits still decide", () => {
  const now = new Date("2026-12-08T06:30:00Z");
  const read = (seven, status) => lastRateLimitEvent(line(weekOnly(seven, status), "2026-12-08T06:23:05.895Z"), now);
  const settings = { ...SETTINGS, quota: { ...SETTINGS.quota, weeklyPacePercentPerDay: 100 } };
  assert.equal(gateDecision(settings, read(0.1), now).go, true);
  assert.ok(gateDecision(settings, read(0.85), now).holds.some((hold) => hold.limit === "week"));
  const refused = gateDecision(settings, read(0.1, "rejected"), now);
  assert.deepEqual(refused.holds, [{ limit: "subscription", status: "rejected", freesAt: new Date(1797278400 * 1000) }]);
});

test("DIR-R2: an event with the 5-hour window alone still gives nothing (the week can't be judged)", () => {
  const fiveOnly = { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.1, resetsAt: 1796718600 } } };
  assert.equal(lastRateLimitEvent(line(fiveOnly, "2026-12-08T06:23:05.895Z"), new Date()), undefined);
});

test("DIR-R2: with the 5-hour window not reported, a refusing overall status holds until the weekly reset", () => {
  const now = new Date("2026-12-08T06:30:00Z");
  const info = { ...weekOnly(0.1), status: "rejected" };
  const decision = gateDecision(SETTINGS, lastRateLimitEvent(line(info, "2026-12-08T06:23:05.895Z"), now), now);
  assert.equal(decision.go, false);
  assert.deepEqual(decision.holds.filter((hold) => hold.limit === "subscription"), [{ limit: "subscription", status: "rejected", freesAt: new Date(1797278400 * 1000) }]);
});

test("DIR-R2: a week-only event without written_at takes the file's time, and the newest event wins over an older full one", () => {
  const fileTime = new Date("2026-12-08T06:25:00Z");
  const text = [line(info(0.3, 0.2), "2026-12-08T05:00:00.000Z"), line(weekOnly(0.07))].join("\n");
  const found = lastRateLimitEvent(text, fileTime);
  assert.deepEqual(found.observedAt, fileTime);
  assert.equal(found.fiveHour.reported, false);
  assert.ok(found.fiveHour.resetsAt <= fileTime.getTime() / 1000);
});

test("DIR-D22 (review): the week's use never goes down within one week: the highest earlier figure for the same reset counts", () => {
  const now = new Date("2026-12-08T06:30:00Z");
  const quota = lastRateLimitEvent(line(weekOnly(0), "2026-12-08T06:23:05.895Z"), now);
  const raised = withWeekFloor(quota, [{ usedPercent: 7, resetsAt: 1797278400 }, { usedPercent: 6, resetsAt: 1797278400 }, { usedPercent: 50, resetsAt: 1796673600 }]);
  assert.deepEqual(raised.week, { usedPercent: 7, resetsAt: 1797278400, status: "allowed", reportedPercent: 0 });
  assert.deepEqual(withWeekFloor(quota, [{ usedPercent: 50, resetsAt: 1796673600 }]), quota, "another week's figure is history");
  const higher = lastRateLimitEvent(line(weekOnly(0.2), "2026-12-08T06:23:05.895Z"), now);
  assert.deepEqual(withWeekFloor(higher, [{ usedPercent: 7, resetsAt: 1797278400 }]), higher, "a higher figure stands");
  assert.equal(withWeekFloor(undefined, [{ usedPercent: 7, resetsAt: 1797278400 }]), undefined);
});

test("DIR-D22 (review): a raised week's use is what the limits judge", () => {
  const now = new Date("2026-12-08T06:30:00Z");
  const quota = withWeekFloor(lastRateLimitEvent(line(weekOnly(0), "2026-12-08T06:23:05.895Z"), now), [{ usedPercent: 85, resetsAt: 1797278400 }]);
  assert.ok(gateDecision(SETTINGS, quota, now).holds.some((hold) => hold.limit === "week" && hold.usedPercent === 85));
});

test("DIR-D22 (review): the newest event refusing work, unreadable for its windows, ends the search: no older event lets work start", () => {
  const fiveOnlyRefusing = { status: "rejected", rateLimitType: "five_hour", unifiedWindows: { five_hour: { utilization: 1, resetsAt: 1796718600 } } };
  const text = [line(weekOnly(0.1), "2026-12-08T06:20:00.000Z"), line(fiveOnlyRefusing, "2026-12-08T06:25:00.000Z")].join("\n");
  assert.equal(lastRateLimitEvent(text, new Date()), null);
  const allowedFiveOnly = { ...fiveOnlyRefusing, status: "allowed" };
  const older = [line(weekOnly(0.1), "2026-12-08T06:20:00.000Z"), line(allowedFiveOnly, "2026-12-08T06:25:00.000Z")].join("\n");
  assert.equal(lastRateLimitEvent(older, new Date()).week.usedPercent, 10, "an allowed unreadable event hides nothing");
});

test("DIR-D22 (review): five_hour: null is read like a missing window", () => {
  const info = { ...weekOnly(0.07), unifiedWindows: { five_hour: null, seven_day: { utilization: 0.07, resetsAt: 1797278400, status: "allowed" } } };
  assert.equal(lastRateLimitEvent(line(info, "2026-12-08T06:23:05.895Z"), new Date()).fiveHour.reported, false);
});

test("DIR-D22 (review): an unreported 5-hour window never makes a refusal free early, even for an event dated slightly ahead", () => {
  const now = new Date("2026-12-08T06:30:00Z");
  const info = { ...weekOnly(0.01), status: "rejected", unifiedWindows: { seven_day: { utilization: 0.01, resetsAt: 1797278400, status: "allowed" } } };
  const quota = lastRateLimitEvent(line(info, "2026-12-08T06:30:30.000Z"), now);
  const holds = gateDecision(SETTINGS, quota, now).holds.filter((hold) => hold.limit === "subscription");
  assert.deepEqual(holds, [{ limit: "subscription", status: "rejected", freesAt: new Date(1797278400 * 1000) }]);
});

test("DIR-R11: a session's last rate_limit_event status is read whatever windows it carries", async () => {
  const { lastRateLimitStatus } = await import("./quota.mjs");
  const refusal = JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected", unifiedWindows: { five_hour: { utilization: 1 } } } });
  const allowed = JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed" } });
  assert.equal(lastRateLimitStatus(`${allowed}\nnot json\n${refusal}\n`), "rejected");
  assert.equal(lastRateLimitStatus(`${refusal}\n${allowed}\n`), "allowed");
  assert.equal(lastRateLimitStatus('{"type":"result"}\n'), undefined);
});

test("DIR-R2, DIR-R11 (review): the subscription's allowed statuses are one set, warnings included", async () => {
  const { ALLOWED_STATUSES } = await import("./quota.mjs");
  assert.deepEqual([...ALLOWED_STATUSES].sort(), ["allowed", "allowed_warning"]);
});
