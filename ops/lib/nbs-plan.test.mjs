import { test } from "node:test";
import assert from "node:assert/strict";
import { baseImageDecision, factorySteps, parseCommandLine, rootRefusal } from "./nbs-plan.mjs";

test("CMD-R1: parses nbs factory init", () => {
  assert.deepEqual(parseCommandLine(["factory", "init"]), { ok: true, help: false, command: "factory", action: "init", host: undefined, dryRun: false });
});

test("CMD-R1: parses nbs factory update with --host and --dry-run", () => {
  assert.deepEqual(parseCommandLine(["factory", "update", "--dry-run", "--host", "box"]), {
    ok: true,
    help: false,
    command: "factory",
    action: "update",
    host: "box",
    dryRun: true,
  });
});

test("CMD-R1: --help and -h ask for the usage", () => {
  assert.equal(parseCommandLine(["--help"]).help, true);
  assert.equal(parseCommandLine(["-h"]).help, true);
  assert.equal(parseCommandLine(["factory", "--help"]).help, true);
});

test("CMD-R1: refuses a missing, unknown or incomplete command", () => {
  for (const args of [[], ["bogus"], ["factory"], ["factory", "build"], ["factory", "init", "extra"], ["factory", "init", "--force"]]) {
    const parsed = parseCommandLine(args);
    assert.equal(parsed.ok, false, JSON.stringify(args));
    assert.match(parsed.error, /\S/);
  }
});

test("CMD-R3: nbs refuses to run as root, and says why", () => {
  assert.equal(rootRefusal(1000), null);
  assert.match(rootRefusal(0), /sudo/);
});

test("CMD-R5, PRN-R12, PRM-S5, PRV-R9, FLW-R1: factory init runs install-host, vm-firewall, build-base-image, prune-timer, review-timer, sync-main-timer, then ui-service (RMT-R1)", () => {
  assert.deepEqual(
    factorySteps().map((step) => step.step),
    ["install-host", "vm-firewall", "build-base-image", "prune-timer", "review-timer", "sync-main-timer", "ui-service"],
  );
});

test("CMD-R5: the base image is built when the pool holds none", () => {
  assert.deepEqual(baseImageDecision(true, false), { run: true });
  assert.deepEqual(baseImageDecision(true, true), { run: true });
});

test("CMD-R5: an existing base image is never rebuilt: the step is skipped with a reason", () => {
  for (const dryRun of [false, true]) {
    const decision = baseImageDecision(false, dryRun);
    assert.equal(decision.run, false);
    assert.match(decision.skip, /base image/);
  }
});

test("CMD-R5, CMD-R2: in a real run, a pool that can't be read stops the command with the reason, never builds on a guess", () => {
  const decision = baseImageDecision(null, false, "virsh: command not found");
  assert.equal(decision.run, false);
  assert.match(decision.stop, /virsh: command not found/);
  assert.equal(decision.skip, undefined);
});

test("CMD-R5, CMD-R4: in a dry run, a pool that can't be read still shows build-base-image's own plan", () => {
  assert.deepEqual(baseImageDecision(null, true, "no pool"), { run: true });
});

test("CMD-R1: parses nbs start <project>, with --dry-run and --host", () => {
  const parsed = parseCommandLine(["start", "shop", "--dry-run", "--host", "box"]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "start");
  assert.equal(parsed.target, "shop");
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.host, "box");
});

test("CMD-R1: nbs start needs exactly one project", () => {
  assert.equal(parseCommandLine(["start"]).ok, false);
  assert.equal(parseCommandLine(["start", "shop", "blog"]).ok, false);
});
