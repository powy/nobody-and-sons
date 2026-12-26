import { test } from "node:test";
import assert from "node:assert/strict";
import { REQUIRED_TOOLS, buildPaths, parsePoolActive, parsePoolPath, planBaseImage, stampOf } from "./base-image-plan.mjs";

const config = {
  node: { version: "24.23.0", sha256: { "linux-x64": "a".repeat(64) } },
  baseImage: { ubuntuRelease: "24.04", ubuntuBuild: "20261017", sha256: { amd64: "c".repeat(64) } },
  claudeCode: { version: "2.1.330", sha256: { "linux-x64": "d".repeat(64) } },
  ccusage: { version: "20.1.2" },
  mise: { version: "2026.12.5", sha256: { "linux-x64": "f".repeat(64) } },
  codex: { version: "0.174.0", sha256: { "linux-x64": "1".repeat(64) } },
  uv: { version: "0.13.13" },
  libvirtPool: "scald",
  prune: { baseImages: { keepNewest: 1, buildFreeGiB: 14 } },
};
const BUILD_FREE_BYTES = 14 * 2 ** 30;
const facts = {
  platform: "linux",
  arch: "x64",
  commands: Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, `/usr/bin/${tool}`])),
  pool: { path: "/vm", active: true, writable: true },
  upstreamExists: false,
  repo: { commit: "abc123", dirty: false },
  kit: { tree: "0123456789abcdef0123456789abcdef01234567", archiveBase64: "S0lU" },
  space: { freeBytes: 100 * 2 ** 30 },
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
    mise: { version: "2026.12.5", sha256: "f".repeat(64) },
    codex: { version: "0.174.0", sha256: "1".repeat(64) },
    uv: { version: "0.13.13" },
    kit: { tree: "0123456789abcdef0123456789abcdef01234567" },
    git: { name: "nbs agent", email: "agent@nbs.invalid" },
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

test("IMG-R14: an unreadable VM layer file stops the script; readable ones go into the guest script", () => {
  const unreadable = planBaseImage(config, { ...facts, vmLayer: [{ source: "skills/director/SKILL.md", error: "no such file" }] }, stamp);
  assert.match(unreadable.stops[0], /cannot read skills\/director\/SKILL\.md from the repo \(IMG-R14\): no such file/);
  const layer = [{ source: "skills/director/nbs-director", target: "/usr/local/bin/nbs-director", mode: "755", base64: "IyEvYmluL2Jhc2gK" }];
  const seed = planBaseImage(config, { ...facts, vmLayer: layer }, stamp).actions.find((action) => action.type === "writeSeed");
  const script = Buffer.from(seed.userData.match(/path: \/opt\/nbs\/build\/build\.sh[\s\S]*?content: (\S+)/)[1], "base64").toString("utf8");
  assert.ok(script.includes("IyEvYmluL2Jhc2gK"));
});

const GiB = 2 ** 30;
const pruneFacts = (entries, extra = {}) => ({ pool: "scald", poolPath: "/vm", entries, backing: [], runningBuilds: [], unreadable: [], ...extra });
const oldImages = [
  { name: "nbs-base-20261204T1346Z.qcow2", bytes: 6 * GiB },
  { name: "nbs-base-20261204T1346Z.json", bytes: 1000 },
  { name: "nbs-base-20261206T0111Z.qcow2", bytes: 7 * GiB },
  { name: "nbs-base-20261206T0111Z.json", bytes: 1000 },
];

test("PRN-R1: the space a build needs comes from the config (prune.baseImages.buildFreeGiB)", () => {
  const roomy = { ...config, prune: { baseImages: { keepNewest: 1, buildFreeGiB: 8 } } };
  assert.deepEqual(types(planBaseImage(roomy, { ...facts, space: { freeBytes: 10 * GiB, prune: pruneFacts(oldImages) } }, stamp)).slice(0, 1), ["downloadImage"]);
  const demanding = { ...config, prune: { baseImages: { keepNewest: 1, buildFreeGiB: 20 } } };
  const plan = planBaseImage(demanding, { ...facts, space: { freeBytes: 15 * GiB, prune: pruneFacts(oldImages) } }, stamp);
  assert.deepEqual(plan.actions.find((action) => action.type === "checkFreeSpace"), { type: "checkFreeSpace", path: "/vm", needBytes: 20 * GiB });
});

test("PRN-R1: the build's prune keeps as many newest images as the config says", () => {
  const keepTwo = { ...config, prune: { baseImages: { keepNewest: 2, buildFreeGiB: 14 } } };
  const plan = planBaseImage(keepTwo, { ...facts, space: { freeBytes: 2 * GiB, prune: pruneFacts(oldImages) } }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops[0], /nothing to prune/);
});

