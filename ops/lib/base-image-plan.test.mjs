import { test } from "node:test";
import assert from "node:assert/strict";
import { REQUIRED_TOOLS, buildPaths, parsePoolActive, parsePoolPath, planBaseImage, stampOf } from "./base-image-plan.mjs";

const config = {
  node: { version: "24.23.0", sha256: { "linux-x64": "a".repeat(64) } },
  baseImage: { ubuntuRelease: "24.04", ubuntuBuild: "20261017", sha256: { amd64: "c".repeat(64) } },
  claudeCode: { version: "2.1.330", sha256: { "linux-x64": "d".repeat(64) } },
  ccusage: { version: "20.1.2" },
  chezmoi: { version: "2.74.2", sha256: { amd64: "e".repeat(64) } },
  libvirtPool: "scald",
};
const facts = {
  platform: "linux",
  arch: "x64",
  commands: Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, `/usr/bin/${tool}`])),
  pool: { path: "/vm", active: true, writable: true },
  upstreamExists: false,
  repo: { commit: "abc123", dirty: false },
  dotfiles: { source: "/home/me/.local/share/chezmoi", commit: "def456def456def", dirty: false },
  dotfilesArchiveBase64: "QQ==",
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
    chezmoi: { version: "2.74.2", sha256: "e".repeat(64) },
    dotfiles: { source: "/home/me/.local/share/chezmoi", commit: "def456def456def", uncommittedChanges: false },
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

test("IMG-R9: unreadable dotfiles stop the script; uncommitted ones are noted, only their last commit goes in", () => {
  const unreadable = planBaseImage(config, { ...facts, dotfiles: { source: "/nowhere", error: "not a git repository" } }, stamp);
  assert.match(unreadable.stops[0], /dotfiles at \/nowhere .*not a git repository/);
  const dirty = planBaseImage(config, { ...facts, dotfiles: { ...facts.dotfiles, dirty: true } }, stamp);
  assert.match(dirty.notes.join("\n"), /dotfiles have uncommitted changes: the image gets their last commit only \(def456def456\)/);
});

test("IMG-R9: the dotfiles archive is what the build VM receives", () => {
  const seed = planBaseImage(config, facts, stamp).actions.find((action) => action.type === "writeSeed");
  assert.match(seed.userData, /path: \/opt\/nbs\/build\/dotfiles\.tar\.gz\n.*\n.*\n\s+content: QQ==/);
});

test("IMG-R10: a missing chezmoi checksum for this architecture stops the script", () => {
  assert.match(planBaseImage({ ...config, chezmoi: { version: "2.74.2", sha256: {} } }, facts, stamp).stops[0], /chezmoi\.sha256 has no checksum for amd64/);
});

test("IMG-R14: an unreadable VM layer file stops the script; readable ones go into the guest script", () => {
  const unreadable = planBaseImage(config, { ...facts, vmLayer: [{ source: "skills/director/SKILL.md", error: "no such file" }] }, stamp);
  assert.match(unreadable.stops[0], /cannot read skills\/director\/SKILL\.md from the repo \(IMG-R14\): no such file/);
  const layer = [{ source: "skills/director/nbs-director", target: "/usr/local/bin/nbs-director", mode: "755", base64: "IyEvYmluL2Jhc2gK" }];
  const seed = planBaseImage(config, { ...facts, vmLayer: layer }, stamp).actions.find((action) => action.type === "writeSeed");
  const script = Buffer.from(seed.userData.match(/path: \/opt\/nbs\/build\/build\.sh[\s\S]*?content: (\S+)/)[1], "base64").toString("utf8");
  assert.ok(script.includes("IyEvYmluL2Jhc2gK"));
});
