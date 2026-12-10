import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { STEPS, formatCommand, stepInvocation } from "./nbs-steps.mjs";

const OPS = fileURLToPath(new URL("../", import.meta.url));
const context = { repoDir: "/r", userNode: "/home/u/node", factoryNode: "/opt/nbs/node/bin/node", host: "box", dryRun: false };

test("CMD-R9: every step names a script that exists in ops/, and says whether it needs root", () => {
  for (const [name, step] of Object.entries(STEPS)) {
    assert.ok(existsSync(`${OPS}${step.script}`), `${name}: ${step.script}`);
    assert.equal(typeof step.root, "boolean", name);
  }
  assert.equal(STEPS["install-host"].root, true);
  assert.equal(STEPS["vm-firewall"].root, true);
  assert.equal(STEPS["build-base-image"].root, false);
});

test("CMD-R3: a root step runs through sudo with the factory's Node", () => {
  assert.deepEqual(stepInvocation({ step: "install-host" }, context), {
    name: "install-host",
    command: "sudo",
    args: ["/opt/nbs/node/bin/node", "/r/ops/install-host.mjs", "--host", "box"],
  });
});

test("CMD-R3: before the factory's Node exists, a root step uses the running Node", () => {
  assert.deepEqual(stepInvocation({ step: "install-host" }, { ...context, factoryNode: null }).args, ["/home/u/node", "/r/ops/install-host.mjs", "--host", "box"]);
});

test("CMD-R2: a user step runs with the running Node, never sudo, with its own arguments", () => {
  assert.deepEqual(stepInvocation({ step: "build-base-image" }, context), {
    name: "build-base-image",
    command: "/home/u/node",
    args: ["/r/ops/build-base-image.mjs", "--host", "box"],
  });
});

test("CMD-R2: --host is passed only when given, and never to a script without it (vm-firewall)", () => {
  assert.deepEqual(stepInvocation({ step: "build-base-image" }, { ...context, host: undefined }).args, ["/r/ops/build-base-image.mjs"]);
  assert.deepEqual(stepInvocation({ step: "vm-firewall" }, context).args, ["/opt/nbs/node/bin/node", "/r/ops/vm-firewall.mjs"]);
});

test("CMD-R4: with --dry-run, a root step runs as the user with its own --dry-run, never sudo", () => {
  const invocation = stepInvocation({ step: "install-host" }, { ...context, dryRun: true });
  assert.equal(invocation.command, "/home/u/node");
  assert.deepEqual(invocation.args, ["/r/ops/install-host.mjs", "--host", "box", "--dry-run"]);
});

test("CMD-R2: the printed command starts with + and quotes what has spaces or quotes", () => {
  assert.equal(formatCommand({ command: "sudo", args: ["/opt/node", "/r/ops/x.mjs", "--host", "box"] }), "+ sudo /opt/node /r/ops/x.mjs --host box");
  assert.equal(formatCommand({ command: "/a b/node", args: ["it's"] }), `+ '/a b/node' 'it'\\''s'`);
});

test("PRN-R12: prune-timer is a user step (never through sudo) that takes the host, and has a dry run", () => {
  assert.equal(STEPS["prune-timer"].root, false);
  const where = { repoDir: "/r", userNode: "/u/node", factoryNode: "/f/node", host: "box" };
  assert.deepEqual(stepInvocation({ step: "prune-timer" }, { ...where, dryRun: false }), { name: "prune-timer", command: "/u/node", args: ["/r/ops/prune-timer.mjs", "--host", "box"] });
  assert.deepEqual(stepInvocation({ step: "prune-timer" }, { ...where, dryRun: true }).args, ["/r/ops/prune-timer.mjs", "--host", "box", "--dry-run"]);
});

test("LOGS-D6: pull-vm-logs is retired: no step, no script", () => {
  assert.equal("pull-vm-logs" in STEPS, false);
  assert.equal(existsSync(new URL("../pull-vm-logs.mjs", import.meta.url)), false);
});
