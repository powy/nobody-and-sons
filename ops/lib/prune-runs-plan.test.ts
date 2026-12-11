import { test } from "node:test";
import assert from "node:assert/strict";
import { planRunLogs, runInProgress } from "./prune-runs-plan.ts";

const DIR = "/home/me/.local/state/nbs/ui-runs";
const NOW = Date.parse("2026-12-07T12:00:00Z");
const DAY = 24 * 3600 * 1000;
// A run file's name, from its start (UI-R10, runFileName): date with dashes, action, target, dry or real.
const run = (iso: string, kind = "dry-run") => `${iso.replaceAll(":", "-").replace(".", "-")}_create-vm_sample_${kind}.log`;
const file = (name: string, bytes = 1000) => ({ name, bytes });
const rules = { keepNewest: 2, keepDays: 30 };

const OLD1 = run("2026-09-01T10:00:00.000Z");
const OLD2 = run("2026-10-01T10:00:00.000Z", "real");
const OLD3 = run("2026-10-20T10:00:00.000Z");
const RECENT = run("2026-11-20T10:00:00.000Z");
const NEWEST = run("2026-12-07T11:00:00.000Z");

test("PRN-R5: a run log goes when it is neither among the newest N nor younger than D days", () => {
  const plan = planRunLogs({ dir: DIR, files: [OLD2, NEWEST, OLD1, RECENT, OLD3].map((name) => file(name)), running: null }, rules, NOW);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, [{ type: "removeRunLogs", dir: DIR, paths: [`${DIR}/${OLD1}`, `${DIR}/${OLD2}`, `${DIR}/${OLD3}`], bytes: 3000 }]);
  assert.equal(plan.freedBytes, 3000);
  assert.ok(plan.notes.includes("kept 2 run logs: the 2 newest or younger than 30 days"), plan.notes.join("\n"));
});

test("PRN-R5: the newest N stay however old, and every log younger than D days stays however many", () => {
  const allOld = planRunLogs({ dir: DIR, files: [OLD1, OLD2, OLD3].map((name) => file(name)), running: null }, rules, NOW);
  assert.deepEqual(allOld.actions[0].paths, [`${DIR}/${OLD1}`], "the 2 newest of three old logs stay");
  const young = [1, 2, 3, 4, 5].map((days) => run(new Date(NOW - days * DAY).toISOString()));
  assert.deepEqual(planRunLogs({ dir: DIR, files: young.map((name) => file(name)), running: null }, rules, NOW).actions, [], "all younger than 30 days");
});

test("PRN-R5: never pruned: the run in progress, running.json, and any name that isn't a run file", () => {
  const facts = {
    dir: DIR,
    files: [OLD1, OLD2, OLD3, NEWEST, RECENT, "running.json", "notes.txt", "old.log", `${OLD1}.bak`].map((name) => file(name)),
    running: { started: "2026-09-01T10:00:00Z" },
  };
  const plan = planRunLogs(facts, rules, NOW);
  assert.deepEqual(plan.actions[0].paths, [`${DIR}/${OLD2}`, `${DIR}/${OLD3}`]);
  assert.ok(plan.notes.includes(`kept ${OLD1}: in progress`), plan.notes.join("\n"));
});

test("PRN-R5: a run in progress whose log matches no file (not created yet) changes nothing", () => {
  const plan = planRunLogs({ dir: DIR, files: [file(NEWEST), file(RECENT)], running: { started: "2026-12-07T11:59:59Z" } }, rules, NOW);
  assert.deepEqual([plan.stops, plan.actions], [[], []]);
});

test("PRN-R5: nothing to prune is a plan with no action; no folder yet is the same, said so", () => {
  assert.deepEqual(planRunLogs({ dir: DIR, files: [file(NEWEST)], running: null }, rules, NOW).actions, []);
  const none = planRunLogs({ dir: DIR, missing: true, files: [], running: null }, rules, NOW);
  assert.deepEqual([none.stops, none.actions], [[], []]);
  assert.ok(none.notes.some((note) => /no run logs yet/.test(note)));
});

test("PRN-R5: when the folder or the marker can't be read, nothing is pruned on a guess", () => {
  const unreadable = planRunLogs({ dir: DIR, error: "EACCES: permission denied", files: [], running: null }, rules, NOW);
  assert.deepEqual(unreadable.actions, []);
  assert.match(unreadable.stops[0], /cannot read the run logs' folder .*ui-runs \(EACCES: permission denied\): nothing is pruned on a guess/);
  const marker = planRunLogs({ dir: DIR, files: [file(OLD1)], running: { error: "running.json is not valid JSON" } }, rules, NOW);
  assert.deepEqual(marker.actions, []);
  assert.match(marker.stops[0], /cannot tell which run is in progress \(running.json is not valid JSON\): nothing is pruned on a guess/);
});

test("PRN-R5: the run in progress, from the interface's marker (UI-D10): a live one, none, a stale one, or one that can't be read", () => {
  const marker = (fields: Record<string, unknown>) => JSON.stringify({ bootId: "b", holder: { pid: 50, start: "500" }, pgid: null, pgidStart: null, label: "create-vm sample", started: "2026-12-07T11:00:00Z", ...fields });
  const probe = { bootId: "b", startTimeOf: (pid: number) => (pid === 50 ? "500" : null), now: NOW, markerPath: `${DIR}/running.json` };
  assert.deepEqual(runInProgress(marker({}), probe), { started: "2026-12-07T11:00:00Z" });
  assert.equal(runInProgress(null, probe), null, "no marker: nothing runs");
  assert.equal(runInProgress(marker({ bootId: "other" }), probe), null, "a marker from another boot is stale");
  assert.deepEqual(runInProgress("{half", probe), { error: "running.json is not valid JSON" });
  assert.deepEqual(runInProgress(marker({}), { ...probe, bootId: "unknown" }), { error: "cannot read /proc to tell whether running.json is live" }, "review: without /proc, a marker can't be judged");
  assert.equal(runInProgress(null, { ...probe, bootId: "unknown" }), null, "no marker: nothing to judge");
  const leftBehind = { ...probe, startTimeOf: (pid: number) => (pid === 60 ? "600" : null) };
  assert.deepEqual(runInProgress(marker({ pgid: 60, pgidStart: "600" }), leftBehind), { started: "2026-12-07T11:00:00Z" }, "a command its killed server left behind still runs: its plain start");
});
