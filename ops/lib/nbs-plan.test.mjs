import { test } from "node:test";
import assert from "node:assert/strict";
import { factorySteps, parseCommandLine, rootRefusal, shouldRunStep } from "./nbs-plan.mjs";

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

test("CMD-R5: factory init runs install-host, vm-firewall, then the base image only when there is none", () => {
  const steps = factorySteps();
  assert.deepEqual(steps.map((step) => step.step), ["install-host", "vm-firewall", "build-base-image"]);
  assert.equal(steps[0].onlyIf, undefined);
  assert.equal(steps[1].onlyIf, undefined);
  assert.equal(steps[2].onlyIf, "noBaseImage");
});

test("CMD-R5: factory update is the same sequence as init (CMD-D3)", () => {
  assert.deepEqual(factorySteps("update"), factorySteps("init"));
});

test("CMD-R5: the base image is built only when the pool is known to hold none", () => {
  const imageStep = factorySteps().find((step) => step.step === "build-base-image");
  assert.deepEqual(shouldRunStep({ step: "install-host" }, {}), { run: true });
  assert.deepEqual(shouldRunStep(imageStep, { noBaseImage: true }), { run: true });
  const present = shouldRunStep(imageStep, { noBaseImage: false });
  assert.equal(present.run, false);
  assert.match(present.reason, /base image/);
});

test("CMD-R5: when the pool can't be read, the base image is not built, and the reason says how to build one", () => {
  const imageStep = factorySteps().find((step) => step.step === "build-base-image");
  const unknown = shouldRunStep(imageStep, { noBaseImage: null });
  assert.equal(unknown.run, false);
  assert.match(unknown.reason, /build-base-image/);
});
