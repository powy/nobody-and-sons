import { test } from "node:test";
import assert from "node:assert/strict";
import { gateStatus, gateReport, parseStatus } from "./status.mjs";

test("DIR-R13: the status file's text as an object, empty when absent, not JSON or null", () => {
  assert.deepEqual(parseStatus('{"state":"ready"}'), { state: "ready" });
  for (const text of [undefined, "", "{half", "null"]) assert.deepEqual(parseStatus(text), {}, String(text));
});

const now = new Date("2026-12-09T01:00:00Z");
const quota = {
  status: "allowed",
  fiveHour: { usedPercent: 81, resetsAt: Date.parse("2026-12-09T03:00:00Z") / 1000 },
  week: { usedPercent: 30, resetsAt: Date.parse("2026-12-14T01:00:00Z") / 1000 },
  observedAt: new Date("2026-12-09T00:58:00Z"),
};
const holding = {
  go: false,
  holds: [{ limit: "five-hour", usedPercent: 81, limitPercent: 80, freesAt: new Date("2026-12-09T03:00:00Z") }],
  weeklyPacePercent: 36,
};

test("DIR-R13: the status file holds the state, the quota and the limit that holds the work back, and the step's time", () => {
  assert.deepEqual(gateStatus(holding, quota, now), {
    updatedAt: "2026-12-09T01:00:00.000Z",
    state: "waiting-for-quota",
    gate: {
      go: false,
      holds: [{ limit: "five-hour", usedPercent: 81, limitPercent: 80, freesAt: "2026-12-09T03:00:00.000Z" }],
    },
    quota: {
      observedAt: "2026-12-09T00:58:00.000Z",
      fiveHour: { usedPercent: 81, resetsAt: "2026-12-09T03:00:00.000Z" },
      week: { usedPercent: 30, resetsAt: "2026-12-14T01:00:00.000Z", pacePercent: 36 },
    },
  });
});

test("DIR-R13: going ahead is the state 'ready'; no data leaves the quota out", () => {
  const status = gateStatus({ go: false, holds: [{ limit: "no-data" }], weeklyPacePercent: undefined }, undefined, now);
  assert.equal(status.state, "waiting-for-quota");
  assert.equal(status.quota, null);
  const stale = gateStatus({ go: false, holds: [{ limit: "no-data" }], weeklyPacePercent: undefined }, quota, now);
  assert.equal(stale.quota.week.pacePercent, null, "the key stays, as null, when the pace is unknown");
  assert.equal(gateStatus({ go: true, holds: [], weeklyPacePercent: 36 }, quota, now).state, "ready");
});

test("DIR-R2: the report says go, or each limit that holds and when it frees", () => {
  assert.match(gateReport({ go: true, holds: [], weeklyPacePercent: 36 }, quota), /^go\b/m);
  const text = gateReport(holding, quota);
  assert.match(text, /^wait\b/m);
  assert.match(text, /5-hour window: 81 % used, limit 80 %, frees at 2026-12-09T03:00:00Z/);
  assert.match(gateReport({ go: false, holds: [{ limit: "no-data" }] }, undefined), /no quota data/);
});

test("DIR-R2: a 5-hour window not reported is said so in the report, never as 0 %", () => {
  const weekOnly = { ...quota, fiveHour: { usedPercent: 0, resetsAt: Date.parse("2026-12-09T00:58:00Z") / 1000, reported: false } };
  const text = gateReport({ go: true, holds: [], weeklyPacePercent: 36 }, weekOnly);
  assert.match(text, /5-hour window not reported/);
  assert.doesNotMatch(text, /5-hour window 0 %/);
});

test("DIR-R13, DIR-D22: the status file marks a 5-hour window not reported", () => {
  const weekOnly = { ...quota, fiveHour: { usedPercent: 0, resetsAt: Date.parse("2026-12-09T00:58:00Z") / 1000, reported: false } };
  assert.equal(gateStatus({ go: true, holds: [], weeklyPacePercent: 36 }, weekOnly, now).quota.fiveHour.reported, false);
  assert.equal("reported" in gateStatus({ go: true, holds: [], weeklyPacePercent: 36 }, quota, now).quota.fiveHour, false);
});

test("DIR-D22 (review): a week's use raised over the reported figure is said, in the report and the status file", () => {
  const raised = { ...quota, week: { ...quota.week, usedPercent: 7, reportedPercent: 0 } };
  assert.match(gateReport({ go: true, holds: [], weeklyPacePercent: 36 }, raised), /week 7 % \(reported 0 %, an earlier figure this week was higher\)/);
  assert.equal(gateStatus({ go: true, holds: [], weeklyPacePercent: 36 }, raised, now).quota.week.reportedPercent, 0);
  assert.equal("reportedPercent" in gateStatus({ go: true, holds: [], weeklyPacePercent: 36 }, quota, now).quota.week, false);
});
