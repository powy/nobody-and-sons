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
    [{ ...config, libvirtPool: "nbs" }, quiet, /VM files' move into vms\/.*LAY-S5b.*names its pool/],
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
  assert.match(report, /node ops\/provision-vm\.mjs blog/);
  assert.match(report, /\/srv\/nbs is left \(factory's\).*remove it yourself/);
  assert.doesNotMatch(report, /\/srv\/nobody-and-sons is left/, "the old root is --from's, not the new root");
  assert.match(report, /The copies left behind are kept: a later run counts those recorded as moved in .*nbs-instance\/state\/moved-from\.json as done; nothing has to be removed for it/);
  assert.doesNotMatch(report, /remove it first/);
  assert.doesNotMatch(report, /timer/);
});

test("WS-R10: after a failure, the timer: still held before install-host, maybe held at install-host, started after it", () => {
  for (const failed of ["check move-user-state", "check move-workspace", "record the old root", "move-user-state", "move-workspace", "record the moves of shop"]) {
    assert.match(migrationReport(config, { ok: false, failed, held: true, from: "/srv/nbs" }).join("\n"), /hourly timer is still held \(disabled\).*sudo systemctl enable --now nbs-hourly\.timer/, failed);
  }
  assert.match(migrationReport(config, { ok: false, failed: "install-host", held: true, from: "/srv/nbs" }).join("\n"), /hourly timer may still be held: check systemctl is-enabled nbs-hourly\.timer.*sudo systemctl enable --now nbs-hourly\.timer/);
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
