import { test } from "node:test";
import assert from "node:assert/strict";
import { STEPS } from "./nbs-steps.mjs";
import { migrationReport, migrationSteps, migrationStops } from "./migrate-plan.mjs";

// WS-R10, WS-S5b: migrate-workspaces, run as the user: its stops, its steps (root ones through sudo), its report.
// The host names its pool (the VM files' move to the instance pool is WS-S5c).
const config = { hostName: "box", root: "/srv/nbs", layout: "split", libvirtPool: "scald", projects: [{ name: "shop" }, { name: "blog" }] };
const context = { repoDir: "/home/me/nbs", userNode: "/usr/bin/node", factoryNode: "/opt/nbs/node/bin/node", host: "box", dryRun: false, timerActive: true };
const quiet = { uid: 1000, vmStates: { shop: "shut off", blog: null }, hourlyActive: false, poolLock: null };
const node = "/opt/nbs/node/bin/node";
const script = (name) => `/home/me/nbs/ops/${name}.mjs`;

// The timer is disabled, not only stopped: a reboot mid-migration must not start the old engine (review); install-host
// enables it again (enableTimer, when not both enabled and active).
test("WS-R10: the steps: the timer held, every project's move checked (a root dry run) before any moves, the moves, install-host (which starts the timer again), the forced commands rewritten", () => {
  const steps = migrationSteps(config, context);
  assert.deepEqual(
    steps.map((step) => [step.name, step.command, ...step.args]),
    [
      ["hold the hourly timer", "sudo", "systemctl", "disable", "--now", "nbs-hourly.timer"],
      ["check move-workspace", "sudo", node, script("move-workspace"), "shop", "--host", "box", "--dry-run"],
      ["check move-workspace", "sudo", node, script("move-workspace"), "blog", "--host", "box", "--dry-run"],
      ["move-workspace", "sudo", node, script("move-workspace"), "shop", "--host", "box"],
      ["move-workspace", "sudo", node, script("move-workspace"), "blog", "--host", "box"],
      ["install-host", "sudo", node, script("install-host"), "--host", "box"],
      ["rewrite-gate-keys", "sudo", node, script("rewrite-gate-keys"), "--host", "box"],
    ],
  );
  assert.deepEqual(STEPS["move-workspace"], { script: "move-workspace.mjs", root: true, takesHost: true });
  assert.deepEqual(STEPS["rewrite-gate-keys"], { script: "rewrite-gate-keys.mjs", root: true, takesHost: true });
});

test("WS-R10: a dry run runs each script's own --dry-run as the user, leaves the timer alone, skips the checks (the moves' dry runs are them)", () => {
  const dry = migrationSteps(config, { ...context, dryRun: true });
  assert.deepEqual(dry.filter((step) => step.skip).map((step) => step.name), ["hold the hourly timer", "check move-workspace", "check move-workspace"]);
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
    [{ ...config, layout: undefined }, quiet, /layout is not split in the host file: the move to it comes with LAY-S5/],
    [config, { ...quiet, uid: 0 }, /migrate-workspaces runs as you, not as root/],
    [{ ...config, libvirtPool: "nbs" }, quiet, /VM files' move into the instance pool.*WS-S5c.*names its pool/],
    [config, { ...quiet, vmStates: { shop: "running", blog: null } }, /VM nbs-shop is running: shut it down \(nbs stop shop\)/],
    [config, { ...quiet, vmStates: { shop: "unknown", blog: null } }, /VM nbs-shop's state can't be read/],
    [config, { ...quiet, hourlyActive: true }, /hourly pass is running/],
    [config, { ...quiet, hourlyActive: null }, /hourly pass's state can't be read/],
    [config, { ...quiet, poolLock: { what: "prune", pid: 4242, started: "2026-12-08T08:00:00Z" } }, /pool scald is locked by prune \(pid 4242/],
    [config, { ...quiet, poolLock: "unknown" }, /pool scald's lock can't be read/],
  ];
  for (const [conf, facts, reason] of cases) assert.match(migrationStops(conf, facts).join("\n"), reason);
});

test("WS-R10: the report: provision-vm for each VM before its director resumes, the old copies and paths.root left, a left-behind copy", () => {
  const report = migrationReport(config, { ok: true, failed: null, held: true }).join("\n");
  assert.match(report, /node ops\/provision-vm\.mjs shop.*before its director resumes/);
  assert.match(report, /node ops\/provision-vm\.mjs blog/);
  assert.match(report, /\/srv\/nbs is left \(factory's\).*remove it yourself/);
  assert.match(report, /a copy left behind.*makes a later run stop.*remove it first/);
  assert.doesNotMatch(report, /timer/);
});

test("WS-R10: after a failure, the timer: still held before install-host, maybe held at install-host, started after it", () => {
  for (const failed of ["check move-workspace", "move-workspace"]) {
    assert.match(migrationReport(config, { ok: false, failed, held: true }).join("\n"), /hourly timer is still held \(disabled\).*sudo systemctl enable --now nbs-hourly\.timer/, failed);
  }
  assert.match(migrationReport(config, { ok: false, failed: "install-host", held: true }).join("\n"), /hourly timer may still be held: check systemctl is-enabled nbs-hourly\.timer.*sudo systemctl enable --now nbs-hourly\.timer/);
  assert.doesNotMatch(migrationReport(config, { ok: false, failed: "rewrite-gate-keys", held: true }).join("\n"), /timer/);
  assert.doesNotMatch(migrationReport(config, { ok: false, failed: "move-workspace", held: false }).join("\n"), /timer/);
});
