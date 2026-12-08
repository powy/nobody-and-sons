import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, parseSettings } from "./settings.mjs";

test("DIR-R1: no settings file takes every default", () => {
  assert.deepEqual(parseSettings(undefined), { ok: true, settings: DEFAULT_SETTINGS });
  assert.deepEqual(DEFAULT_SETTINGS, {
    quota: { fiveHourPercent: 80, weekPercent: 80, weeklyPacePercentPerDay: 18 },
    maxConcurrentTasks: 1,
    keepGoing: false,
    unreviewedLimit: 20,
  });
});

test("DIR-R1: a missing key takes its default; the keys given are kept", () => {
  const parsed = parseSettings(JSON.stringify({ quota: { fiveHourPercent: 50 }, keepGoing: true }));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.settings, {
    quota: { fiveHourPercent: 50, weekPercent: 80, weeklyPacePercentPerDay: 18 },
    maxConcurrentTasks: 1,
    keepGoing: true,
    unreviewedLimit: 20,
  });
});

test("DIR-R1: invalid JSON is refused with a reason", () => {
  const parsed = parseSettings("{ not json");
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /JSON/);
});

test("DIR-R1: invalid values are refused, naming the key", () => {
  const cases = [
    [{ quota: { fiveHourPercent: 120 } }, /quota\.fiveHourPercent/],
    [{ quota: { weekPercent: -1 } }, /quota\.weekPercent/],
    [{ quota: { weeklyPacePercentPerDay: "18" } }, /quota\.weeklyPacePercentPerDay/],
    [{ quota: 3 }, /quota/],
    [{ maxConcurrentTasks: 0 }, /maxConcurrentTasks/],
    [{ maxConcurrentTasks: 1.5 }, /maxConcurrentTasks/],
    [{ keepGoing: "yes" }, /keepGoing/],
    [{ unreviewedLimit: -3 }, /unreviewedLimit/],
    [[], /object/],
  ];
  for (const [value, reason] of cases) {
    const parsed = parseSettings(JSON.stringify(value));
    assert.equal(parsed.ok, false, JSON.stringify(value));
    assert.match(parsed.error, reason);
  }
});

test("DIR-R1: an unknown key is refused, so a typo never silently takes a default", () => {
  const parsed = parseSettings(JSON.stringify({ quota: { fiveHour: 50 } }));
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /quota\.fiveHour\b/);
});

test("DIR-R1, DIR-D9: keys every JavaScript object inherits are unknown keys too", () => {
  for (const text of ['{"toString": 1}', '{"quota": {"constructor": 1}}', '{"__proto__": 1}']) {
    const parsed = parseSettings(text);
    assert.equal(parsed.ok, false, text);
    assert.match(parsed.error, /unknown key/);
  }
});

test("DIR-R1: every key at fault is named at once", () => {
  const parsed = parseSettings(JSON.stringify({ keepGoing: 1, quota: { weekPercent: 101 } }));
  assert.match(parsed.error, /keepGoing/);
  assert.match(parsed.error, /quota\.weekPercent/);
});
