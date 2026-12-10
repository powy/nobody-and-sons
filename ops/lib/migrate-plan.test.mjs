import { test } from "node:test";
import assert from "node:assert/strict";
import { STEPS } from "./nbs-steps.mjs";
import { migrationReport, migrationSteps, migrationStops } from "./migrate-plan.mjs";

// WS-R10, WS-S5b: the migration, run as the user: its stops, its steps (root ones through sudo), its report.
// LAY-R8 (LAY-S5a): migrate-layout --from <old root>; config.root is the new root. The host names its pool (the VM
// files' move into vms/ is LAY-S5b).
const config = { hostName: "box", root: "/srv/nobody-and-sons", layout: "split", libvirtPool: "scald", projects: [{ name: "shop" }, { name: "blog" }] };
const context = { repoDir: "/home/me/nbs", userNode: "/usr/bin/node", factoryNode: "/opt/nbs/node/bin/node", host: "box", dryRun: false, timerActive: true, from: "/srv/nbs" };
// Review of LAY-S5a (C-B1, S2): what --from holds (at least one declared project's old copy) and the move's record.
const quiet = { from: "/srv/nbs", oldLayout: { folder: "dir", found: true }, record: null, uid: 1000, vmStates: { shop: "shut off", blog: null }, hourlyActive: false, poolLock: null };
const node = "/opt/nbs/node/bin/node";
const script = (name) => `/home/me/nbs/ops/${name}.mjs`;

// The timer is disabled, not only stopped: a reboot mid-migration must not start the old engine (review); install-host
// enables it again (enableTimer, when not both enabled and active).
// LAY-D9 (the director's decision, by: agent): the record before any move; the user's run logs moved right after it
// (the record step makes nbs-instance/, which lets the user's writers write there: into folders already moved); each
// move-workspace's targets recorded as moved once its sudo step has exited 0, by the user's migrate-layout.
test("WS-R10, LAY-R8, D9: the steps: the timer held, every move checked (dry runs) before any, the old root recorded, the user's run logs moved, each project's move then its record, install-host (which starts the timer again), the forced commands rewritten; --from given to each", () => {
  const steps = migrationSteps(config, context);
  assert.deepEqual(
    steps.map((step) => [step.name, step.command, ...step.args]),
    [
      ["hold the hourly timer", "sudo", "systemctl", "disable", "--now", "nbs-hourly.timer"],
      ["check move-user-state", "/usr/bin/node", script("move-user-state"), "--from", "/srv/nbs", "--host", "box", "--dry-run"],
      ["check move-workspace", "sudo", node, script("move-workspace"), "shop", "--from", "/srv/nbs", "--host", "box", "--dry-run"],
      ["check move-workspace", "sudo", node, script("move-workspace"), "blog", "--from", "/srv/nbs", "--host", "box", "--dry-run"],
      // Review of the LAY-S5a tests, m1: the old root recorded before the first move, so a resume finds it (LAY-D8, D9).
      ["record the old root", "/usr/bin/node", script("move-user-state"), "--from", "/srv/nbs", "--record-only", "--host", "box"],
      ["move-user-state", "/usr/bin/node", script("move-user-state"), "--from", "/srv/nbs", "--host", "box"],
      ["move-workspace", "sudo", node, script("move-workspace"), "shop", "--from", "/srv/nbs", "--host", "box"],
      ["record the moves of shop", "/usr/bin/node", script("move-user-state"), "--from", "/srv/nbs", "--record-moved", "shop", "--host", "box"],
      ["move-workspace", "sudo", node, script("move-workspace"), "blog", "--from", "/srv/nbs", "--host", "box"],
      ["record the moves of blog", "/usr/bin/node", script("move-user-state"), "--from", "/srv/nbs", "--record-moved", "blog", "--host", "box"],
      ["install-host", "sudo", node, script("install-host"), "--host", "box"],
      ["rewrite-gate-keys", "sudo", node, script("rewrite-gate-keys"), "--from", "/srv/nbs", "--host", "box"],
    ],
  );
  assert.deepEqual(STEPS["move-user-state"], { script: "move-user-state.mjs", root: false, takesHost: true });
  assert.deepEqual(STEPS["move-workspace"], { script: "move-workspace.mjs", root: true, takesHost: true });
  assert.deepEqual(STEPS["rewrite-gate-keys"], { script: "rewrite-gate-keys.mjs", root: true, takesHost: true });
});

