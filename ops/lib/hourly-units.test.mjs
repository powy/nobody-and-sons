import { test } from "node:test";
import assert from "node:assert/strict";
import { engineDigest, engineFolder } from "./engine.mjs";
import { HOURLY_SERVICE_PATH, HOURLY_TIMER_PATH, hourlyNowCommands, hourlyNowFailure, hourlyNowRefusal, hourlyServiceUnit, hourlyTimerUnit, planHourlyService } from "./hourly-units.mjs";
import { ENGINE_LINK } from "./layout.mjs";

const config = { hostName: "box", root: "/srv/x" };

test("HRLY-R5: the service: oneshot as factory, the factory's Node on the installed engine, the host named", () => {
  const unit = hourlyServiceUnit(config, "192.168.122.0/24");
  assert.match(unit, /^Type=oneshot$/m);
  assert.match(unit, /^User=factory$/m);
  assert.match(unit, /^ExecStart=\/opt\/nbs\/node\/bin\/node \/opt\/nbs\/engine\/ops\/hourly\.mjs --host box$/m);
});

test("HRLY-R5: the service is limited in time and sandboxed: only the factory's root folder is writable", () => {
  const unit = hourlyServiceUnit(config, "192.168.122.0/24");
  assert.match(unit, /^TimeoutStartSec=15min$/m);
  for (const line of ["NoNewPrivileges=yes", "ProtectSystem=strict", "ProtectHome=yes", "PrivateTmp=yes", "ReadWritePaths=/srv/x"]) assert.match(unit, new RegExp(`^${line}$`, "m"));
  // Nothing shared with the host outside the root folder (/dev/shm, IPC).
  for (const line of ["PrivateDevices=yes", "PrivateIPC=yes", "ProtectKernelTunables=yes", "ProtectKernelModules=yes", "ProtectControlGroups=yes", "RestrictSUIDSGID=yes", "CapabilityBoundingSet="])
    assert.match(unit, new RegExp(`^${line}$`, "m"));
});

test("HRLY-R5, HRLY-D10: the network: only the VMs' own (the copy), libvirt's local socket (their state), nothing else", () => {
  const unit = hourlyServiceUnit(config, "192.168.122.0/24");
  assert.doesNotMatch(unit, /^PrivateNetwork=/m);
  assert.match(unit, /^IPAddressDeny=any$/m);
  assert.match(unit, /^IPAddressAllow=192\.168\.122\.0\/24$/m);
  assert.match(unit, /^RestrictAddressFamilies=AF_UNIX AF_INET$/m);
  // The key's folder is read, never written, by the pass.
  assert.match(unit, /^ReadWritePaths=\/srv\/x$/m);
  assert.ok(!unit.split("\n").some((line) => line.startsWith("ReadWritePaths=") && line.includes("vm-keys")));
});

test("HRLY-R5, HRLY-D10: with no VM network known, the service keeps no network at all, and install-host says the copy waits", () => {
  const unit = hourlyServiceUnit(config, null);
  assert.match(unit, /^PrivateNetwork=yes$/m);
  assert.doesNotMatch(unit, /^IPAddressAllow=/m);
  const plan = planHourlyService(config, "/home/me/nbs", { ...installed, vmNetwork: null, units: { service: unit, timer: hourlyTimerUnit() } });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes.join("\n"), /libvirt network default.*copy/);
});

test("HRLY-D10: a VM network that appears (or changes) rewrites the service", () => {
  const plan = planHourlyService(config, "/home/me/nbs", { ...installed, vmNetwork: "192.168.122.0/24", units: { service: hourlyServiceUnit(config, null), timer: hourlyTimerUnit() } });
  assert.deepEqual(plan.actions.map((action) => action.type), ["replaceFile", "daemonReload"]);
});

test("HRLY-R5: the timer: hourly, persistent, wanted by timers.target", () => {
  const unit = hourlyTimerUnit();
  assert.match(unit, /^OnCalendar=hourly$/m);
  assert.match(unit, /^Persistent=true$/m);
  assert.match(unit, /^WantedBy=timers\.target$/m);
  assert.equal(HOURLY_SERVICE_PATH, "/etc/systemd/system/nbs-hourly.service");
  assert.equal(HOURLY_TIMER_PATH, "/etc/systemd/system/nbs-hourly.timer");
});

const files = [{ path: "ops/hourly.mjs", content: "x" }];
const digest = engineDigest(files);
const folderName = engineFolder(digest).split("/").pop();
const linkTo = (target) => ({ exists: true, isSymlink: true, target });
const noLink = { exists: false };
const installed = {
  engine: { files, notFolders: [], notRegular: [], link: linkTo(folderName), folderExists: true },
  units: { service: hourlyServiceUnit(config, "192.168.122.0/24"), timer: hourlyTimerUnit() },
  timer: { enabled: true, active: true },
  vmNetwork: "192.168.122.0/24",
};

test("HRLY-R5: everything in place plans nothing (idempotent)", () => {
  assert.deepEqual(planHourlyService(config, "/home/me/nbs", installed).actions, []);
});

