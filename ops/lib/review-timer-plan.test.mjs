// PRM-S5 (PRM-R6, PRM-D6, D7, D19), PRV-R9: the review job after each hourly copy: nbs review prepare --new, the records it
// has already covered, and the user timer that runs it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENGINE_LINK, NODE_BIN } from "./layout.mjs";
import { keyBranch, reviewProjects, newRecordKeys, parsePrepared, preparedText, recordKeys, reportText } from "./review-report-plan.mjs";
import { migrationReport } from "./migrate-plan.mjs";
import { OLD_TIMER, oldTimerPaths, planReviewTimer, REVIEW_TIMER, reviewTimerPaths, reviewUnits } from "./review-timer-plan.mjs";
import { parseCommandLine } from "./nbs-plan.mjs";
import { STEPS, stepInvocation } from "./nbs-steps.mjs";
import { isRunning } from "./prune-timer-plan.mjs";
import { reviewsRename } from "./user-state-move.ts";
import { formatPlan } from "./plan.mjs";

const SHA = (digit) => digit.repeat(40);

test("PRM-R6, PRM-D19: nbs review prepare --new (typed under its old name, nbs meeting), for every project or one; --new is for prepare only", () => {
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
  assert.deepEqual(reviewProjects(config, undefined), ["shop", "blog"]);
  assert.deepEqual(reviewProjects(config, "blog"), ["blog"]);
  assert.deepEqual(reviewProjects(config, "gone"), []);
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

test("PRM-S5 review, PRV-R9: after a migration, the report says to run nbs factory update for the review job", () => {
  const config = { root: "/srv/nbs", projects: [] };
  assert.match(migrationReport(config, { ok: true, failed: null, held: true }).join("\n"), /nbs factory update.*review job/);
});

test("PRM-D7: the timer fires every hour at 20 past, after the hourly copy, and runs the installed engine's nbs review prepare --new", () => {
  const units = reviewUnits({ hostName: "box" });
  assert.match(units.service, /^Type=oneshot$/m);
  const exec = `ExecStart=${NODE_BIN} ${ENGINE_LINK}/ops/nbs.mjs review prepare --new --host box`;
  assert.ok(units.service.split("\n").includes(exec), units.service);
  assert.doesNotMatch(units.service, /--dry-run|nbs-hourly|sudo|^Environment=/m, "a real run that never starts the copy, never sudo (PRM-D7)");
  assert.match(units.service, /^NoNewPrivileges=yes$/m);
  assert.match(units.service, /^TimeoutStartSec=/m);
  assert.match(units.timer, /^OnCalendar=\*-\*-\* \*:20:00$/m);
  // PRV-S4 (REV-D7): the units are nbs-review.{service,timer}.
  assert.match(units.timer, /^Unit=nbs-review\.service$/m);
  assert.match(units.timer, /^WantedBy=timers\.target$/m);
  assert.doesNotMatch(`${units.service}${units.timer}`, /meeting/i);
  assert.equal(REVIEW_TIMER, "nbs-review.timer");
  assert.deepEqual(reviewTimerPaths({}, "/home/me"), { service: "/home/me/.config/systemd/user/nbs-review.service", timer: "/home/me/.config/systemd/user/nbs-review.timer" });
  assert.deepEqual(reviewTimerPaths({ XDG_CONFIG_HOME: "/c" }, "/home/me").timer, "/c/systemd/user/nbs-review.timer");
});

const state = "/home/me/work/nbs-instance/state";
// PRV-D9: the step plans the same rename as move-user-state.
const reports = reviewsRename({ root: "/home/me/work", layout: "split" }, {}, "/home/me");
const want = { hostName: "box", paths: reviewTimerPaths({}, "/home/me"), oldPaths: oldTimerPaths({}, "/home/me"), reports, dryRun: false, workspaces: true };
// PRV-S4: no old pair installed, no reports folder under its old name.
const noOld = { service: false, timer: false, enabled: false, active: false };
const noReports = { source: { exists: false }, target: { exists: false }, leftover: false };
const facts = { service: null, timer: null, enabled: false, active: false, linger: true, uid: 1000, engine: true, old: noOld, reports: noReports };

test("PRM-S5: a first run writes both units, reloads the manager and enables the timer; a second run plans nothing", () => {
  const plan = planReviewTimer(want, facts);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["writeUserUnit", "writeUserUnit", "userDaemonReload", "enableUserTimer"]);
  assert.equal(plan.actions[3].unit, REVIEW_TIMER);
  const units = reviewUnits(want);
  assert.deepEqual(planReviewTimer(want, { ...facts, service: units.service, timer: units.timer, enabled: true, active: true }).actions, []);
  assert.match(formatPlan("review-timer", plan), /nbs-review\.timer/);
});

test("PRM-S5: refused as root, without the user manager, or when the installed engine lacks the job (a dry run only says so)", () => {
  assert.match(planReviewTimer(want, { ...facts, uid: 0 }).stops.join("\n"), /root/);
  assert.match(planReviewTimer(want, { ...facts, busError: "Failed to connect to bus" }).stops.join("\n"), /login session/);
  assert.match(planReviewTimer(want, { ...facts, unitFolderError: "quoted HOME" }).stops.join("\n"), /quoted HOME/);
  assert.match(planReviewTimer(want, { ...facts, engine: false }).stops.join("\n"), /nbs factory update/);
  const dry = planReviewTimer({ ...want, dryRun: true }, { ...facts, engine: false });
  assert.deepEqual(dry.stops, []);
  assert.match(dry.notes.join("\n"), /engine/);
});

test("PRM-S5: on the old layout (layout not split) nbs review can't run: the timer isn't installed, and that is said", () => {
  const plan = planReviewTimer({ ...want, workspaces: false }, facts);
  assert.deepEqual([plan.stops, plan.actions], [[], []]);
  assert.match(plan.notes.join("\n"), /needs the split layout/);
});

test("PRM-S5: linger off or unknown is noted: the timer then runs only while the user is logged in", () => {
  assert.match(planReviewTimer(want, { ...facts, linger: false }).notes.join("\n"), /linger/);
  assert.match(planReviewTimer(want, { ...facts, linger: null }).notes.join("\n"), /linger/);
});

test("PRM-S5, PRV-R9: review-timer is a user step (never through sudo) that takes the host, and has a dry run; meeting-timer is gone", () => {
  assert.equal(STEPS["review-timer"].root, false);
  assert.equal(STEPS["meeting-timer"], undefined);
  const where = { repoDir: "/r", userNode: "/u/node", factoryNode: "/f/node", host: "box" };
  assert.deepEqual(stepInvocation({ step: "review-timer" }, { ...where, dryRun: false }), { name: "review-timer", command: "/u/node", args: ["/r/ops/review-timer.mjs", "--host", "box"] });
  assert.deepEqual(stepInvocation({ step: "review-timer" }, { ...where, dryRun: true }).args, ["/r/ops/review-timer.mjs", "--host", "box", "--dry-run"]);
});

// PRV-S4 (REV-D7, by: user, 2026-12-11): nbs factory update disables and removes the old nbs-meeting pair, and moves
// <state>/meetings/ to <state>/reviews/ before the new timer can write there.

test("PRV-R9: the old pair is nbs-meeting.{service,timer}, in the same folder", () => {
  assert.equal(OLD_TIMER, "nbs-meeting.timer");
  assert.deepEqual(oldTimerPaths({}, "/home/me"), { service: "/home/me/.config/systemd/user/nbs-meeting.service", timer: "/home/me/.config/systemd/user/nbs-meeting.timer" });
});

test("PRV-R9: an installed old pair is disabled (stopped), both files removed, before the new pair is written and enabled", () => {
  const plan = planReviewTimer(want, { ...facts, old: { service: true, timer: true, enabled: true, active: true } });
  assert.deepEqual(plan.stops, []);
  // Review of PRV-S4 (risk 2): the failed mark cleared too, before the files go.
  assert.deepEqual(plan.actions.map((action) => action.type), ["disableUserTimer", "resetFailedUserUnit", "removeUserUnit", "removeUserUnit", "writeUserUnit", "writeUserUnit", "userDaemonReload", "enableUserTimer"]);
  assert.equal(plan.actions[0].unit, OLD_TIMER);
  assert.deepEqual(plan.actions.slice(2, 4).map((action) => action.path).sort(), [want.oldPaths.service, want.oldPaths.timer].sort());
  assert.equal(plan.actions.at(-1).unit, REVIEW_TIMER);
});

test("PRV-R9: old files left without the timer enabled are removed, and the manager reloaded even when the new pair is in place", () => {
  const units = reviewUnits(want);
  const plan = planReviewTimer(want, { ...facts, service: units.service, timer: units.timer, enabled: true, active: true, old: { service: true, timer: false, enabled: false, active: false } });
  assert.deepEqual(plan.actions, [{ type: "resetFailedUserUnit", unit: "nbs-meeting.service" }, { type: "removeUserUnit", path: want.oldPaths.service }, { type: "userDaemonReload" }]);
});

test("PRV-R9: the old pair is removed on the old layout too, where the new one is not installed", () => {
  const plan = planReviewTimer({ ...want, workspaces: false, reports: null }, { ...facts, reports: null, old: { service: true, timer: true, enabled: true, active: false } });
  assert.deepEqual(plan.actions.map((action) => action.type), ["disableUserTimer", "resetFailedUserUnit", "removeUserUnit", "removeUserUnit", "userDaemonReload"]);
  assert.match(plan.notes.join("\n"), /needs the split layout/);
});

test("PRV-R9: <state>/meetings/ is renamed <state>/reviews/ after the old timer stops and before the new one is enabled", () => {
  const plan = planReviewTimer(want, { ...facts, old: { service: true, timer: true, enabled: true, active: true }, reports: { source: { exists: true, kind: "dir", dev: 1 }, target: { exists: false }, targetDev: 1, leftover: false } });
  assert.deepEqual(plan.stops, []);
  const rename = plan.actions.findIndex((action) => action.type === "renamePath");
  assert.deepEqual(plan.actions[rename], { type: "renamePath", from: `${state}/meetings`, to: `${state}/reviews` });
  assert.ok(rename > plan.actions.findIndex((action) => action.type === "disableUserTimer"), "the old timer stopped first");
  assert.ok(rename < plan.actions.findIndex((action) => action.type === "enableUserTimer"), "moved before the new timer can write");
  // Nothing under the old name: nothing renamed, nothing said about it.
  assert.equal(planReviewTimer(want, facts).actions.some((action) => action.type === "renamePath"), false);
  assert.doesNotMatch(planReviewTimer(want, facts).notes.join("\n"), /meetings/);
});

test("PRV-R9: both folders there with other content: refused, nothing changed (the old timer kept), in a dry run too", () => {
  const both = { source: { exists: true, kind: "dir", dev: 1 }, target: { exists: true, kind: "dir" }, targetDev: 1, leftover: false, matches: false };
  const plan = planReviewTimer(want, { ...facts, old: { service: true, timer: true, enabled: true, active: true }, reports: both });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /\/state\/reviews and \/home\/me\/work\/nbs-instance\/state\/meetings both exist/);
  assert.match(planReviewTimer({ ...want, dryRun: true }, { ...facts, reports: both }).stops.join("\n"), /both exist/);
});

