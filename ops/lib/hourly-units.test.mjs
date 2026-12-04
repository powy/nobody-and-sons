import { test } from "node:test";
import assert from "node:assert/strict";
import { ENGINE_LINK, HOURLY_SERVICE_PATH, HOURLY_TIMER_PATH, engineDigest, engineFolder, hourlyServiceUnit, hourlyTimerUnit, isEngineFile, planHourlyService } from "./hourly-units.mjs";

const config = { hostName: "box", root: "/srv/x" };

test("HRLY-R5: the service: oneshot as factory, the factory's Node on the installed engine, the host named", () => {
  const unit = hourlyServiceUnit(config);
  assert.match(unit, /^Type=oneshot$/m);
  assert.match(unit, /^User=factory$/m);
  assert.match(unit, /^ExecStart=\/opt\/nbs\/node\/bin\/node \/opt\/nbs\/engine\/ops\/hourly\.mjs --host box$/m);
  assert.equal(ENGINE_LINK, "/opt/nbs/engine");
});

test("HRLY-R5: the service is limited in time and sandboxed: only the factory's root folder is writable", () => {
  const unit = hourlyServiceUnit(config);
  assert.match(unit, /^TimeoutStartSec=15min$/m);
  for (const line of ["NoNewPrivileges=yes", "ProtectSystem=strict", "ProtectHome=yes", "PrivateTmp=yes", "ReadWritePaths=/srv/x"]) assert.match(unit, new RegExp(`^${line}$`, "m"));
});

test("HRLY-R5: the timer: hourly, persistent, wanted by timers.target", () => {
  const unit = hourlyTimerUnit();
  assert.match(unit, /^OnCalendar=hourly$/m);
  assert.match(unit, /^Persistent=true$/m);
  assert.match(unit, /^WantedBy=timers\.target$/m);
  assert.equal(HOURLY_SERVICE_PATH, "/etc/systemd/system/nbs-hourly.service");
  assert.equal(HOURLY_TIMER_PATH, "/etc/systemd/system/nbs-hourly.timer");
});

test("HRLY-D4: the engine is ops/ without its tests, and config/", () => {
  for (const path of ["ops/hourly.mjs", "ops/lib/to-review.mjs", "ops/gate/git-gate.mjs", "config/defaults.json", "config/hosts/box.json"]) assert.ok(isEngineFile(path), path);
  for (const path of ["ops/lib/to-review.test.mjs", "ops/lib/hourly.integration.mjs", "ops/lib/host-copy.testhost.mjs", "docs/design.md", "kit/x.mjs", "config/README.md", "ops/../etc/passwd"]) assert.ok(!isEngineFile(path), path);
});

test("HRLY-D4: the digest covers each file's path and content, in any listing order; the folder is named by it", () => {
  const a = engineDigest([{ path: "ops/a.mjs", content: "1" }, { path: "ops/b.mjs", content: "2" }]);
  assert.equal(a, engineDigest([{ path: "ops/b.mjs", content: "2" }, { path: "ops/a.mjs", content: "1" }]));
  assert.notEqual(a, engineDigest([{ path: "ops/a.mjs", content: "2" }, { path: "ops/b.mjs", content: "1" }]));
  assert.notEqual(a, engineDigest([{ path: "ops/a.mjs", content: "12" }, { path: "ops/b.mjs", content: "" }]));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(engineFolder(a), `/opt/nbs/engine-${a.slice(0, 16)}`);
});

const files = [{ path: "ops/hourly.mjs", content: "x" }];
const digest = engineDigest(files);
const installed = {
  engine: { files, linkTarget: engineFolder(digest).split("/").pop(), folderExists: true },
  units: { service: hourlyServiceUnit(config), timer: hourlyTimerUnit() },
  timer: { enabled: true, active: true },
};

test("HRLY-R5: everything in place plans nothing (idempotent)", () => {
  assert.deepEqual(planHourlyService(config, "/home/me/nbs", installed).actions, []);
});

test("HRLY-R5, HRLY-D4: a fresh host: engine copied, link pointed, units written, systemd reloaded, timer enabled and started", () => {
  const plan = planHourlyService(config, "/home/me/nbs", { engine: { files, linkTarget: null, folderExists: false }, units: { service: null, timer: null }, timer: { enabled: false, active: false } });
  assert.deepEqual(plan.actions.map((action) => action.type), ["installEngine", "pointLink", "createFile", "createFile", "daemonReload", "enableTimer"]);
  assert.equal(plan.actions[0].source, "/home/me/nbs");
  assert.equal(plan.actions[0].target, engineFolder(digest));
  assert.deepEqual(plan.actions[0].files, ["ops/hourly.mjs"]);
  // Root's, readable by all, whatever the umask or the checkout's modes.
  assert.equal(plan.actions[0].owner, "root");
  assert.equal(plan.actions[0].dirMode, 0o755);
  assert.equal(plan.actions[0].fileMode, 0o644);
  // Copied into a staging folder, renamed into place: an interrupted copy never leaves a half-filled engine folder.
  assert.equal(plan.actions[0].staging, `${engineFolder(digest)}.nbs-new`);
  assert.deepEqual(plan.actions[1], { type: "pointLink", link: ENGINE_LINK, target: engineFolder(digest).split("/").pop() });
});

test("HRLY-D4: a changed checkout installs a new engine folder and points the link to it; the units stay", () => {
  const changed = [{ path: "ops/hourly.mjs", content: "y" }];
  const plan = planHourlyService(config, "/r", { ...installed, engine: { files: changed, linkTarget: installed.engine.linkTarget, folderExists: false } });
  assert.deepEqual(plan.actions.map((action) => action.type), ["installEngine", "pointLink"]);
});

test("HRLY-D4: an engine folder already there (an earlier version back) is only pointed to", () => {
  const plan = planHourlyService(config, "/r", { ...installed, engine: { files, linkTarget: "engine-other", folderExists: true } });
  assert.deepEqual(plan.actions.map((action) => action.type), ["pointLink"]);
});

test("HRLY-R5: a changed unit is replaced and systemd reloaded; a timer stopped or disabled is enabled and started", () => {
  const plan = planHourlyService(config, "/r", { ...installed, units: { ...installed.units, service: "old" } });
  assert.deepEqual(plan.actions.map((action) => action.type), ["replaceFile", "daemonReload"]);
  assert.deepEqual(planHourlyService(config, "/r", { ...installed, timer: { enabled: true, active: false } }).actions.map((action) => action.type), ["enableTimer"]);
});

test("HRLY-R5: the units are root's, 644", () => {
  const plan = planHourlyService(config, "/r", { ...installed, units: { service: null, timer: null } });
  for (const action of plan.actions.filter((each) => each.type === "createFile")) {
    assert.equal(action.owner, "root");
    assert.equal(action.mode, 0o644);
  }
});
