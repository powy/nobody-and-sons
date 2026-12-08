import { test } from "node:test";
import assert from "node:assert/strict";
import { combinePlans, describeAction, formatPlan, planPath } from "./plan.mjs";

const desiredDir = { path: "/srv/nbs", kind: "dir", owner: "factory", group: "factory", mode: 0o750 };
const exactly = { exists: true, kind: "dir", owner: "factory", group: "factory", mode: 0o750 };

test("HOST-R6: a missing directory is created", () => {
  assert.deepEqual(planPath(desiredDir, { exists: false }).actions, [{ type: "createDir", ...desiredDir }]);
});

test("HOST-R6: a missing file is created with its content", () => {
  const desired = { path: "/x/authorized_keys", kind: "file", owner: "factory", group: "factory", mode: 0o600, content: "" };
  assert.deepEqual(planPath(desired, { exists: false }).actions, [{ type: "createFile", ...desired }]);
});

test("HOST-R6: a path already as desired plans nothing", () => {
  assert.deepEqual(planPath(desiredDir, exactly), { stops: [], actions: [], notes: [] });
});

test("HOST-R6: a wrong owner or mode is fixed, never recreated", () => {
  for (const observed of [{ ...exactly, owner: "root" }, { ...exactly, group: "root" }, { ...exactly, mode: 0o755 }]) {
    const { actions } = planPath(desiredDir, observed);
    assert.equal(actions.length, 1);
    assert.equal(actions[0].type, "fixOwnerMode");
  }
  assert.match(describeAction(planPath(desiredDir, { ...exactly, mode: 0o777 }).actions[0]), /factory:factory 777 → factory:factory 750/);
});

test("HOST-R6: a file where a directory should be stops the script", () => {
  const plan = planPath(desiredDir, { ...exactly, kind: "file" });
  assert.equal(plan.actions.length, 0);
  assert.match(plan.stops[0], /\/srv\/nbs exists but is not a directory/);
});

test("HOST-R1: a path unreadable without root becomes a note, not an action", () => {
  const plan = planPath(desiredDir, { unreadable: true });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes[0], /without root/);
});

test("combinePlans keeps order", () => {
  const combined = combinePlans({ stops: ["a"], actions: [1], notes: [] }, { stops: [], actions: [2], notes: ["n"] });
  assert.deepEqual(combined, { stops: ["a"], actions: [1, 2], notes: ["n"] });
});

test("HOST-R1: the printed plan says 'Nothing to do.' when there is no action", () => {
  assert.equal(formatPlan("install-host", { stops: [], actions: [], notes: [] }), "install-host\n\nNothing to do.");
});

test("HOST-R1: the printed plan lists stops, numbered actions and notes", () => {
  const text = formatPlan("t", { stops: ["no kvm"], actions: [{ type: "createDir", ...desiredDir }], notes: ["hello"] });
  assert.equal(text, "t\n\nCannot continue:\n  - no kvm\n\nPlan:\n  1. create directory /srv/nbs (factory:factory 750)\n\nNotes:\n  - hello");
});

test("HOST-R1: a plan that stops does not also say 'Nothing to do.'", () => {
  assert.equal(formatPlan("t", { stops: ["no"], actions: [], notes: [] }), "t\n\nCannot continue:\n  - no\n");
});

test("describeAction refuses an unknown action", () => {
  assert.throws(() => describeAction({ type: "nope" }), /unknown action type/);
});

test("IMG-R16, R17: the dry run describes the prune, the pool refresh and the space check", () => {
  assert.equal(describeAction({ type: "removeImageFiles", stamp: "20261204T1346Z", paths: ["/vm/nbs-base-20261204T1346Z.json", "/vm/nbs-base-20261204T1346Z.qcow2"], bytes: 6.5 * 2 ** 30 }), "remove build 20261204T1346Z (6.5 GiB): /vm/nbs-base-20261204T1346Z.json, /vm/nbs-base-20261204T1346Z.qcow2");
  assert.equal(
    describeAction({ type: "removeRunLogs", dir: "/s/nbs/ui-runs", paths: ["/s/nbs/ui-runs/a_real.log", "/s/nbs/ui-runs/b_dry-run.log"], bytes: 3 * 2 ** 20 }),
    "remove 2 run logs of the interface (3 MiB) in /s/nbs/ui-runs: a_real.log, b_dry-run.log",
    "PRN-R5",
  );
  assert.equal(describeAction({ type: "refreshPool", pool: "default" }), "refresh libvirt pool default");
  assert.match(describeAction({ type: "checkFreeSpace", path: "/vm", needBytes: 14 * 2 ** 30 }), /\/vm has 14\.0 GiB free, else stop before the build/);
});

test("IMG-R18: the dry run says a published build's seed is removed", () => {
  assert.match(describeAction({ type: "publishImage", successMarker: "OK", target: "/vm/i.qcow2", manifestPath: "/vm/i.json", pool: "p" }), /seed/);
});
