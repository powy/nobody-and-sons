// Integration (DIR-S1): director-gate against a scratch home and a stub `claude` on the PATH.
// Prerequisite: none beyond node and sh. Run: node --test skills/director/director-gate.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const gate = join(dirname(fileURLToPath(import.meta.url)), "director-gate.mjs");
const scratch = mkdtempSync(join(tmpdir(), "nbs-gate-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const nowSeconds = () => Math.floor(Date.now() / 1000);
const eventLine = (five, seven, { writtenAt = new Date(), fiveReset = nowSeconds() + 3600, weekReset = nowSeconds() + 86400 } = {}) =>
  JSON.stringify({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      unifiedWindows: {
        five_hour: { utilization: five, resetsAt: fiveReset, status: "allowed" },
        seven_day: { utilization: seven, resetsAt: weekReset, status: "allowed" },
      },
    },
    written_at: writtenAt.toISOString(),
  });

/** A home with ~/director/shop/, its sessions folder, and a stub claude that logs its arguments and prints `probe`. */
const makeHome = (name, { probe = eventLine(0.1, 0.2), probeExit = 0, withSessions = true } = {}) => {
  const home = join(scratch, name);
  const bin = join(home, "bin");
  mkdirSync(join(home, "director", "shop"), { recursive: true });
  if (withSessions) mkdirSync(join(home, ".agent-workflow", "logs", "shop", "director", "sessions"), { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(home, "probe.out"), `${probe}\n`);
  writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$@" >> "$HOME/claude.calls"\ncat "$HOME/probe.out"\nexit ${probeExit}\n`, { mode: 0o755 });
  return home;
};
// The gate's arithmetic is checked with fixed weekly limits, whatever the defaults become (DIR-D2 changed them on 2026-12-16).
const pinWeekLimits = (home) => writeFileSync(join(home, "director", "shop", "settings.json"), JSON.stringify({ quota: { weekPercent: 80, weeklyPacePercentPerDay: 18 } }));
const sessions = (home) => join(home, ".agent-workflow", "logs", "shop", "director", "sessions");
const run = (home, args = []) =>
  spawnSync(process.execPath, [gate, ...args], { encoding: "utf8", env: { PATH: `${join(home, "bin")}:/usr/bin:/bin`, HOME: home } });
const calls = (home) => (existsSync(join(home, "claude.calls")) ? readFileSync(join(home, "claude.calls"), "utf8") : "");

test("DIR-R2: a fresh event under every limit: go (exit 0), no probe, the status file written", () => {
  const home = makeHome("fresh");
  pinWeekLimits(home);
  writeFileSync(join(sessions(home), "task-1.jsonl"), `${eventLine(0.3, 0.4)}\n`);
  const result = run(home);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^go\b/m);
  assert.equal(calls(home), "", "no probe while the data is fresh");
  const status = JSON.parse(readFileSync(join(home, "director", "shop", "status.json"), "utf8"));
  assert.equal(status.state, "ready");
  assert.equal(status.quota.fiveHour.usedPercent, 30);
  assert.equal(status.quota.week.pacePercent, 80, "six days into the week: the pace is capped at the weekly limit");
});

test("DIR-R2: the latest session is read: an older file's numbers are ignored", () => {
  const home = makeHome("latest");
  const old = join(sessions(home), "task-1.jsonl");
  writeFileSync(old, `${eventLine(0.95, 0.4)}\n`);
  const past = new Date(Date.now() - 600_000);
  utimesSync(old, past, past);
  writeFileSync(join(sessions(home), "task-2.jsonl"), `${eventLine(0.2, 0.4)}\n`);
  assert.equal(run(home).status, 0);
});

test("DIR-R2, DIR-R13: a limit that holds: wait (exit 1), named with its reset, and the status says so", () => {
  const home = makeHome("holds");
  writeFileSync(join(sessions(home), "task-1.jsonl"), `${eventLine(0.85, 0.4)}\n`);
  const result = run(home);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^wait\b/m);
  assert.match(result.stdout, /5-hour window: 85 % used, limit 80 %, frees at /);
  const status = JSON.parse(readFileSync(join(home, "director", "shop", "status.json"), "utf8"));
  assert.equal(status.state, "waiting-for-quota");
  assert.equal(status.gate.holds[0].limit, "five-hour");
});

test("DIR-R2: data older than an hour runs a one-line probe session, kept with the sessions, and decides on it", () => {
  const home = makeHome("stale");
  writeFileSync(join(sessions(home), "task-1.jsonl"), `${eventLine(0.95, 0.4, { writtenAt: new Date(Date.now() - 2 * 3600_000) })}\n`);
  const result = run(home);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const flag of [/(^| )-p /, /--output-format stream-json/, /--verbose/, /--model haiku/, /--max-turns 1/]) assert.match(calls(home), flag);
  const probes = readdirSync(sessions(home)).filter((name) => name.endsWith("-probe.jsonl"));
  assert.equal(probes.length, 1);
  assert.match(readFileSync(join(sessions(home), probes[0]), "utf8"), /rate_limit_event/);
});

