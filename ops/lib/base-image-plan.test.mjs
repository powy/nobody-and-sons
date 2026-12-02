import { test } from "node:test";
import assert from "node:assert/strict";
import { REQUIRED_TOOLS, buildPaths, parsePoolActive, parsePoolPath, planBaseImage, stampOf } from "./base-image-plan.mjs";

const config = {
  node: { version: "24.23.0", sha256: { "linux-x64": "a".repeat(64) } },
  baseImage: { ubuntuRelease: "24.04", ubuntuBuild: "20261017", sha256: { amd64: "c".repeat(64) } },
  claudeCode: { version: "2.1.330", sha256: { "linux-x64": "d".repeat(64) } },
  ccusage: { version: "20.1.2" },
  libvirtPool: "scald",
};
const facts = {
  platform: "linux",
  arch: "x64",
  commands: Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, `/usr/bin/${tool}`])),
  pool: { path: "/vm", active: true, writable: true },
  upstreamExists: false,
  repo: { commit: "abc123", dirty: false },
  agentSetupArchiveBase64: "QQ==",
};
const stamp = "20261202T0312Z";
const types = (plan) => plan.actions.map((action) => action.type);

test("IMG-R4: the stamp is the UTC date-time, minutes precision", () => {
  assert.equal(stampOf(new Date("2026-12-02T03:12:45.123Z")), "20261202T0312Z");
});

test("IMG-R3: first build downloads the pinned upstream image into the pool, with its checksum", () => {
  const plan = planBaseImage(config, facts, stamp);
  assert.deepEqual(types(plan), ["downloadImage", "writeSeed", "createOverlay", "runBuildVm", "publishImage"]);
  assert.deepEqual(plan.actions[0], {
    type: "downloadImage",
    url: "https://cloud-images.ubuntu.com/releases/24.04/release-20261017/ubuntu-24.04-server-cloudimg-amd64.img",
    sha256: "c".repeat(64),
    target: "/vm/ubuntu-24.04-server-cloudimg-amd64-20261017.img",
  });
});

test("IMG-R3: the upstream image is downloaded once, and checked again before every build", () => {
  const plan = planBaseImage(config, { ...facts, upstreamExists: true }, stamp);
  assert.deepEqual(types(plan), ["verifyImage", "writeSeed", "createOverlay", "runBuildVm", "publishImage"]);
  assert.deepEqual(plan.actions[0], { type: "verifyImage", sha256: "c".repeat(64), path: "/vm/ubuntu-24.04-server-cloudimg-amd64-20261017.img" });
});

test("IMG-R7: a repo git cannot read stops the script", () => {
  assert.match(planBaseImage(config, { ...facts, repo: { error: "not a git repository" } }, stamp).stops[0], /cannot read the repo/);
});

test("IMG-R4, R5: the build runs on an overlay of the upstream image and publishes a new stamped file", () => {
  const plan = planBaseImage(config, { ...facts, upstreamExists: true }, stamp);
  const [, , overlay, vm, publish] = plan.actions;
  assert.deepEqual(overlay, { type: "createOverlay", backing: "/vm/ubuntu-24.04-server-cloudimg-amd64-20261017.img", path: "/vm/nbs-base-20261202T0312Z.build.qcow2", sizeGiB: 20 });
  assert.equal(vm.name, "nbs-build-20261202T0312Z");
  assert.equal(vm.osVariant, "ubuntu24.04");
  assert.equal(publish.target, "/vm/nbs-base-20261202T0312Z.qcow2");
  assert.equal(publish.successMarker, "NBS-BUILD-OK");
});

test("IMG-R4: the manifest records every pinned version and the repo commit", () => {
  const { manifest } = planBaseImage(config, facts, stamp).actions.at(-1);
  assert.deepEqual(manifest, {
    image: "nbs-base-20261202T0312Z.qcow2",
    built: stamp,
    arch: "x64",
    ubuntu: { release: "24.04", build: "20261017", sha256: "c".repeat(64) },
    node: { version: "24.23.0", sha256: "a".repeat(64) },
    claudeCode: { version: "2.1.330", sha256: "d".repeat(64) },
    ccusage: { version: "20.1.2" },
    repo: { commit: "abc123", uncommittedChanges: false },
  });
});

test("IMG-R4: uncommitted changes are noted, not hidden", () => {
  assert.match(planBaseImage(config, { ...facts, repo: { commit: "abc", dirty: true } }, stamp).notes[0], /uncommitted/);
});

test("IMG-R1: missing tools, an unreachable or inactive pool stop the script", () => {
  assert.match(planBaseImage(config, { ...facts, commands: { ...facts.commands, xorriso: null } }, stamp).stops[0], /missing tools: xorriso/);
  assert.match(planBaseImage(config, { ...facts, pool: { error: "not found" } }, stamp).stops[0], /pool scald: not found/);
  assert.match(planBaseImage(config, { ...facts, pool: { ...facts.pool, active: false } }, stamp).stops[0], /not active/);
  assert.match(planBaseImage(config, { ...facts, pool: { ...facts.pool, writable: false } }, stamp).stops[0], /not writable/);
});

test("IMG-R2: a missing checksum for this architecture stops the script", () => {
  const plan = planBaseImage({ ...config, claudeCode: { ...config.claudeCode, sha256: {} } }, facts, stamp);
  assert.match(plan.stops[0], /claudeCode.sha256 has no checksum for linux-x64/);
});

test("IMG-R4: the files of one build all have distinct names", () => {
  const paths = buildPaths("/vm", stamp);
  assert.equal(new Set(Object.values(paths)).size, Object.keys(paths).length);
});

test("IMG-R1: pool folder and state are read from virsh output", () => {
  assert.equal(parsePoolPath("<pool type='dir'>\n  <target>\n    <path>/scald/virtual-machines</path>\n  </target>\n</pool>"), "/scald/virtual-machines");
  assert.equal(parsePoolActive("Name:           scald\nState:          running\n"), true);
  assert.equal(parsePoolActive("State:          inactive\n"), false);
});
