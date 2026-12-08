import { test } from "node:test";
import assert from "node:assert/strict";
import { STEPS } from "./nbs-steps.mjs";
import { migrationReport, migrationSteps, migrationStops } from "./migrate-plan.mjs";

// WS-R10, WS-S5b: migrate-workspaces, run as the user: its stops, its steps (root ones through sudo), its report.
const config = { hostName: "box", root: "/srv/nbs", workspacesRoot: "/home/me/work", libvirtPool: "nbs", projects: [{ name: "shop" }, { name: "blog" }] };
const context = { repoDir: "/home/me/nbs", userNode: "/usr/bin/node", factoryNode: "/opt/nbs/node/bin/node", host: "box", dryRun: false, timerActive: true };
const quiet = { uid: 1000, vmStates: { shop: "shut off", blog: null }, hourlyActive: false, poolLock: null };

test("WS-R10: the steps: the hourly timer held, each project's move, install-host, each project's forced command, the timer started again", () => {
  const steps = migrationSteps(config, context);
  assert.deepEqual(
    steps.map((step) => [step.name, step.command, ...step.args]),
    [
      ["hold the hourly timer", "sudo", "systemctl", "stop", "nbs-hourly.timer"],
      ["move-workspace", "sudo", "/opt/nbs/node/bin/node", "/home/me/nbs/ops/move-workspace.mjs", "shop", "--host", "box"],
      ["move-workspace", "sudo", "/opt/nbs/node/bin/node", "/home/me/nbs/ops/move-workspace.mjs", "blog", "--host", "box"],
      ["install-host", "sudo", "/opt/nbs/node/bin/node", "/home/me/nbs/ops/install-host.mjs", "--host", "box"],
      ["authorize-vm", "sudo", "/opt/nbs/node/bin/node", "/home/me/nbs/ops/authorize-vm.mjs", "shop", "--host", "box"],
      ["authorize-vm", "sudo", "/opt/nbs/node/bin/node", "/home/me/nbs/ops/authorize-vm.mjs", "blog", "--host", "box"],
      ["start the hourly timer again", "sudo", "systemctl", "start", "nbs-hourly.timer"],
    ],
  );
  assert.deepEqual(STEPS["move-workspace"], { script: "move-workspace.mjs", root: true, takesHost: true });
});

test("WS-R10: a dry run runs each script's own --dry-run as the user and leaves the timer alone; a stopped timer is never started", () => {
  const dry = migrationSteps(config, { ...context, dryRun: true });
  assert.deepEqual(dry.filter((step) => step.skip).map((step) => step.name), ["hold the hourly timer", "start the hourly timer again"]);
  assert.ok(dry.filter((step) => !step.skip).every((step) => step.command === "/usr/bin/node" && step.args.at(-1) === "--dry-run"));
  const stopped = migrationSteps(config, { ...context, timerActive: false });
  assert.equal(stopped.some((step) => /timer/.test(step.name)), false);
});

test("WS-R10: stops before any step: no setting, run as root, a VM not shut off or unknown, the hourly pass running or unknown, the pool's lock held", () => {
  assert.deepEqual(migrationStops(config, quiet), []);
  const cases = [
    [{ ...config, workspacesRoot: undefined }, quiet, /workspaces\.root is not set/],
    [config, { ...quiet, uid: 0 }, /as you, not as root/],
    [config, { ...quiet, vmStates: { shop: "running", blog: null } }, /VM nbs-shop is running: shut it down \(nbs stop shop\)/],
    [config, { ...quiet, vmStates: { shop: "unknown", blog: null } }, /VM nbs-shop's state can't be read/],
    [config, { ...quiet, hourlyActive: true }, /hourly pass is running/],
    [config, { ...quiet, hourlyActive: null }, /hourly pass's state can't be read/],
    [config, { ...quiet, poolLock: { what: "prune", pid: 4242, started: "2026-12-08T08:00:00Z" } }, /pool.*locked by prune \(pid 4242/],
    [config, { ...quiet, poolLock: "unknown" }, /pool's lock can't be read/],
  ];
  for (const [conf, facts, reason] of cases) assert.match(migrationStops(conf, facts).join("\n"), reason);
});

test("WS-R10: the report says what is left to the user: provision-vm for each VM before its director resumes, the old copies and paths.root", () => {
  const report = migrationReport(config, { ok: true }).join("\n");
  assert.match(report, /node ops\/provision-vm\.mjs shop.*before its director resumes/);
  assert.match(report, /node ops\/provision-vm\.mjs blog/);
  assert.match(report, /\/srv\/nbs is left \(factory's\).*remove it yourself/);
  assert.match(report, /a copy left behind.*makes a later run stop.*remove it first/);
  const failed = migrationReport(config, { ok: false, timerHeld: true }).join("\n");
  assert.match(failed, /hourly timer is still held.*sudo systemctl start nbs-hourly\.timer/);
});