test("DIR-R2: no session at all runs the probe; a probe that gives no event leaves no data: wait, saying why", () => {
  const home = makeHome("empty", { probe: JSON.stringify({ type: "result", subtype: "error" }), probeExit: 1 });
  const result = run(home);
  assert.equal(result.status, 1);
  assert.match(calls(home), /stream-json/);
  assert.match(result.stdout, /no quota data/);
});

test("DIR-R2: --dry-run never probes and never writes: stale data is reported, the probe it would run is said", () => {
  const home = makeHome("dry");
  writeFileSync(join(sessions(home), "task-1.jsonl"), `${eventLine(0.1, 0.2, { writtenAt: new Date(Date.now() - 2 * 3600_000) })}\n`);
  const result = run(home, ["--dry-run"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /would run a probe/);
  assert.equal(calls(home), "");
  assert.deepEqual(readdirSync(sessions(home)), ["task-1.jsonl"]);
  assert.equal(existsSync(join(home, "director", "shop", "status.json")), false);
});

test("DIR-R2: before any session the sessions folder is missing: the probe runs and the folder is made for its output", () => {
  const home = makeHome("first", { withSessions: false });
  const result = run(home);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(readdirSync(sessions(home)).filter((name) => name.endsWith("-probe.jsonl")).length, 1);
});

test("DIR-R2: --dry-run with fresh data says go and still writes nothing", () => {
  const home = makeHome("dry-fresh");
  writeFileSync(join(sessions(home), "task-1.jsonl"), `${eventLine(0.3, 0.4)}\n`);
  const result = run(home, ["--dry-run"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^go\b/m);
  assert.equal(existsSync(join(home, "director", "shop", "status.json")), false);
});

test("DIR-R1: the settings file of the director's folder applies; an invalid one stops the gate with its reason (exit 2)", () => {
  const home = makeHome("settings");
  writeFileSync(join(sessions(home), "task-1.jsonl"), `${eventLine(0.3, 0.4)}\n`);
  writeFileSync(join(home, "director", "shop", "settings.json"), JSON.stringify({ quota: { fiveHourPercent: 25 } }));
  assert.equal(run(home).status, 1, "30 % used is over a 25 % limit");
  writeFileSync(join(home, "director", "shop", "settings.json"), "{ nope");
  const invalid = run(home);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /settings\.json/);
});

test("DIR-R1: the project is the only folder in ~/director, or named; several without a name is a usage error", () => {
  const home = makeHome("named");
  writeFileSync(join(sessions(home), "task-1.jsonl"), `${eventLine(0.3, 0.4)}\n`);
  mkdirSync(join(home, "director", "other"));
  const unnamed = run(home);
  assert.equal(unnamed.status, 2);
  assert.match(unnamed.stderr, /director-gate .*<project>/);
  assert.equal(run(home, ["shop"]).status, 0);
  assert.equal(run(home, ["../shop"]).status, 2, "a plain name only");
});

test("DIR-R2, DIR-D12: a probe that gave no data is not run again for 15 minutes: wait, saying when", () => {
  const home = makeHome("backoff", { probe: JSON.stringify({ type: "result", subtype: "error" }), probeExit: 1 });
  const first = run(home);
  assert.equal(first.status, 1);
  assert.match(first.stdout, /next probe allowed at /, "the failing run itself says when the next probe may run");
  assert.ok(JSON.parse(readFileSync(join(home, "director", "shop", "status.json"), "utf8")).gate.holds[0].freesAt);
  const second = run(home);
  assert.equal(second.status, 1);
  assert.equal(calls(home).trim().split("\n").length, 1, "one probe only");
  assert.match(second.stdout, /next probe allowed at /);
});

test("DIR-R2: a newer session without any event hides nothing: the newest event among the last sessions counts", () => {
  const home = makeHome("hidden");
  const older = join(sessions(home), "task-1.jsonl");
  writeFileSync(older, `${eventLine(0.3, 0.4)}\n`);
  const past = new Date(Date.now() - 300_000);
  utimesSync(older, past, past);
  writeFileSync(join(sessions(home), "task-2.jsonl"), `${JSON.stringify({ type: "system", subtype: "init" })}\n`);
  assert.equal(run(home).status, 0);
  assert.equal(calls(home), "", "no probe needed");
});

test("DIR-R2: an unexpected error exits 2, never 1 (which means wait)", () => {
  const home = makeHome("broken");
  writeFileSync(join(sessions(home), "task-1.jsonl"), `${eventLine(0.3, 0.4)}\n`);
  mkdirSync(join(home, "director", "shop", "status.json"));
  const result = run(home);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /director-gate: /);
});