test("WS-R10: a dry run runs each script's own --dry-run as the user, leaves the timer alone, skips the checks (the moves' dry runs are them)", () => {
  const dry = migrationSteps(config, { ...context, dryRun: true });
  // Review of LAY-S5a (S1): the record steps of the projects too: a dry run has no record to append to.
  assert.deepEqual(dry.filter((step) => step.skip).map((step) => step.name), ["hold the hourly timer", "check move-user-state", "check move-workspace", "check move-workspace", "record the moves of shop", "record the moves of blog"]);
  assert.ok(dry.filter((step) => !step.skip).every((step) => step.command === "/usr/bin/node" && step.args.at(-1) === "--dry-run"));
  const dryStopped = migrationSteps(config, { ...context, dryRun: true, timerActive: false });
  assert.equal(dryStopped.some((step) => /timer/.test(step.name)), false, "a dry run with a stopped timer has no timer step");
  // A real run always disables it, even one found stopped (an enabled but stopped timer would start after a reboot);
  // disabling a disabled timer changes nothing, and install-host enables it at its end.
  const realStopped = migrationSteps(config, { ...context, timerActive: false });
  assert.deepEqual(realStopped[0], { name: "hold the hourly timer", command: "sudo", args: ["systemctl", "disable", "--now", "nbs-hourly.timer"] });
});