test("HRLY-R5, HRLY-D4: a fresh host: engine copied, link pointed, units written, systemd reloaded, timer enabled and started", () => {
  const plan = planHourlyService(config, "/home/me/nbs", { engine: { files, notFolders: [], notRegular: [], link: noLink, folderExists: false }, units: { service: null, timer: null }, timer: { enabled: false, active: false }, vmNetwork: "192.168.122.0/24" });
  assert.deepEqual(plan.actions.map((action) => action.type), ["installEngine", "pointLink", "createFile", "createFile", "daemonReload", "enableTimer"]);
  assert.equal(plan.actions[0].source, "/home/me/nbs");
  assert.equal(plan.actions[0].target, engineFolder(digest));
  assert.deepEqual(plan.actions[0].files, ["ops/hourly.mjs"]);
  // Readable by all, whatever the umask or the checkout's modes (root's: install-host runs as root).
  assert.equal(plan.actions[0].dirMode, 0o755);
  assert.equal(plan.actions[0].fileMode, 0o644);
  // Copied into a staging folder, renamed into place: an interrupted copy never leaves a half-filled engine folder.
  assert.equal(plan.actions[0].staging, `${engineFolder(digest)}.nbs-new`);
  assert.deepEqual(plan.actions[1], { type: "pointLink", link: ENGINE_LINK, target: folderName });
});

test("HRLY-D4: a changed checkout installs a new engine folder and points the link to it; the units stay", () => {
  const changed = [{ path: "ops/hourly.mjs", content: "y" }];
  const plan = planHourlyService(config, "/r", { ...installed, engine: { ...installed.engine, files: changed, folderExists: false } });
  assert.deepEqual(plan.actions.map((action) => action.type), ["installEngine", "pointLink"]);
});

