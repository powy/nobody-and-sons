import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, parseSettings } from "./settings.mjs";
import { claudeFlags } from "./settings.mjs";

test("DIR-R1: no settings file takes every default", () => {
  assert.deepEqual(parseSettings(undefined), { ok: true, settings: DEFAULT_SETTINGS });
  assert.deepEqual(DEFAULT_SETTINGS, {
    quota: { fiveHourPercent: 80, weekPercent: 90, weeklyPacePercentPerDay: 14 },
    maxConcurrentTasks: 1,
    keepGoing: false,
    unreviewedLimit: 20,
    taskHours: 3,
    maxAttempts: 2,
    checkCommand: null,
    fullCheckCommand: null,
    reuseFullCheck: true,
    fullCheckRuns: 2,
    suiteCommand: null,
    suiteWhen: "stack",
    suiteHours: 2,
    suiteCorrections: 2,
    generalReviewCommand: null,
    directorModel: "opus",
    directorEffort: "high",
    taskModel: "sonnet",
    taskEffort: "medium",
    upkeepModel: "sonnet",
    upkeepEffort: "medium",
    upkeepSmallFiles: 3,
    upkeepSmallLines: 60,
    upkeepSmallMinutes: 5,
    upkeepSmallModel: null,
    upkeepSmallEffort: "low",
    slicesPerTurn: 4,
    correctionsInterrupt: true,
  });
});

test("DIR-R1: a missing key takes its default; the keys given are kept", () => {
  const parsed = parseSettings(JSON.stringify({ quota: { fiveHourPercent: 50 }, keepGoing: true }));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.settings, {
    quota: { fiveHourPercent: 50, weekPercent: 90, weeklyPacePercentPerDay: 14 },
    maxConcurrentTasks: 1,
    keepGoing: true,
    unreviewedLimit: 20,
    taskHours: 3,
    maxAttempts: 2,
    checkCommand: null,
    fullCheckCommand: null,
    reuseFullCheck: true,
    fullCheckRuns: 2,
    suiteCommand: null,
    suiteWhen: "stack",
    suiteHours: 2,
    suiteCorrections: 2,
    generalReviewCommand: null,
    directorModel: "opus",
    directorEffort: "high",
    taskModel: "sonnet",
    taskEffort: "medium",
    upkeepModel: "sonnet",
    upkeepEffort: "medium",
    upkeepSmallFiles: 3,
    upkeepSmallLines: 60,
    upkeepSmallMinutes: 5,
    upkeepSmallModel: null,
    upkeepSmallEffort: "low",
    slicesPerTurn: 4,
    correctionsInterrupt: true,
  });
});