const weekOnlyLine = (seven, { writtenAt = new Date(), weekReset = nowSeconds() + 86400 } = {}) =>
  JSON.stringify({
    type: "rate_limit_event",
    rate_limit_info: { status: "allowed", rateLimitType: "seven_day", unifiedWindows: { seven_day: { utilization: seven, resetsAt: weekReset, status: "allowed" } } },
    written_at: writtenAt.toISOString(),
  });

test("DIR-D22 (review): a week-only event lower than an earlier session's figure for the same week: the earlier figure counts", () => {
  const home = makeHome("week-floor");
  pinWeekLimits(home);
  const weekReset = nowSeconds() + 86400;
  const old = join(sessions(home), "task-1.jsonl");
  writeFileSync(old, `${eventLine(0.1, 0.85, { weekReset, writtenAt: new Date(Date.now() - 600_000) })}\n`);
  const past = new Date(Date.now() - 600_000);
  utimesSync(old, past, past);
  writeFileSync(join(sessions(home), "probe-2.jsonl"), `${weekOnlyLine(0, { weekReset })}\n`);
  const result = run(home);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /week: 85 % used/);
  const status = JSON.parse(readFileSync(join(home, "director", "shop", "status.json"), "utf8"));
  assert.equal(status.quota.week.usedPercent, 85);
  assert.equal(status.quota.week.reportedPercent, 0);
  assert.equal(status.quota.fiveHour.reported, false);
});

test("DIR-D22 (review): the last status file's figure for the same week is a floor too, once the earlier sessions are out of reach", () => {
  const home = makeHome("week-floor-status");
  pinWeekLimits(home);
  const weekReset = nowSeconds() + 86400;
  writeFileSync(
    join(home, "director", "shop", "status.json"),
    JSON.stringify({ quota: { observedAt: new Date().toISOString(), week: { usedPercent: 90, resetsAt: new Date(weekReset * 1000).toISOString() } } }),
  );
  writeFileSync(join(sessions(home), "probe-1.jsonl"), `${weekOnlyLine(0, { weekReset })}\n`);
  const result = run(home);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /week: 90 % used/);
});

test("FLW-D25: the gate keeps the status file's upkeep, which the loop writes", () => {
  const home = makeHome("upkeep-kept");
  const statusPath = join(home, "director", "shop", "status.json");
  const upkeep = { task: "a", branch: "feat/a", kind: "short", state: "done", startedAt: "2026-12-26T10:00:00.000Z", seconds: 40 };
  writeFileSync(statusPath, JSON.stringify({ upkeep }));
  run(home);
  assert.deepEqual(JSON.parse(readFileSync(statusPath, "utf8")).upkeep, upkeep);
});

test("ROL-R16: the gate keeps every field of the status file it doesn't own, and still writes its own", () => {
  const home = makeHome("fields-kept");
  const statusPath = join(home, "director", "shop", "status.json");
  const correctionWaits = { file: "20261227T080000Z-a.md", reason: "b finishes first" };
  writeFileSync(statusPath, JSON.stringify({ correctionWaits, state: "old", quota: "old" }));
  run(home);
  const status = JSON.parse(readFileSync(statusPath, "utf8"));
  assert.deepEqual(status.correctionWaits, correctionWaits);
  assert.notEqual(status.state, "old");
  assert.notEqual(status.quota, "old");
});

test("DIR-D22 (review): the weekly floor survives a step without data, in the status file's weekFloor", () => {
  const home = makeHome("week-floor-kept", { probe: "" });
  pinWeekLimits(home);
  const weekReset = nowSeconds() + 86400;
  const statusPath = join(home, "director", "shop", "status.json");
  writeFileSync(statusPath, JSON.stringify({ quota: { observedAt: new Date().toISOString(), week: { usedPercent: 90, resetsAt: new Date(weekReset * 1000).toISOString() } } }));
  assert.equal(run(home).status, 1, "no data: wait");
  const kept = JSON.parse(readFileSync(statusPath, "utf8"));
  assert.equal(kept.quota, null);
  assert.equal(kept.weekFloor.usedPercent, 90);
  assert.equal(Date.parse(kept.weekFloor.resetsAt), weekReset * 1000);
  writeFileSync(join(sessions(home), "task-9.jsonl"), `${weekOnlyLine(0, { weekReset })}\n`);
  const result = run(home);
  assert.match(result.stdout, /week: 90 % used/);
});