test("IMG-R16: with enough free space, nothing is pruned", () => {
  const plan = planBaseImage(config, { ...facts, space: { freeBytes: BUILD_FREE_BYTES, prune: pruneFacts(oldImages) } }, stamp);
  assert.deepEqual(types(plan), ["downloadImage", "writeSeed", "createOverlay", "runBuildVm", "publishImage"]);
});

test("IMG-R16: short of space, the build first prunes by the keep rule, checks the space again, then builds", () => {
  const plan = planBaseImage(config, { ...facts, space: { freeBytes: 10 * GiB, prune: pruneFacts(oldImages) } }, stamp);
  assert.deepEqual(types(plan), ["removeImageFiles", "refreshPool", "checkFreeSpace", "downloadImage", "writeSeed", "createOverlay", "runBuildVm", "publishImage"]);
  assert.deepEqual(plan.actions[0].paths, ["/vm/nbs-base-20261204T1346Z.json", "/vm/nbs-base-20261204T1346Z.qcow2"]);
  assert.deepEqual(plan.actions[2], { type: "checkFreeSpace", path: "/vm", needBytes: BUILD_FREE_BYTES });
  assert.deepEqual(plan.stops, []);
});

test("IMG-R16: when pruning cannot free enough, the plan prunes and then stops at the check, before any build file", () => {
  const plan = planBaseImage(config, { ...facts, space: { freeBytes: 2 * GiB, prune: pruneFacts(oldImages) } }, stamp);
  assert.deepEqual(types(plan).slice(0, 3), ["removeImageFiles", "refreshPool", "checkFreeSpace"]);
  assert.match(plan.notes.join("\n"), /short.*about 8\.0 GiB free after pruning.*14\.0 GiB/);
});

test("IMG-R16: short of space with nothing to prune stops at once, with the numbers", () => {
  const plan = planBaseImage(config, { ...facts, space: { freeBytes: 2 * GiB, prune: pruneFacts(oldImages.slice(2)) } }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops[0], /2\.0 GiB free in \/vm.*14\.0 GiB.*nothing to prune/);
});

test("IMG-R16: short of space when the keep rule cannot be applied stops, nothing removed", () => {
  const plan = planBaseImage(config, { ...facts, space: { freeBytes: 2 * GiB, prune: pruneFacts(oldImages, { unreadable: [{ disk: "/vm/nbs-shop.qcow2", error: "Permission denied" }] }) } }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /nbs-shop\.qcow2.*Permission denied/);
});

test("IMG-R16: free space that cannot be read stops the script", () => {
  assert.match(planBaseImage(config, { ...facts, space: { error: "ENOENT" } }, stamp).stops[0], /free space.*ENOENT/);
});

test("IMG-R18: a failed build's cleanup names its VM and every file it made, never the console log or a published image", () => {
  const { cleanup } = planBaseImage(config, facts, stamp);
  assert.deepEqual(cleanup, {
    buildVm: "nbs-build-20261202T0312Z",
    paths: ["/vm/nbs-base-20261202T0312Z.build.qcow2", "/vm/nbs-base-20261202T0312Z.status.raw", "/vm/nbs-base-20261202T0312Z.seed", "/vm/nbs-base-20261202T0312Z.seed.iso", "/vm/nbs-base-20261202T0312Z.qcow2.part"],
    manifest: "/vm/nbs-base-20261202T0312Z.json",
    image: "/vm/nbs-base-20261202T0312Z.qcow2",
  });
});

test("IMG-R18: a published image's seed goes once it is published", () => {
  const publish = planBaseImage(config, facts, stamp).actions.at(-1);
  assert.equal(publish.seedDir, "/vm/nbs-base-20261202T0312Z.seed");
  assert.equal(publish.seedIso, "/vm/nbs-base-20261202T0312Z.seed.iso");
});

test("IMG-R18 (review F3): a stamp another build already uses stops the script before anything", () => {
  const plan = planBaseImage(config, { ...facts, stampTaken: ["nbs-base-20261202T0312Z.seed"] }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops[0], /another build already uses the stamp 20261202T0312Z \(nbs-base-20261202T0312Z\.seed\): run again in a minute/);
});

test("IMG-R18 (review round 2): a stamp whose use cannot be checked stops the script", () => {
  const plan = planBaseImage(config, { ...facts, stampTaken: { error: "failed to connect to the hypervisor" } }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops[0], /cannot tell whether the stamp 20261202T0312Z is free \(failed to connect to the hypervisor\)/);
});

// --- AGC-S3 ---

test("AGC-R7: the kit tree's archive is what the build VM receives", () => {
  const seed = planBaseImage(config, facts, stamp).actions.find((action) => action.type === "writeSeed");
  assert.match(seed.userData, /path: \/opt\/nbs\/build\/kit\.tar\.gz\n.*\n.*\n\s+content: S0lU/);
  assert.doesNotMatch(seed.userData, /dotfiles/);
});