// Review of PRV-S4 (correctness 1, 3, 8; risk 1, 3, 4, 5).
const pending = { source: { exists: true, kind: "dir", dev: 1 }, target: { exists: false }, targetDev: 1, leftover: false, lock: null };
const installedOld = { service: true, timer: true, enabled: true, active: true, serviceActive: false };

test("PRV-R9 (review): the rename waits for a prepare still writing into the old folder: the old service running, or a live lock", () => {
  const running = planReviewTimer(want, { ...facts, old: { ...installedOld, serviceActive: true }, reports: pending });
  assert.deepEqual(running.actions, []);
  assert.match(running.stops.join("\n"), /nbs-meeting\.service is running.*wait for it to end/);
  const locked = planReviewTimer(want, { ...facts, old: installedOld, reports: { ...pending, lock: { holder: "another review is being prepared (nbs review prepare, PID 7, since t): run again when it is done" } } });
  assert.deepEqual(locked.actions, []);
  assert.match(locked.stops.join("\n"), /another review is being prepared.*PID 7.*run again when it is done; it writes into .*\/state\/meetings/);
  const unreadable = planReviewTimer(want, { ...facts, old: installedOld, reports: { ...pending, lock: { unreadable: "EACCES" } } });
  assert.deepEqual(unreadable.actions, []);
  assert.match(unreadable.stops.join("\n"), /the prepare lock in .*\/state\/meetings can't be read \(EACCES\): check it/);
  assert.doesNotMatch(unreadable.stops.join("\n"), /a prepare is running/);
  // Nothing to rename: a running old service is only stopped with its timer (nothing writes into a folder that isn't there).
  assert.deepEqual(planReviewTimer(want, { ...facts, old: { ...installedOld, serviceActive: true } }).stops, []);
});

test("PRV-R9 (review): the old service's failed mark is cleared whenever the pair is retired, before its files go; a running interface is told to restart after the rename", () => {
  const plan = planReviewTimer(want, { ...facts, old: installedOld, reports: pending });
  const types = plan.actions.map((action) => action.type);
  assert.deepEqual(plan.actions[types.indexOf("resetFailedUserUnit")], { type: "resetFailedUserUnit", unit: "nbs-meeting.service" });
  assert.ok(types.indexOf("resetFailedUserUnit") < types.indexOf("removeUserUnit"));
  assert.match(plan.notes.join("\n"), /restart nbs ui if it is running/);
  assert.equal(planReviewTimer(want, facts).actions.some((action) => action.type === "resetFailedUserUnit"), false);
});

test("PRV-R9 (review): a dry run with a rename pending lists it and stops on nothing", () => {
  const plan = planReviewTimer({ ...want, dryRun: true }, { ...facts, old: installedOld, reports: pending });
  assert.deepEqual(plan.stops, []);
  assert.ok(plan.actions.some((action) => action.type === "renamePath"));
});

test("PRV-R9 (review): on the old layout the old pair is retired only as the new one would be installed: not as root, never without the user manager", () => {
  const oldLayout = { ...want, workspaces: false, reports: null };
  const unreachable = planReviewTimer(oldLayout, { ...facts, reports: null, busError: "Failed to connect to bus", old: { ...installedOld, enabled: null, active: null } });
  assert.deepEqual(unreachable.actions, []);
  assert.match(unreachable.stops.join("\n"), /login session/);
  assert.match(planReviewTimer(oldLayout, { ...facts, reports: null, uid: 0, old: installedOld }).stops.join("\n"), /root/);
  // No old pair: nothing to retire, nothing refused.
  assert.deepEqual(planReviewTimer(oldLayout, { ...facts, reports: null, busError: "x" }).stops, []);
});

test("PRV-R9 (review, risk round 2): a oneshot service runs as \"activating\": every running word counts, the stopped ones don't", () => {
  for (const word of ["active", "activating\n", "deactivating", "reloading", "refreshing"]) assert.equal(isRunning(word), true, word);
  for (const word of ["inactive", "failed", "unknown", "", "maintenance"]) assert.equal(isRunning(word), false, word);
});

test("PRV-R9 (review, round 3): the old job left running (nothing to rename) is said, with how to clear its mark if it fails", () => {
  const plan = planReviewTimer(want, { ...facts, old: { ...installedOld, serviceActive: true } });
  assert.deepEqual(plan.stops, []);
  assert.match(plan.notes.join("\n"), /nbs-meeting\.service is still running.*systemctl --user reset-failed nbs-meeting\.service/);
  assert.doesNotMatch(planReviewTimer(want, { ...facts, old: installedOld }).notes.join("\n"), /still running/);
});

// PRV-D6 (confirmed on 2026-12-11): the timer's run refused while a prepare holds the lock is not a failure of the unit.

test("PRV-D6: the review service accepts exit 75, a prepare refused because another one runs, and no other failure", () => {
  const lines = reviewUnits({ hostName: "box" }).service.split("\n");
  assert.deepEqual(lines.filter((line) => line.startsWith("SuccessExitStatus=")), ["SuccessExitStatus=75"]);
  const inService = lines.slice(lines.indexOf("[Service]") + 1);
  assert.ok(inService.includes("SuccessExitStatus=75"), "in [Service], where systemd reads it");
});

test("PRV-D6: nbs factory update rewrites a service installed without it, leaving the timer alone; a second run plans nothing", () => {
  const units = reviewUnits(want);
  const before = units.service.split("\n").filter((line) => !line.startsWith("SuccessExitStatus=")).join("\n");
  const installed = { ...facts, service: before, timer: units.timer, enabled: true, active: true };
  const plan = planReviewTimer(want, installed);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, [{ type: "writeUserUnit", path: want.paths.service, content: units.service }, { type: "userDaemonReload" }]);
  assert.match(formatPlan("review-timer", plan), /nbs-review\.service/);
  assert.deepEqual(planReviewTimer(want, { ...installed, service: plan.actions[0].content }).actions, []);
});
