// PRN-S7 (PRN-R12): the daily systemd user timer that runs prune, as the user.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENGINE_LINK, NODE_BIN } from "./layout.mjs";
import { describeAction, formatPlan } from "./plan.mjs";
import { PRUNE_TIMER, parseManagerEnvironment, planPruneTimer, pruneUnits, stateHomeOf, unitFolderError, userUnitPaths } from "./prune-timer-plan.mjs";

const PATHS = userUnitPaths({ HOME: "/home/me" }, "/home/me");
const WANT = { hostName: "box", stateHome: null, paths: PATHS, dryRun: false };
const units = pruneUnits(WANT);
const installed = { service: units.service, timer: units.timer, enabled: true, active: true, linger: true, uid: 1000, engine: true };

test("PRN-R12: the units live in the user's systemd folder ($XDG_CONFIG_HOME when absolute, else ~/.config)", () => {
  assert.deepEqual(PATHS, { service: "/home/me/.config/systemd/user/nbs-prune.service", timer: "/home/me/.config/systemd/user/nbs-prune.timer" });
  assert.equal(userUnitPaths({ XDG_CONFIG_HOME: "/cfg" }, "/home/me").timer, "/cfg/systemd/user/nbs-prune.timer");
  assert.equal(userUnitPaths({ XDG_CONFIG_HOME: "relative" }, "/home/me").timer, "/home/me/.config/systemd/user/nbs-prune.timer");
  assert.equal(PRUNE_TIMER, "nbs-prune.timer");
});

test("PRN-R12: the service runs the installed engine's prune for real, with the factory's Node, as a one-shot, gently", () => {
  assert.match(units.service, new RegExp(`^ExecStart=${NODE_BIN} ${ENGINE_LINK}/ops/prune\\.mjs --host box$`, "m"));
  assert.doesNotMatch(units.service, /--dry-run/);
  assert.match(units.service, /^Type=oneshot$/m);
  assert.match(units.service, /^NoNewPrivileges=yes$/m);
  assert.match(units.service, /^Nice=\d+$/m);
  assert.match(units.service, /^TimeoutStartSec=/m);
  assert.doesNotMatch(units.service, /^Environment=/m, "no state folder of its own unless the installing session has one");
});

test("PRN-R12, PRN-D15: the state folder the page reads is the one the timer's prune uses", () => {
  assert.match(pruneUnits({ ...WANT, stateHome: "/data/state" }).service, /^Environment=XDG_STATE_HOME=\/data\/state$/m);
  // A value systemd would need quoted is refused, never written half-right.
  assert.match(planPruneTimer({ ...WANT, stateHome: "/data/my state" }, installed).stops.join("\n"), /XDG_STATE_HOME/);
});

test("PRN-R12: the timer fires daily, catches up a missed run, and starts with the user's manager", () => {
  assert.match(units.timer, /^OnCalendar=\*-\*-\* 04:30:00$/m);
  assert.match(units.timer, /^RandomizedDelaySec=30min$/m);
  assert.match(units.timer, /^Persistent=true$/m);
  assert.match(units.timer, /^WantedBy=timers\.target$/m);
  assert.match(units.timer, /^Unit=nbs-prune\.service$/m);
});

test("PRN-R12: nothing installed: both units written, the manager reloaded, the timer enabled and started", () => {
  const plan = planPruneTimer(WANT, { ...installed, service: null, timer: null, enabled: false, active: false });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(
    plan.actions.map((action) => [action.type, action.path ?? action.unit ?? ""]),
    [
      ["writeUserUnit", PATHS.service],
      ["writeUserUnit", PATHS.timer],
      ["userDaemonReload", ""],
      ["enableUserTimer", PRUNE_TIMER],
    ],
  );
  assert.equal(plan.actions[0].content, units.service);
});

test("PRN-R12: idempotent: in place and running, a second run plans nothing", () => {
  const plan = planPruneTimer(WANT, installed);
  assert.deepEqual(plan.actions, []);
  assert.deepEqual(plan.stops, []);
});

test("PRN-R12: a changed service is rewritten and reloaded; a changed timer is also restarted; a stopped one started", () => {
  const service = planPruneTimer(WANT, { ...installed, service: "old" });
  assert.deepEqual(service.actions.map((action) => action.type), ["writeUserUnit", "userDaemonReload"]);
  const timer = planPruneTimer(WANT, { ...installed, timer: "old" });
  assert.deepEqual(timer.actions.map((action) => action.type), ["writeUserUnit", "userDaemonReload", "restartUserTimer"]);
  const stopped = planPruneTimer(WANT, { ...installed, active: false });
  assert.deepEqual(stopped.actions.map((action) => action.type), ["enableUserTimer"]);
  const disabled = planPruneTimer(WANT, { ...installed, enabled: false });
  assert.deepEqual(disabled.actions.map((action) => action.type), ["enableUserTimer"]);
});