test("WS-R10: stops before any step: no setting, run as root, the instance pool not yet holding the VMs, a VM not shut off or unknown, the hourly pass running or unknown, the pool's lock held or unread", () => {
  assert.deepEqual(migrationStops(config, quiet), []);
  const cases = [
    [{ ...config, layout: undefined }, quiet, /layout is not split in the host file: set layout: "split" there, then run migrate-layout --from <old root>/],
    [config, { ...quiet, uid: 0 }, /migrate-layout runs as you, not as root/],
    // LAY-S5b: a host file naming no pool needs --from-pool (the pool the VMs are in), the old "not built yet" stop gone.
    [{ ...config, libvirtPool: "nbs" }, quiet, /the host file names no pool: give --from-pool <pool>, the pool your VMs are in \(the host file's libvirt\.pool before the move removed it, LAY-Q6\)/],
    [config, { ...quiet, from: undefined }, /--from <old root> is needed/],
    [config, { ...quiet, from: "/srv/nobody-and-sons/old" }, /--from \/srv\/nobody-and-sons\/old overlaps the new root/],
    [config, { ...quiet, from: "nbs" }, /--from nbs: an absolute path/],
    [config, { ...quiet, vmStates: { shop: "running", blog: null } }, /VM nbs-shop is running: shut it down \(nbs stop shop\)/],
    [config, { ...quiet, vmStates: { shop: "unknown", blog: null } }, /VM nbs-shop's state can't be read/],
    [config, { ...quiet, hourlyActive: true }, /hourly pass is running/],
    [config, { ...quiet, hourlyActive: null }, /hourly pass's state can't be read/],
    [config, { ...quiet, poolLock: { what: "prune", pid: 4242, started: "2026-12-08T08:00:00Z" } }, /pool scald is locked by prune \(pid 4242/],
    [config, { ...quiet, poolLock: "unknown" }, /pool scald's lock can't be read/],
  ];
  for (const [conf, facts, reason] of cases) assert.match(migrationStops(conf, facts).join("\n"), reason);
});

test("WS-R10, LAY-D9: the report: provision-vm for each VM before its director resumes, the old root and the left copies named and kept, a later run counting the recorded ones as moved (nothing to remove first)", () => {
  const report = migrationReport(config, { ok: true, failed: null, held: true, from: "/srv/nbs" }).join("\n");
  assert.match(report, /node ops\/provision-vm\.mjs shop.*before its director resumes/);
  // Review of LAY-S6 (B1): provision-vm needs the VM running, without its director (nbs start would push to the old path).
  assert.match(report, /virsh --connect qemu:\/\/\/system start nbs-shop.*then run node ops\/provision-vm\.mjs shop before its director resumes \(node ops\/nbs\.mjs start shop\)/);
  assert.match(report, /node ops\/provision-vm\.mjs blog/);
  assert.match(report, /\/srv\/nbs is left \(factory's\).*remove it yourself/);
  assert.doesNotMatch(report, /\/srv\/nobody-and-sons is left/, "the old root is --from's, not the new root");
  assert.match(report, /The copies left behind are kept: a later run counts those recorded as moved in .*nbs-instance\/state\/moved-from\.json as done; nothing has to be removed for it/);
  assert.doesNotMatch(report, /remove it first/);
  assert.doesNotMatch(report, /timer/);
});

test("WS-R10: after a failure, the timer: still held before install-host, maybe held at install-host, started after it", () => {
  // Review of LAY-S6 (B3): giving the move up only while nothing has changed (the run stopped at its checks); from the
  // record on, files may have moved: fix and run again.
  for (const failed of ["check move-user-state", "check move-checkouts", "check move-workspace", "check move-vm-files"]) {
    assert.match(migrationReport(config, { ok: false, failed, held: true, from: "/srv/nbs" }).join("\n"), /hourly timer is still held \(disabled\).*nothing has moved yet.*to give the migration up, sudo systemctl enable --now nbs-hourly\.timer/, failed);
  }
  for (const failed of ["record the old root", "move-user-state", "move-checkouts", "move-workspace", "record the moves of shop", "move-vm-files", DROP]) {
    const report = migrationReport(config, { ok: false, failed, held: true, from: "/srv/nbs" }).join("\n");
    assert.match(report, /hourly timer is still held \(disabled\).*files may have moved: fix what the step names and run the same command again/, failed);
    assert.doesNotMatch(report, /give the migration up/, failed);
  }
  assert.match(migrationReport(config, { ok: false, failed: "hold the hourly timer", held: true, from: "/srv/nbs" }).join("\n"), /hourly timer may still be held: check systemctl is-enabled nbs-hourly\.timer.*to give the migration up, sudo systemctl enable --now nbs-hourly\.timer/);
  const atInstall = migrationReport(config, { ok: false, failed: "install-host", held: true, from: "/srv/nbs" }).join("\n");
  assert.match(atInstall, /hourly timer may still be held: check systemctl is-enabled nbs-hourly\.timer.*the next run's install-host enables it again/);
  assert.doesNotMatch(atInstall, /give the migration up/);
  for (const failed of ["rewrite-gate-keys"]) assert.doesNotMatch(migrationReport(config, { ok: false, failed, held: true, from: "/srv/nbs" }).join("\n"), /timer/, failed);
  assert.doesNotMatch(migrationReport(config, { ok: false, failed: "move-workspace", held: false, from: "/srv/nbs" }).join("\n"), /timer/);
});

// ---- Review of LAY-S5a ----
// C-B1 (a): a mistyped --from never "succeeds": it must hold the old layout of a declared project, unless the record
// names it (a resume after renames, the old copies gone). S2: the record is read before the timer is held.
test("LAY-R8 (review C-B1, S2): stops before any step: --from missing, not a folder, unreadable, or holding no declared project's old copy (unless recorded); a record of another root or unreadable", () => {
  const cases = [
    [{ ...quiet, oldLayout: { folder: "missing", found: false } }, /--from \/srv\/nbs doesn't exist/],
    [{ ...quiet, oldLayout: { folder: "other", found: false } }, /--from \/srv\/nbs is not a folder/],
    [{ ...quiet, oldLayout: { folder: "unreadable", found: false } }, /--from \/srv\/nbs can't be read as you/],
    [{ ...quiet, oldLayout: { folder: "dir", found: false } }, /--from \/srv\/nbs holds no old layout of a declared project \(\/srv\/nbs\/shop\.git, \/srv\/nbs\/archive\/shop, \/srv\/nbs\/blog\.git, \/srv\/nbs\/archive\/blog\)/],
    [{ ...quiet, record: `${JSON.stringify({ from: "/srv/other", moved: [] })}\n` }, /records a move from \/srv\/other, not \/srv\/nbs/],
    [{ ...quiet, record: "nope" }, /moved-from\.json can't be read/],
  ];
  for (const [facts, reason] of cases) assert.match(migrationStops(config, facts).join("\n"), reason);
  // A resume: the old copies renamed away, the record names this --from.
  assert.deepEqual(migrationStops(config, { ...quiet, oldLayout: { folder: "dir", found: false }, record: `${JSON.stringify({ from: "/srv/nbs", moved: [] })}\n` }), []);
});

// ---- LAY-S5b: the VM files and base images into vms/ (LAY-R8, LAY-Q6; from WS-S5c) ----
// LAY-Q6 (by: user): the move drops libvirt.pool from the host file. LAY-D12 (by: agent, the director): the host file
// names the old pool until every VM file has moved; then the move removes the key, as the user, its last step before
// install-host (which then defines the pool nbs in vms/). --from-pool names the old pool (when the key is gone already).
const keyGone = { ...config, libvirtPool: "nbs" };
const withPool = { ...context, fromPool: "scald" };
const quietPool = { ...quiet, fromPool: "scald" };
const DROP = "drop libvirt.pool from the host file";

test("LAY-R8, LAY-S5b, LAY-D12: with --from-pool, the VM files' move checked with the others, run after the projects' moves, then the key dropped as the user, before install-host", () => {
  const steps = migrationSteps(config, withPool).map((step) => [step.name, step.command, ...step.args]);
  const names = steps.map(([name]) => name);
  assert.deepEqual(steps.find(([name]) => name === "check move-vm-files"), ["check move-vm-files", "sudo", node, script("move-vm-files"), "--from-pool", "scald", "--host", "box", "--dry-run"]);
  assert.deepEqual(steps.find(([name]) => name === "move-vm-files"), ["move-vm-files", "sudo", node, script("move-vm-files"), "--from-pool", "scald", "--host", "box"]);
  assert.deepEqual(steps.find(([name]) => name === DROP), [DROP, "/usr/bin/node", script("move-vm-files"), "--from-pool", "scald", "--drop-pool-key", "--host", "box"]);
  assert.ok(names.indexOf("check move-vm-files") < names.indexOf("record the old root"), "checked before any change");
  assert.ok(names.indexOf("check move-vm-files") > names.lastIndexOf("check move-workspace"));
  assert.ok(names.indexOf("move-vm-files") > names.indexOf("record the moves of blog"), "after the projects' moves");
  assert.equal(names.indexOf(DROP), names.indexOf("move-vm-files") + 1, "the key dropped right after every file has moved");
  assert.equal(names.indexOf("install-host"), names.indexOf(DROP) + 1, "then install-host, which defines the pool nbs in vms/");
  assert.deepEqual(STEPS["move-vm-files"], { script: "move-vm-files.mjs", root: true, takesHost: true });
  // The same steps once the key is gone (a resume): --from-pool names the old pool.
  assert.deepEqual(migrationSteps(keyGone, withPool), migrationSteps(config, withPool));
  // Without --from-pool (the host names its pool, the VM files left there for now): S5a's steps as they were.
  assert.equal(migrationSteps(config, context).some((step) => /vm-files|libvirt\.pool/.test(step.name)), false);
  // A dry run: the check skipped (the move's own dry run is it); the move's and the edit's dry runs as the user.
  const dry = migrationSteps(config, { ...withPool, dryRun: true });
  assert.equal(dry.find((step) => step.name === "check move-vm-files").skip !== undefined, true);
  assert.deepEqual(dry.find((step) => step.name === "move-vm-files"), { name: "move-vm-files", command: "/usr/bin/node", args: [script("move-vm-files"), "--from-pool", "scald", "--host", "box", "--dry-run"] });
  assert.deepEqual(dry.find((step) => step.name === DROP), { name: DROP, command: "/usr/bin/node", args: [script("move-vm-files"), "--from-pool", "scald", "--drop-pool-key", "--host", "box", "--dry-run"] });
});

test("LAY-R8, LAY-Q6, LAY-S5b: stops before any step: the key naming another pool than --from-pool, the key gone without --from-pool, --from-pool the instance pool or not a pool name; the old pool's lock read from --from-pool", () => {
  assert.deepEqual(migrationStops(config, quietPool), []);
  assert.deepEqual(migrationStops(keyGone, quietPool), []);
  const cases = [
    [{ ...config, libvirtPool: "tank" }, quietPool, /the host file names the pool tank \(libvirt\.pool\), not --from-pool scald: check --from-pool/],
    [keyGone, { ...quiet, fromPool: "nbs" }, /--from-pool nbs is the instance pool itself/],
    [config, { ...quiet, fromPool: "../x" }, /--from-pool \.\.\/x: not a pool name/],
    [keyGone, { ...quietPool, poolLock: { what: "prune", pid: 4242, started: "2026-12-08T08:00:00Z" } }, /pool scald is locked by prune \(pid 4242/],
    [keyGone, { ...quietPool, poolLock: "unknown" }, /pool scald's lock can't be read/],
    // Review of the LAY-S5b tests, B1: a running VM's stop gives a command that works in each state.
    // Round 3 (B1'): with --from-pool the VM's files may have moved already (nbs stop then fails: its known_hosts is no
    // longer in the old folder): sudo virsh shutdown, always; nbs stop only without --from-pool.
    [config, { ...quietPool, vmStates: { shop: "running", blog: null } }, /VM nbs-shop is running: shut it down with sudo virsh shutdown nbs-shop \(nbs stop shop works only while its files are still in the pool scald\), then run again/],
    [config, { ...quiet, vmStates: { shop: "running", blog: null } }, /VM nbs-shop is running: shut it down \(nbs stop shop\), then run again/],
    [keyGone, { ...quietPool, vmStates: { shop: "running", blog: null } }, /VM nbs-shop is running: shut it down with sudo virsh shutdown nbs-shop \(nbs stop needs the pool, gone from the host file until the migration has run install-host\), then run again$/],
  ];
  for (const [conf, facts, reason] of cases) assert.match(migrationStops(conf, facts).join("\n"), reason);
});

test("LAY-R8, LAY-Q6, LAY-S5b, LAY-D12: the report: without --from-pool, how to move the VM files too; with it, the host file kept local (not committed, LAY-D12) and its old copy, the old pool left, each VM started by create-vm; stopped between the edit and install-host, the VMs kept stopped", () => {
  const named = migrationReport(config, { ok: true, failed: null, held: true, from: "/srv/nbs" }).join("\n");
  assert.match(named, /To move the VM files and base images into \/srv\/nobody-and-sons\/vms as well \(LAY-Q6\): run node ops\/migrate-layout\.mjs --from \/srv\/nbs --from-pool scald \(it removes libvirt\.pool from the host file once they have moved\)/);
  const report = migrationReport(config, { ok: true, failed: null, held: true, from: "/srv/nbs", fromPool: "scald" }).join("\n");
  // Review of LAY-S5b, m5: the exact file and its backup; LAY-D12 (the user, 2026-12-11): both stay local, not committed.
  assert.match(report, /libvirt\.pool was removed from config\/hosts\/box\.json, which stays a local file \(not committed, LAY-D12\); config\/hosts\/box\.json\.before-lay-s5b is the old file, kept beside it: remove it once the moved host file works/);
  assert.doesNotMatch(report, /git add|commit that file/);
  // Review of LAY-S6 (should-fix): the system connection named; destroy, then undefine; the folder kept.
  assert.match(report, /The pool scald is left defined, with what in its folder isn't the factory's: once nothing uses it, virsh --connect qemu:\/\/\/system pool-destroy scald, then virsh --connect qemu:\/\/\/system pool-undefine scald \(libvirt forgets the pool; its folder and the files in it stay\)/);
  // Review of LAY-S6 (B1): provision-vm needs the VM running, create-vm never starts an existing domain, nbs start
  // starts the director too: the VM alone first, then create-vm, provision-vm, SSH, and the director last.
  const order = [
    "virsh --connect qemu:///system start nbs-shop",
    "node ops/create-vm.mjs shop",
    "node ops/provision-vm.mjs shop",
    "ssh nbs-shop true",
    "node ops/nbs.mjs start shop",
  ];
  const shopLine = report.split("\n").find((line) => line.includes("virsh --connect qemu:///system start nbs-shop")) ?? "";
  const at = order.map((command) => shopLine.indexOf(command));
  assert.ok(at.every((index, i) => index >= 0 && (i === 0 || index > at[i - 1])), shopLine);
  assert.match(shopLine, /rewrites ~\/\.ssh\/config\.d\/nbs-shop with the known_hosts file's new path/);
  assert.doesNotMatch(report, /Start shop's VM with node ops\/create-vm/);
  assert.doesNotMatch(report, /To move the VM files/);
  for (const failed of ["check move-vm-files", "move-vm-files", DROP]) {
    assert.match(migrationReport(config, { ok: false, failed, held: true, from: "/srv/nbs", fromPool: "scald" }).join("\n"), /hourly timer is still held \(disabled\)/, failed);
  }
  // Stopped once files may have moved, before install-host has defined nbs: the VMs have no pool the scripts know yet
  // (round 3, B1': whatever the key was at the run's start).
  for (const conf of [config, keyGone]) {
    for (const failed of ["move-vm-files", DROP, "install-host"]) {
      assert.match(migrationReport(conf, { ok: false, failed, held: true, from: "/srv/nbs", fromPool: "scald" }).join("\n"), /Keep the VMs stopped until install-host has run: run migrate-layout --from \/srv\/nbs --from-pool scald again/, `${conf.libvirtPool} ${failed}`);
    }
  }
});

// LAY-R8, LAY-Q5 (by: user), LAY-S5c: the user's checkouts, named with --checkout <project>=<path> (the old layout
// doesn't know where they are), moved as the user right after the run logs, before the projects' data.
const withCheckouts = { ...context, checkouts: ["shop=/home/me/src/shop"] };
test("LAY-R8, LAY-S5c: with --checkout, the checkouts' move checked with the others before any change, then run as the user right after the run logs; a dry run skips the check", () => {
  const steps = migrationSteps(config, withCheckouts).map((step) => [step.name, step.command, ...step.args]);
  const names = steps.map(([name]) => name);
  assert.deepEqual(steps.find(([name]) => name === "check move-checkouts"), ["check move-checkouts", "/usr/bin/node", script("move-checkouts"), "--from", "/srv/nbs", "--checkout", "shop=/home/me/src/shop", "--host", "box", "--dry-run"]);
  assert.deepEqual(steps.find(([name]) => name === "move-checkouts"), ["move-checkouts", "/usr/bin/node", script("move-checkouts"), "--from", "/srv/nbs", "--checkout", "shop=/home/me/src/shop", "--host", "box"]);
  assert.equal(names.indexOf("check move-checkouts"), names.indexOf("check move-user-state") + 1);
  assert.ok(names.indexOf("check move-checkouts") < names.indexOf("record the old root"), "checked before any change");
  assert.equal(names.indexOf("move-checkouts"), names.indexOf("move-user-state") + 1, "right after the run logs, before the projects' data");
  assert.deepEqual(STEPS["move-checkouts"], { script: "move-checkouts.mjs", root: false, takesHost: true });
  // Without --checkout: S5a's and S5b's steps as they were.
  assert.equal(migrationSteps(config, context).some((step) => /checkouts/.test(step.name)), false);
  const dry = migrationSteps(config, { ...withCheckouts, dryRun: true });
  assert.equal(dry.find((step) => step.name === "check move-checkouts").skip !== undefined, true);
  assert.deepEqual(dry.find((step) => step.name === "move-checkouts"), { name: "move-checkouts", command: "/usr/bin/node", args: [script("move-checkouts"), "--from", "/srv/nbs", "--checkout", "shop=/home/me/src/shop", "--host", "box", "--dry-run"] });
});

test("LAY-R8, LAY-S5c: stops before any step: a --checkout not <project>=<path>, of no declared project, or not a plain absolute path", () => {
  assert.deepEqual(migrationStops(config, { ...quiet, checkouts: ["shop=/home/me/src/shop"] }), []);
  assert.match(migrationStops(config, { ...quiet, checkouts: ["cart=/home/me/cart"] }).join("\n"), /cart is not a project of this host/);
  assert.match(migrationStops(config, { ...quiet, checkouts: ["shop=src/shop"] }).join("\n"), /plain absolute path/);
});

test("LAY-R8, LAY-S5c: the report: without --checkout, how to move the checkouts too; a failure at the checkouts' move leaves the timer held", () => {
  const without = migrationReport(config, { ok: true, failed: null, held: true, from: "/srv/nbs" }).join("\n");
  assert.match(without, /Your checkouts weren't moved \(LAY-Q5\): run node ops\/migrate-layout\.mjs --from \/srv\/nbs --checkout <project>=<path> for each, or clone them into \/srv\/nobody-and-sons\/projects\/<project>-ws\/<project>/);
  const moved = migrationReport(config, { ok: true, failed: null, held: true, from: "/srv/nbs", checkouts: ["shop=/home/me/src/shop"] }).join("\n");
  assert.doesNotMatch(moved, /Your checkouts weren't moved/);
  for (const failed of ["check move-checkouts", "move-checkouts"]) {
    assert.match(migrationReport(config, { ok: false, failed, held: true, from: "/srv/nbs", checkouts: ["shop=/home/me/src/shop"] }).join("\n"), /hourly timer is still held \(disabled\)/, failed);
  }
});