test("HRLY-D4: an engine folder already there (an earlier version back) is only pointed to", () => {
  const plan = planHourlyService(config, "/r", { ...installed, engine: { ...installed.engine, link: linkTo("engine-other") } });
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

test("HRLY-D4: the link right but its folder gone (removed by hand): the engine is copied again", () => {
  const plan = planHourlyService(config, "/r", { ...installed, engine: { ...installed.engine, folderExists: false } });
  assert.deepEqual(plan.actions.map((action) => action.type), ["installEngine"]);
});

test("HRLY-D4: /opt/nbs/engine there but not a link stops the script, like the Node link", () => {
  const plan = planHourlyService(config, "/r", { ...installed, engine: { ...installed.engine, link: { exists: true, isSymlink: false } } });
  assert.equal(plan.actions.length, 0);
  assert.match(plan.stops.join("\n"), /\/opt\/nbs\/engine exists and is not a symlink/);
});

test("HRLY-D4: a link (or any non-regular entry) inside ops or config stops the script: never skipped, never followed", () => {
  const plan = planHourlyService(config, "/r", { ...installed, engine: { ...installed.engine, notRegular: ["ops/lib", "config/hosts/box.json"] } });
  assert.equal(plan.actions.length, 0);
  assert.match(plan.stops.join("\n"), /\/r\/ops\/lib is not a regular file or folder/);
  assert.match(plan.stops.join("\n"), /\/r\/config\/hosts\/box\.json is not a regular file or folder/);
});

test("HRLY-D4: ops or config not a real folder in the checkout (a link) stops the script: root never follows it", () => {
  const plan = planHourlyService(config, "/r", { ...installed, engine: { ...installed.engine, notFolders: ["config"] } });
  assert.equal(plan.actions.length, 0);
  assert.match(plan.stops.join("\n"), /\/r\/config is not a folder/);
});

test("HRLY-D9, HRLY-D10: what a VM sends is bounded by the kernel: one file, memory, processes; new files are 640/750", () => {
  const unit = hourlyServiceUnit(config, "192.168.122.0/32 192.168.122.2/31");
  for (const line of ["LimitFSIZE=210M", "MemoryMax=1G", "OOMPolicy=continue", "TasksMax=64", "UMask=0027", "RestrictNamespaces=yes", "LockPersonality=yes", "SystemCallArchitectures=native"]) assert.match(unit, new RegExp(`^${line}$`, "m"));
  assert.match(unit, /^IPAddressAllow=192\.168\.122\.0\/32 192\.168\.122\.2\/31$/m);
});

test("TS-D9: a missing root package.json stops the script: the engine's .ts modules need its \"type\"", () => {
  const plan = planHourlyService(config, "/r", { ...installed, engine: { ...installed.engine, missing: ["package.json"] } });
  assert.equal(plan.actions.length, 0);
  assert.match(plan.stops.join("\n"), /\/r\/package\.json is missing/);
});

test("LAY-R5: with the split layout, the one writable folder is exchange/, never the root, factory's home or a project's own line", () => {
  const moved = { hostName: "box", root: "/home/me/work", layout: "split", libvirtPool: "nbs", projects: [{ name: "shop" }, { name: "blog" }] };
  const unit = hourlyServiceUnit(moved, "192.168.122.0/24");
  assert.deepEqual(unit.split("\n").filter((line) => line.startsWith("ReadWritePaths=")), ["ReadWritePaths=/home/me/work/exchange"]);
  // ProtectHome=yes would hide a root under /home: an empty /home (tmpfs), the root an empty read-only tmpfs, only
  // exchange/ bound in: nothing else of any home, nor the user's projects/ and nbs-instance/, is visible.
  assert.match(unit, /^ProtectHome=tmpfs$/m);
  assert.deepEqual(unit.split("\n").filter((line) => line.startsWith("BindPaths=")), ["BindPaths=/home/me/work/exchange"]);
  assert.ok(!/\/var\/lib\/factory|projects|nbs-instance|shop|blog/.test(unit.split("\n").filter((line) => /^(ReadWritePaths|BindPaths)=/.test(line)).join("\n")));
  assert.match(hourlyServiceUnit(config, "192.168.122.0/24"), /^ProtectHome=yes$/m, "without the setting, as before");
});

test("LAY-R5: a project added after install-host needs no new unit: the unit is the same whatever the projects", () => {
  const moved = { hostName: "box", root: "/srv/nobody-and-sons", layout: "split", libvirtPool: "nbs" };
  assert.equal(hourlyServiceUnit({ ...moved, projects: [{ name: "shop" }] }, "192.168.122.0/24"), hourlyServiceUnit({ ...moved, projects: [{ name: "shop" }, { name: "blog" }] }, "192.168.122.0/24"));
  assert.equal(hourlyServiceUnit({ ...moved, projects: [] }, null), hourlyServiceUnit({ ...moved, projects: [{ name: "shop" }] }, null));
});

test("WS-R5 (S3b review), LAY-R5: with the split layout, the root is an empty read-only tmpfs under the bound exchange/, in or outside /home", () => {
  for (const root of ["/home/me/work", "/scald/work"]) {
    const unit = hourlyServiceUnit({ hostName: "box", root, layout: "split", libvirtPool: "nbs", projects: [{ name: "shop" }] }, "192.168.122.0/24").split("\n");
    const tmpfs = unit.indexOf(`TemporaryFileSystem=${root}:ro`);
    assert.ok(tmpfs > 0, root);
    assert.ok(tmpfs < unit.indexOf(`BindPaths=${root}/exchange`), "before the bound folder");
  }
  assert.doesNotMatch(hourlyServiceUnit({ hostName: "box", root: "/srv/x" }, "192.168.122.0/24"), /TemporaryFileSystem=/, "without the setting, as before");
});

test("LOGS-D6: a copy on demand starts the hourly service; while a pass runs, a second one after it (the running one may have copied the project before now)", () => {
  const start = ["sudo", "systemctl", "start", "nbs-hourly.service"];
  for (const state of ["inactive", "failed", "active", "unknown"]) assert.deepEqual(hourlyNowCommands(state), [start], state);
  assert.deepEqual(hourlyNowCommands("activating"), [start, start]);
  assert.deepEqual(hourlyNowCommands(""), [start, start], "systemctl gave no answer: a pass may be running");
  assert.deepEqual(hourlyNowCommands("activating\n"), [start, start], "systemctl's output, its newline kept");
});

test("LOGS-D6 (review S3): without a terminal, sudo never waits for a password", () => {
  assert.deepEqual(hourlyNowCommands("inactive", { interactive: false }), [["sudo", "-n", "systemctl", "start", "nbs-hourly.service"]]);
  assert.equal(hourlyNowCommands("activating", { interactive: false }).length, 2);
});

test("LOGS-D6 (review B1, M3): the pass isn't started for a project the installed engine doesn't declare, nor with the timer held", () => {
  assert.equal(hourlyNowRefusal("shop", { projects: ["shop"], timerState: "enabled\n" }), null);
  assert.match(hourlyNowRefusal("shop", { projects: ["blog"], timerState: "enabled" }), /shop isn't declared.*nbs factory update/);
  assert.match(hourlyNowRefusal("shop", { projects: null, timerState: "enabled" }), /can't be read.*nbs factory update/);
  assert.match(hourlyNowRefusal("shop", { projects: ["shop"], timerState: "disabled\n" }), /timer is held/);
});

test("LOGS-D6 (review S1, S2): an on-demand pass's failure names the cause, or where the pass's lines are", () => {
  const words = ["sudo", "systemctl", "start", "nbs-hourly.service"];
  assert.match(hourlyNowFailure(words, 5, "2026-12-09 14:00:00 UTC"), /isn't installed.*nbs factory update/);
  const other = hourlyNowFailure(words, 1, "2026-12-09 14:00:00 UTC");
  assert.match(other, /ended with 1/);
  assert.match(other, /journalctl -u nbs-hourly\.service --since "2026-12-09 14:00:00 UTC"/);
  assert.match(hourlyNowFailure(words, null, "x"), /didn't run/);
});