test("PRN-R12: the user's systemd that can't be reached stops the plan with what to do", () => {
  const plan = planPruneTimer(WANT, { ...installed, service: null, timer: null, enabled: null, active: null, busError: "Failed to connect to bus: No medium found" });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /systemctl --user.*No medium found.*login session/s);
});

test("PRN-R12: without linger the timer runs only while you are logged in: said, with the command that fixes it", () => {
  assert.match(planPruneTimer(WANT, { ...installed, linger: false }).notes.join("\n"), /only while you are logged in.*nbs factory update/s);
  assert.match(planPruneTimer(WANT, { ...installed, linger: null }).notes.join("\n"), /linger/);
  assert.deepEqual(planPruneTimer(WANT, installed).notes, []);
});

test("PRN-R12: every action is described for the dry run", () => {
  const plan = planPruneTimer(WANT, { ...installed, service: "old", timer: "old", enabled: false, active: false });
  const text = formatPlan("prune-timer", plan);
  assert.match(text, /nbs-prune\.service/);
  assert.match(text, /systemctl --user daemon-reload/);
  assert.match(text, /systemctl --user enable --now nbs-prune\.timer/);
  assert.match(describeAction({ type: "restartUserTimer", unit: PRUNE_TIMER }), /systemctl --user restart nbs-prune\.timer/);
});

test("PRN-R12, CMD-R3 (gate): run as root, the plan stops: the timer is the user's own, never root's", () => {
  const plan = planPruneTimer(WANT, { ...installed, uid: 0, service: null, timer: null, enabled: false, active: false });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /as you, not as root/);
});

test("PRN-R12 (gate): an installed engine without prune.mjs stops a real run, naming nbs factory update; a dry run only says it", () => {
  const real = planPruneTimer(WANT, { ...installed, engine: false });
  assert.deepEqual(real.actions, []);
  assert.match(real.stops.join("\n"), /prune\.mjs.*nbs factory update/s);
  const dry = planPruneTimer({ ...WANT, dryRun: true }, { ...installed, engine: false, service: null, timer: null, enabled: false, active: false });
  assert.deepEqual(dry.stops, []);
  assert.match(dry.notes.join("\n"), /prune\.mjs.*install-host/s);
  assert.equal(dry.actions.length, 4, "a dry run still shows what it would do");
});

test("PRN-R12, PRN-D16 (gate): the unit folder is the user manager's, read from its environment, not the installing shell's", () => {
  assert.deepEqual(parseManagerEnvironment("HOME=/home/me\nXDG_CONFIG_HOME=/cfg\nLANG=C.UTF-8\nODD=a=b\n"), { HOME: "/home/me", XDG_CONFIG_HOME: "/cfg", LANG: "C.UTF-8", ODD: "a=b" });
  assert.deepEqual(parseManagerEnvironment(""), {});
  assert.equal(userUnitPaths(parseManagerEnvironment("XDG_CONFIG_HOME=/cfg\n"), "/home/me").service, "/cfg/systemd/user/nbs-prune.service");
});

test("PRN-D16 (gate): only an absolute XDG_STATE_HOME is carried into the unit", () => {
  assert.equal(stateHomeOf({ XDG_STATE_HOME: "/data/state" }), "/data/state");
  assert.equal(stateHomeOf({ XDG_STATE_HOME: "state" }), null);
  assert.equal(stateHomeOf({}), null);
});

test("PRN-D15 (S7 review): with no state folder of the session, the unit unsets the manager's, so the page and the timer agree", () => {
  assert.match(units.service, /^UnsetEnvironment=XDG_STATE_HOME$/m);
  assert.doesNotMatch(pruneUnits({ ...WANT, stateHome: "/data/state" }).service, /UnsetEnvironment/);
});

test("PRN-D16 (S7 review): a manager's unit folder systemd shows quoted is never guessed: the plan stops", () => {
  assert.equal(unitFolderError({ HOME: "/home/me" }), null);
  assert.match(unitFolderError({ XDG_CONFIG_HOME: "$'/home/a b/cfg'" }), /XDG_CONFIG_HOME.*plain path/);
  const plan = planPruneTimer(WANT, { ...installed, unitFolderError: "quoted" });
  assert.deepEqual(plan.actions, []);
  assert.deepEqual(plan.stops, ["quoted"]);
});