test("AGC-R7: uncommitted changes in kit/agent-setup are noted: only its last commit goes in", () => {
  const dirty = planBaseImage(config, { ...facts, kit: { ...facts.kit, dirty: true } }, stamp);
  assert.match(dirty.notes.join("\n"), /kit\/agent-setup has uncommitted changes: the image gets its last commit only/);
  assert.doesNotMatch(planBaseImage(config, facts, stamp).notes.join("\n"), /kit\/agent-setup/);
});

test("AGC-R7: a kit tree git can't read stops the script", () => {
  assert.match(planBaseImage(config, { ...facts, kit: { error: "not a tree" } }, stamp).stops[0], /cannot read kit\/agent-setup .*not a tree/);
});

test("AGC-R7: a missing mise or Codex checksum for this platform stops the script", () => {
  assert.match(planBaseImage({ ...config, mise: { ...config.mise, sha256: {} } }, facts, stamp).stops[0], /mise\.sha256 has no checksum for linux-x64/);
  assert.match(planBaseImage({ ...config, codex: { ...config.codex, sha256: {} } }, facts, stamp).stops[0], /codex\.sha256 has no checksum for linux-x64/);
});

test("AGC-D10, IMG-Q9: the config's git identity goes into the image and its manifest", () => {
  const plan = planBaseImage({ ...config, gitIdentity: { name: "Ada", email: "ada@users.noreply.github.com" } }, facts, stamp);
  assert.deepEqual(plan.actions.at(-1).manifest.git, { name: "Ada", email: "ada@users.noreply.github.com" });
  assert.doesNotMatch(plan.notes.join("\n"), /git identity/);
});

test("AGC-D10: without a git identity in the config, agents commit as the factory's, and the plan says so", () => {
  const plan = planBaseImage({ ...config, gitIdentity: null }, facts, stamp);
  assert.deepEqual(plan.actions.at(-1).manifest.git, { name: "nbs agent", email: "agent@nbs.invalid" });
  assert.match(plan.notes.join("\n"), /no git identity in the config \(git\.name, git\.email\): agents commit as nbs agent <agent@nbs\.invalid>/);
});

test("IMG-R6: the script the build VM receives installs docker-buildx", () => {
  const seed = planBaseImage(config, facts, stamp).actions.find((action) => action.type === "writeSeed");
  const [, encoded] = seed.userData.match(/path: \/opt\/nbs\/build\/build\.sh\n.*\n.*\n\s+content: (\S+)/);
  assert.match(Buffer.from(encoded, "base64").toString("utf8"), /^apt-get .* install -y .*\bdocker-buildx\b/m);
});

// --- CUT-R8: vm.generalReview (docs/specs/CUT-cut-and-review-once.md) ---

const helperSha256 = { "linux-x64": "9".repeat(64) };
const reviewConfig = { ...config, generalReview: true, codex: { ...config.codex, helperSha256 } };
const reviewFacts = { ...facts, generalReviewProof: { source: "ops/lib/codex-sandbox-proof.mjs", base64: "cHJvb2Y=" } };

test("CUT-R8: with the key, the helper's checksum is in the manifest and the proof in the guest script", () => {
  const plan = planBaseImage(reviewConfig, reviewFacts, stamp);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.at(-1).manifest.codex, { version: "0.174.0", sha256: "1".repeat(64), helperSha256: "9".repeat(64) });
  const seed = plan.actions.find((action) => action.type === "writeSeed");
  const script = Buffer.from(seed.userData.match(/path: \/opt\/nbs\/build\/build\.sh[\s\S]*?content: (\S+)/)[1], "base64").toString("utf8");
  assert.ok(script.includes("cHJvb2Y="));
});

test("CUT-R8: without the key, the plan is the same whether or not the helper is pinned", () => {
  const today = planBaseImage(config, facts, stamp);
  assert.deepEqual(planBaseImage({ ...reviewConfig, generalReview: false }, facts, stamp), today);
});

test("CUT-R8: with the key, a platform without the helper's checksum stops the plan; without the key it isn't asked", () => {
  for (const codex of [config.codex, { ...config.codex, helperSha256: { "linux-arm64": "9".repeat(64) } }]) {
    assert.deepEqual(planBaseImage({ ...config, generalReview: true, codex }, reviewFacts, stamp).stops, ["config codex.helperSha256 has no checksum for linux-x64 (vm.generalReview is on)"]);
    assert.deepEqual(planBaseImage({ ...config, generalReview: false, codex }, facts, stamp).stops, []);
  }
});

test("CUT-R8: with the key, a proof that can't be read from the repo stops the plan", () => {
  const unreadable = { ...facts, generalReviewProof: { source: "ops/lib/codex-sandbox-proof.mjs", error: "no such file" } };
  assert.match(planBaseImage(reviewConfig, unreadable, stamp).stops[0], /cannot read ops\/lib\/codex-sandbox-proof\.mjs from the repo \(CUT-R8\): no such file/);
});