test("CUT-R6: the general review's command is kept as given, null included", () => {
  for (const generalReviewCommand of ["bash ~/bin/other-review.sh", null]) {
    assert.equal(parseSettings(JSON.stringify({ generalReviewCommand })).settings?.generalReviewCommand, generalReviewCommand);
  }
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
    [{ generalReviewCommand: "  " }, /generalReviewCommand must be a shell command, or null/],
    [{ generalReviewCommand: true }, /generalReviewCommand must be a shell command, or null/],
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

test("DIR-R11 (S2a): taskHours, maxAttempts and checkCommand, with their defaults", () => {
  assert.deepEqual(
    [DEFAULT_SETTINGS.taskHours, DEFAULT_SETTINGS.maxAttempts, DEFAULT_SETTINGS.checkCommand],
    [3, 2, null],
  );
  const { settings } = parseSettings(JSON.stringify({ taskHours: 1.5, maxAttempts: 3, checkCommand: "node --test" }));
  assert.deepEqual([settings.taskHours, settings.maxAttempts, settings.checkCommand], [1.5, 3, "node --test"]);
  for (const [key, value] of [["taskHours", 0], ["taskHours", "3"], ["maxAttempts", 0], ["maxAttempts", 1.5], ["checkCommand", ""], ["checkCommand", 3]]) {
    const result = parseSettings(JSON.stringify({ [key]: value }));
    assert.equal(result.ok, false, `${key}: ${value}`);
    assert.match(result.error, new RegExp(key));
  }
  assert.equal(parseSettings(JSON.stringify({ checkCommand: null })).settings.checkCommand, null);
});

test("AGC-R9: each role's model and effort, as settings.json gives them (aliases and full names)", () => {
  const { settings } = parseSettings(JSON.stringify({ directorModel: "fable", directorEffort: "xhigh", taskModel: "claude-sonnet-5-5", taskEffort: "low" }));
  assert.deepEqual([settings.directorModel, settings.directorEffort, settings.taskModel, settings.taskEffort], ["fable", "xhigh", "claude-sonnet-5-5", "low"]);
  for (const effort of ["low", "medium", "high", "xhigh", "max"]) assert.equal(parseSettings(JSON.stringify({ taskEffort: effort })).ok, true, effort);
  assert.equal(parseSettings(JSON.stringify({ directorModel: "claude-opus-5-5[1m]" })).ok, true, "a full name, with its context suffix");
});

test("AGC-R9: a model or effort the claude command line could misread is refused, naming the key (DIR-D9)", () => {
  for (const [key, value] of [["directorModel", ""], ["directorModel", "opus; rm -rf ~"], ["directorModel", "-p"], ["directorModel", "opus'x"], ["taskModel", "son net"], ["taskModel", 3], ["directorEffort", "huge"], ["taskEffort", "Medium"], ["taskEffort", null]]) {
    const result = parseSettings(JSON.stringify({ [key]: value }));
    assert.equal(result.ok, false, `${key}: ${value}`);
    assert.match(result.error, new RegExp(key));
  }
});

test("AGC-R9: claudeFlags gives --model and --effort for a role, in that order", () => {
  assert.deepEqual(claudeFlags(DEFAULT_SETTINGS, "director"), ["--model", "opus", "--effort", "high"]);
  assert.deepEqual(claudeFlags(DEFAULT_SETTINGS, "task"), ["--model", "sonnet", "--effort", "medium"]);
  assert.throws(() => claudeFlags(DEFAULT_SETTINGS, "reviewer"), /role/);
});

test("FLW-R5, FLW-Q5: the upkeep role's model and effort, sonnet and medium by default, checked as the others", () => {
  assert.deepEqual(claudeFlags(DEFAULT_SETTINGS, "upkeep"), ["--model", "sonnet", "--effort", "medium"]);
  const { settings } = parseSettings(JSON.stringify({ upkeepModel: "haiku", upkeepEffort: "low" }));
  assert.deepEqual(claudeFlags(settings, "upkeep"), ["--model", "haiku", "--effort", "low"]);
  for (const [key, value] of [["upkeepModel", "-p"], ["upkeepModel", ""], ["upkeepEffort", "Low"]]) {
    const result = parseSettings(JSON.stringify({ [key]: value }));
    assert.equal(result.ok, false, `${key}: ${value}`);
    assert.match(result.error, new RegExp(key));
  }
});

test("FLW-D25: a short upkeep session takes the upkeep role's model unless it has its own, at low effort by default", () => {
  assert.deepEqual(claudeFlags(DEFAULT_SETTINGS, "upkeepSmall"), ["--model", "sonnet", "--effort", "low"]);
  const flags = (given) => claudeFlags(parseSettings(JSON.stringify(given)).settings, "upkeepSmall");
  assert.deepEqual(flags({ upkeepModel: "opus", upkeepEffort: "high" }), ["--model", "opus", "--effort", "low"]);
  assert.deepEqual(flags({ upkeepModel: "opus", upkeepSmallModel: "haiku", upkeepSmallEffort: "medium" }), ["--model", "haiku", "--effort", "medium"]);
});

test("FLW-D25: the limits of a small conflict are checked: whole numbers from 0, minutes above 0, a model or null, an effort", () => {
  for (const given of [{ upkeepSmallFiles: 0 }, { upkeepSmallLines: 0 }, { upkeepSmallMinutes: 0.5 }, { upkeepSmallModel: null }]) assert.equal(parseSettings(JSON.stringify(given)).ok, true, JSON.stringify(given));
  for (const [key, value] of [["upkeepSmallFiles", -1], ["upkeepSmallFiles", 1.5], ["upkeepSmallLines", "60"], ["upkeepSmallMinutes", 0], ["upkeepSmallModel", "-p"], ["upkeepSmallEffort", null]]) {
    const result = parseSettings(JSON.stringify({ [key]: value }));
    assert.equal(result.ok, false, `${key}: ${value}`);
    assert.match(result.error, new RegExp(key));
  }
});

test("REV-R5: slicesPerTurn, a whole number from 1, default 4", () => {
  assert.equal(parseSettings(undefined).settings.slicesPerTurn, 4);
  assert.equal(parseSettings(JSON.stringify({ slicesPerTurn: 1 })).settings.slicesPerTurn, 1);
  for (const bad of [0, -1, 2.5, "4", null]) {
    const parsed = parseSettings(JSON.stringify({ slicesPerTurn: bad }));
    assert.equal(parsed.ok, false, String(bad));
    assert.match(parsed.error, /slicesPerTurn must be a whole number from 1/);
  }
});

test("CHK-R2: fullCheckCommand is a command or null; an empty or non-text value is refused", () => {
  assert.equal(parseSettings(JSON.stringify({ fullCheckCommand: "npm run full" })).settings.fullCheckCommand, "npm run full");
  assert.equal(parseSettings(JSON.stringify({ fullCheckCommand: "true" })).settings.fullCheckCommand, "true");
  assert.equal(parseSettings(JSON.stringify({ fullCheckCommand: null })).settings.fullCheckCommand, null);
  for (const bad of ["", "  ", 3, false, ["npm"]]) {
    const parsed = parseSettings(JSON.stringify({ fullCheckCommand: bad }));
    assert.equal(parsed.ok, false);
    assert.match(parsed.error, /fullCheckCommand must be a shell command/);
  }
});

test("CHK-D6: reuseFullCheck is true or false; anything else is refused", () => {
  assert.equal(parseSettings(JSON.stringify({ reuseFullCheck: false })).settings.reuseFullCheck, false);
  const parsed = parseSettings(JSON.stringify({ reuseFullCheck: "no" }));
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /reuseFullCheck must be true or false/);
});

test("ROL-R16: correctionsInterrupt is true or false; anything else is refused", () => {
  assert.equal(parseSettings(JSON.stringify({ correctionsInterrupt: false })).settings.correctionsInterrupt, false);
  assert.match(parseSettings(JSON.stringify({ correctionsInterrupt: "no" })).error, /correctionsInterrupt must be true or false/);
});

test("CHK-D7: fullCheckRuns is 1 or 2; anything else is refused", () => {
  for (const runs of [1, 2]) assert.equal(parseSettings(JSON.stringify({ fullCheckRuns: runs })).settings.fullCheckRuns, runs);
  for (const bad of [0, 3, 1.5, "2", true, null]) {
    const parsed = parseSettings(JSON.stringify({ fullCheckRuns: bad }));
    assert.equal(parsed.ok, false, String(bad));
    assert.match(parsed.error, /fullCheckRuns must be 1 or 2/);
  }
});

test("ROL-R20: unmergedLimit is a whole number from 1, absent by default; anything else is refused", () => {
  assert.equal("unmergedLimit" in parseSettings("{}").settings, false);
  for (const unmergedLimit of [1, 6]) assert.equal(parseSettings(JSON.stringify({ unmergedLimit })).settings?.unmergedLimit, unmergedLimit);
  for (const unmergedLimit of [0, -1, 1.5, "6", null, true]) {
    assert.match(parseSettings(JSON.stringify({ unmergedLimit })).error ?? "accepted", /unmergedLimit must be a whole number from 1/, String(unmergedLimit));
  }
});

test("CHK-R2, CHK-D10: suiteCommand, the big tests, none by default; when they enter their queue; the hours a run may take", () => {
  for (const given of [{ suiteCommand: "npm run e2e" }, { suiteCommand: null }, { suiteHours: 0.5 }, ...["stack", "branch", "idle", "asked"].map((suiteWhen) => ({ suiteWhen }))]) {
    const [[key, value]] = Object.entries(given);
    assert.equal(parseSettings(JSON.stringify(given)).settings?.[key], value, JSON.stringify(given));
  }
  for (const given of [{ suiteCommand: "" }, { suiteCommand: true }, { suiteWhen: "always" }, { suiteWhen: null }, { suiteHours: 0 }, { suiteHours: "2" }]) {
    assert.match(parseSettings(JSON.stringify(given)).error ?? "", new RegExp(`^${Object.keys(given)[0]} must be `), JSON.stringify(given));
  }
});

test("CHK-R5, CHK-D11: suiteCorrections, how many corrections the loop writes for a branch the big tests fail on; 0: none", () => {
  for (const suiteCorrections of [0, 1, 5]) assert.equal(parseSettings(JSON.stringify({ suiteCorrections })).settings.suiteCorrections, suiteCorrections);
  for (const suiteCorrections of [-1, 1.5, "2", null]) assert.match(parseSettings(JSON.stringify({ suiteCorrections })).error, /suiteCorrections must be a whole number from 0/);
});
