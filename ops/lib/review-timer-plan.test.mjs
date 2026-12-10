// PRM-S5 (PRM-R6, PRM-D6, D7, D19): the meeting job after each hourly copy: nbs meeting prepare --new, the records it
// has already covered, and the user timer that runs it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENGINE_LINK, NODE_BIN } from "./layout.mjs";
import { keyBranch, meetingProjects, newRecordKeys, parsePrepared, preparedText, recordKeys, reportText } from "./review-report-plan.mjs";
import { migrationReport } from "./migrate-plan.mjs";
import { MEETING_TIMER, meetingTimerPaths, meetingUnits, planMeetingTimer } from "./review-timer-plan.mjs";
import { parseCommandLine } from "./nbs-plan.mjs";
import { STEPS, stepInvocation } from "./nbs-steps.mjs";
import { formatPlan } from "./plan.mjs";

const SHA = (digit) => digit.repeat(40);

test("PRM-R6, PRM-D19: nbs meeting prepare --new, for every project or one; --new is for prepare only", () => {
  const all = parseCommandLine(["meeting", "prepare", "--new"]);
  assert.equal(all.ok, true, all.error);
  assert.equal(all.action, "prepare");
  assert.equal(all.target, undefined);
  assert.equal(all.onlyNew, true);
  const one = parseCommandLine(["meeting", "prepare", "shop", "--new", "--dry-run"]);
  assert.deepEqual([one.target, one.onlyNew, one.dryRun], ["shop", true, true]);
  assert.equal(parseCommandLine(["meeting", "prepare", "shop"]).onlyNew, false);
  // PRV-R3 (PRV-S2): without --new, no project now means every declared project.
  assert.equal(parseCommandLine(["meeting", "prepare"]).target, undefined);
  assert.equal(parseCommandLine(["meeting", "prepare"]).onlyNew, false);
  assert.equal(parseCommandLine(["meeting", "push", "shop", "--new"]).ok, false);
  assert.equal(parseCommandLine(["start", "shop", "--new"]).ok, false);
});

test("PRM-D19: the projects a run covers: every declared one, or the one named; one no longer declared, none", () => {
  const config = { projects: [{ name: "shop" }, { name: "blog" }] };
  assert.deepEqual(meetingProjects(config, undefined), ["shop", "blog"]);
  assert.deepEqual(meetingProjects(config, "blog"), ["blog"]);
  assert.deepEqual(meetingProjects(config, "gone"), []);
});

test("PRM-D19: each record has a key: its branch and what it says; an unreadable one is keyed by its error", () => {
  const records = new Map([
    ["feat/x", { sha: SHA("a"), result: "pass", kind: "checks", at: "2026-12-08T10:00:00Z", log: "l" }],
    ["fix/y", { error: "record unreadable: not JSON" }],
  ]);
  const keys = recordKeys(records);
  assert.equal(keys.length, 2);
  assert.ok(keys[0].includes("feat/x") && keys[0].includes(SHA("a")) && keys[0].includes("pass") && keys[0].includes("2026-12-08T10:00:00Z"));
  assert.ok(keys[1].includes("fix/y") && keys[1].includes("not JSON"));
  const again = recordKeys(new Map([["feat/x", { sha: SHA("a"), result: "fail", kind: "checks", at: "2026-12-08T11:00:00Z", log: "l" }]]));
  assert.notEqual(again[0], keys[0], "a new record for the same branch is a new key");
  assert.deepEqual(recordKeys(new Map(records)), keys, "the same records, the same keys (nothing of the run's own, such as the time)");
});

test("PRM-R6, PRM-D19: only the records no report has covered are new; an unreadable prepared list covers nothing", () => {
  const keys = ["feat/x a pass t1", "fix/y b fail t2"];
  assert.deepEqual(newRecordKeys(keys, ["feat/x a pass t1"]), ["fix/y b fail t2"]);
  assert.deepEqual(newRecordKeys(keys, keys), []);
  assert.deepEqual(newRecordKeys(keys, null), keys);
  assert.deepEqual(parsePrepared(preparedText(keys)), [...keys].sort());
  for (const bad of ["", "not json", "[1, 2]", '{"keys": "x"}', '{"keys": [1]}']) assert.equal(parsePrepared(bad), null, bad);
});

// Added after the risk review (new tests; the approved ones are unchanged).

test("PRM-S5 review: what is new heads the report, all of it, while the lists below are cut", () => {
  const entries = Array.from({ length: 15 }, (_, i) => ({ name: `feat/b${String(i).padStart(2, "0")}`, state: "ready", record: { sha: SHA("a"), kind: "checks", at: "t" } }));
  const text = reportText({ project: "shop", now: "n", copyAt: null, entries, progress: { blocked: [], toConfirm: [] }, fresh: entries });
  const section = text.split("## New since the last report (15)")[1].split("## Ready")[0];
  assert.equal(section.trim().split("\n").length, 15);
  assert.match(text, /and 3 more/);
  assert.doesNotMatch(reportText({ project: "shop", now: "n", copyAt: null, entries, progress: { blocked: [], toConfirm: [] } }), /New since/);
  assert.equal(keyBranch(recordKeys(new Map([["feat/x", { error: "e r r" }]]))[0]), "feat/x");
});

test("PRM-S5 review: after a migration, the report says to run nbs factory update for the meeting job", () => {
  const config = { root: "/srv/nbs", projects: [] };
  assert.match(migrationReport(config, { ok: true, failed: null, held: true }).join("\n"), /nbs factory update.*meeting job/);
});

test("PRM-D7: the timer fires every hour at 20 past, after the hourly copy, and runs the installed engine's nbs meeting prepare --new", () => {
  const units = meetingUnits({ hostName: "box" });
  assert.match(units.service, /^Type=oneshot$/m);
  const exec = `ExecStart=${NODE_BIN} ${ENGINE_LINK}/ops/nbs.mjs review prepare --new --host box`;
  assert.ok(units.service.split("\n").includes(exec), units.service);
  assert.doesNotMatch(units.service, /--dry-run|nbs-hourly|sudo|^Environment=/m, "a real run that never starts the copy, never sudo (PRM-D7)");
  assert.match(units.service, /^NoNewPrivileges=yes$/m);
  assert.match(units.service, /^TimeoutStartSec=/m);
  assert.match(units.timer, /^OnCalendar=\*-\*-\* \*:20:00$/m);
  assert.match(units.timer, /^Unit=nbs-meeting\.service$/m);
  assert.match(units.timer, /^WantedBy=timers\.target$/m);
  assert.equal(MEETING_TIMER, "nbs-meeting.timer");
  assert.deepEqual(meetingTimerPaths({}, "/home/me"), { service: "/home/me/.config/systemd/user/nbs-meeting.service", timer: "/home/me/.config/systemd/user/nbs-meeting.timer" });
  assert.deepEqual(meetingTimerPaths({ XDG_CONFIG_HOME: "/c" }, "/home/me").timer, "/c/systemd/user/nbs-meeting.timer");
});

const want = { hostName: "box", paths: meetingTimerPaths({}, "/home/me"), dryRun: false, workspaces: true };
const facts = { service: null, timer: null, enabled: false, active: false, linger: true, uid: 1000, engine: true };

test("PRM-S5: a first run writes both units, reloads the manager and enables the timer; a second run plans nothing", () => {
  const plan = planMeetingTimer(want, facts);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["writeUserUnit", "writeUserUnit", "userDaemonReload", "enableUserTimer"]);
  assert.equal(plan.actions[3].unit, MEETING_TIMER);
  const units = meetingUnits(want);
  assert.deepEqual(planMeetingTimer(want, { ...facts, service: units.service, timer: units.timer, enabled: true, active: true }).actions, []);
  assert.match(formatPlan("meeting-timer", plan), /nbs-meeting\.timer/);
});

test("PRM-S5: refused as root, without the user manager, or when the installed engine lacks the job (a dry run only says so)", () => {
  assert.match(planMeetingTimer(want, { ...facts, uid: 0 }).stops.join("\n"), /root/);
  assert.match(planMeetingTimer(want, { ...facts, busError: "Failed to connect to bus" }).stops.join("\n"), /login session/);
  assert.match(planMeetingTimer(want, { ...facts, unitFolderError: "quoted HOME" }).stops.join("\n"), /quoted HOME/);
  assert.match(planMeetingTimer(want, { ...facts, engine: false }).stops.join("\n"), /nbs factory update/);
  const dry = planMeetingTimer({ ...want, dryRun: true }, { ...facts, engine: false });
  assert.deepEqual(dry.stops, []);
  assert.match(dry.notes.join("\n"), /engine/);
});

test("PRM-S5: on the old layout (layout not split) nbs meeting can't run: the timer isn't installed, and that is said", () => {
  const plan = planMeetingTimer({ ...want, workspaces: false }, facts);
  assert.deepEqual([plan.stops, plan.actions], [[], []]);
  assert.match(plan.notes.join("\n"), /needs the split layout/);
});

test("PRM-S5: linger off or unknown is noted: the timer then runs only while the user is logged in", () => {
  assert.match(planMeetingTimer(want, { ...facts, linger: false }).notes.join("\n"), /linger/);
  assert.match(planMeetingTimer(want, { ...facts, linger: null }).notes.join("\n"), /linger/);
});

test("PRM-S5: meeting-timer is a user step (never through sudo) that takes the host, and has a dry run", () => {
  assert.equal(STEPS["meeting-timer"].root, false);
  const where = { repoDir: "/r", userNode: "/u/node", factoryNode: "/f/node", host: "box" };
  assert.deepEqual(stepInvocation({ step: "meeting-timer" }, { ...where, dryRun: false }), { name: "meeting-timer", command: "/u/node", args: ["/r/ops/meeting-timer.mjs", "--host", "box"] });
  assert.deepEqual(stepInvocation({ step: "meeting-timer" }, { ...where, dryRun: true }).args, ["/r/ops/meeting-timer.mjs", "--host", "box", "--dry-run"]);
});
