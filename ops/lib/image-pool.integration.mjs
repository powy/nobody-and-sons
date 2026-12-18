// Integration test of the base-image pool's housekeeping (ops/lib/image-pool.mjs) in a scratch folder: real qcow2
// files and backing chains made with qemu-img, no libvirt (the domains' disks are read by the test-host run).
// Prerequisites: qemu-img on the PATH; not run as root (a mode-000 file must be unreadable).
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyPoolAction, backingOfPoolDisks, claimingStamp, observePoolFolder, ownsStamp, poolEntries, removeBuildFiles } from "./image-pool.mjs";
import { applyImageAction } from "./libvirt.mjs";
import { planPrune } from "./prune-images-plan.ts";

let scratch;
const qcow2 = (path, backing, cwd) => execFileSync("qemu-img", ["create", "-q", "-f", "qcow2", ...(backing ? ["-F", "qcow2", "-b", backing] : []), path, "1G"], { cwd });

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-pool-"));
});

after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const fill = (dir) => {
  mkdirSync(dir);
  for (const stamp of ["20261204T1346Z", "20261204T1442Z", "20261206T0111Z"]) {
    qcow2(join(dir, `nbs-base-${stamp}.qcow2`));
    writeFileSync(join(dir, `nbs-base-${stamp}.json`), "{}\n");
    mkdirSync(join(dir, `nbs-base-${stamp}.seed`));
    writeFileSync(join(dir, `nbs-base-${stamp}.seed`, "user-data"), "#cloud-config\n");
  }
  qcow2(join(dir, "nbs-sample.qcow2"), join(dir, "nbs-base-20261204T1346Z.qcow2"));
  writeFileSync(join(dir, "nbs-sample.push.pub"), "ssh-ed25519 AAAA test\n");
};

test("IMG-R17: a VM disk in the pool keeps the image it is backed by; the rest of the older builds go", async () => {
  const dir = join(scratch, "pool");
  fill(dir);
  const entries = poolEntries(dir);
  assert.ok(entries.some((entry) => entry.name === "nbs-base-20261204T1346Z.seed" && entry.bytes > 0), "a folder counts its files");
  const { backing, unreadable } = backingOfPoolDisks(dir, entries);
  assert.deepEqual(unreadable, []);
  assert.deepEqual(backing, [{ image: join(dir, "nbs-base-20261204T1346Z.qcow2"), by: join(dir, "nbs-sample.qcow2") }]);
  const plan = planPrune({ pool: "unused", poolPath: dir, entries, backing, runningBuilds: [], unreadable });
  for (const action of plan.actions.filter((action) => action.type === "removeImageFiles")) await applyPoolAction(action);
  assert.deepEqual(
    poolEntries(dir).map((entry) => entry.name).sort(),
    [
      "nbs-base-20261204T1346Z.json", "nbs-base-20261204T1346Z.qcow2", "nbs-base-20261204T1346Z.seed",
      "nbs-base-20261206T0111Z.json", "nbs-base-20261206T0111Z.qcow2", "nbs-base-20261206T0111Z.seed",
      "nbs-sample.push.pub", "nbs-sample.qcow2",
    ],
  );
});

test("IMG-R17: a disk in the pool whose header cannot be read is reported, never guessed", () => {
  const dir = join(scratch, "locked");
  fill(dir);
  chmodSync(join(dir, "nbs-sample.qcow2"), 0o000);
  try {
    const { unreadable } = backingOfPoolDisks(dir, poolEntries(dir));
    assert.equal(unreadable.length, 1);
    assert.equal(unreadable[0].disk, join(dir, "nbs-sample.qcow2"));
  } finally {
    chmodSync(join(dir, "nbs-sample.qcow2"), 0o644);
  }
});

test("IMG-R18: a failed build's cleanup removes its files, keeps its console log, and a manifest only goes without its image", () => {
  const dir = join(scratch, "failed");
  mkdirSync(dir);
  const name = (suffix) => join(dir, `nbs-base-20261207T0100Z.${suffix}`);
  for (const suffix of ["build.qcow2", "status.raw", "seed.iso", "qcow2.part", "json", "console.log"]) writeFileSync(name(suffix), "x");
  mkdirSync(name("seed"));
  writeFileSync(join(name("seed"), "user-data"), "x");
  const cleanup = { buildVm: "nbs-build-20261207T0100Z", paths: ["build.qcow2", "status.raw", "seed", "seed.iso", "qcow2.part"].map(name), manifest: name("json"), image: name("qcow2") };
  removeBuildFiles(cleanup);
  removeBuildFiles(cleanup); // twice: a signal may arrive while the first one runs
  for (const suffix of ["build.qcow2", "status.raw", "seed", "seed.iso", "qcow2.part", "json"]) assert.equal(existsSync(name(suffix)), false, suffix);
  assert.equal(existsSync(name("console.log")), true);
  writeFileSync(name("qcow2"), "published");
  writeFileSync(name("json"), "{}");
  removeBuildFiles(cleanup);
  assert.equal(existsSync(name("json")), true, "a published image keeps its manifest");
});

test("IMG-R18: a build stopped by a signal (SIGTERM) cleans up before it exits", async () => {
  const { code, overlay } = await runChild("await new Promise((resolve) => setTimeout(resolve, 60000)); return true;", "SIGTERM");
  assert.notEqual(code, 0);
  assert.equal(existsSync(overlay), false);
});

test("IMG-R16: the free-space check passes with room and stops with the numbers without", async () => {
  await applyImageAction({ type: "checkFreeSpace", path: scratch, needBytes: 1 });
  await assert.rejects(applyImageAction({ type: "checkFreeSpace", path: scratch, needBytes: 2 ** 60 }), /GiB free in .*a build needs .*GiB/);
});

test("IMG-R17: a whole chain counts: a disk on an intermediate disk on a base image keeps the base image", () => {
  const dir = join(scratch, "chain");
  fill(dir);
  qcow2(join(dir, "mid.qcow2"), join(dir, "nbs-base-20261204T1442Z.qcow2"));
  qcow2(join(dir, "nbs-shop.qcow2"), join(dir, "mid.qcow2"));
  const { backing } = backingOfPoolDisks(dir, poolEntries(dir));
  assert.ok(backing.some((entry) => entry.image === join(dir, "nbs-base-20261204T1442Z.qcow2") && entry.by === join(dir, "nbs-shop.qcow2")), JSON.stringify(backing));
});

test("IMG-R17: a backing file given as a relative name, or through a symlink, is resolved to the image's real path", () => {
  const dir = join(scratch, "relative");
  fill(dir);
  qcow2("nbs-rel.qcow2", "nbs-base-20261204T1442Z.qcow2", dir);
  const link = join(scratch, "pool-link");
  symlinkSync(dir, link);
  qcow2(join(dir, "nbs-via-link.qcow2"), join(link, "nbs-base-20261204T1346Z.qcow2"));
  const facts = observePoolFolder("unused", link);
  assert.equal(facts.poolPath, dir, "the pool's own path is resolved too");
  const plan = planPrune({ ...facts, runningBuilds: [] });
  const removed = plan.actions.filter((action) => action.type === "removeImageFiles").map((action) => action.stamp);
  assert.deepEqual(removed, [], "both older images are in use");
});

const runChild = async (body, signal, { owned = true, buildVm = null } = {}) => {
  const dir = mkdtempSync(join(scratch, "run-"));
  const overlay = join(dir, "nbs-base-20261207T0200Z.build.qcow2");
  const module = fileURLToPath(new URL("./image-pool.mjs", import.meta.url));
  const program = `
    import { chmodSync, writeFileSync } from "node:fs";
    import { dirname } from "node:path";
    import { runWithCleanup } from ${JSON.stringify(module)};
    const cleanup = { buildVm: ${JSON.stringify(buildVm)}, paths: [${JSON.stringify(overlay)}], manifest: "/nonexistent.json", image: "/nonexistent.qcow2" };
    try {
      process.exitCode = (await runWithCleanup(async () => {
        writeFileSync(${JSON.stringify(overlay)}, "disk");
        console.log("ready");
        ${body}
      }, cleanup, () => ${owned})) ? 0 : 1;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", program], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const exited = new Promise((resolve) => child.on("exit", (exitCode, signalName) => resolve(exitCode ?? signalName)));
  const ready = await Promise.race([new Promise((resolve) => child.stdout.once("data", () => resolve(true))), exited.then(() => false)]);
  assert.ok(ready, "the build started");
  if (signal) child.kill(signal);
  return { code: await exited, overlay, stderr };
};

test("IMG-R18: a build whose step throws cleans up and fails", async () => {
  const { code, overlay } = await runChild('throw new Error("qemu-img: No space left on device");');
  assert.notEqual(code, 0);
  assert.equal(existsSync(overlay), false);
});

test("IMG-R18: a build the guest reports failed (work returns false) cleans up and fails", async () => {
  const { code, overlay } = await runChild("return false;");
  assert.notEqual(code, 0);
  assert.equal(existsSync(overlay), false);
});

test("IMG-R18: Ctrl-C (SIGINT) cleans up like SIGTERM", async () => {
  const { code, overlay } = await runChild("await new Promise((resolve) => setTimeout(resolve, 60000)); return true;", "SIGINT");
  assert.notEqual(code, 0);
  assert.equal(existsSync(overlay), false);
});

test("IMG-R18: a build that succeeds keeps what it made", async () => {
  const { code, overlay } = await runChild("return true;");
  assert.equal(code, 0);
  assert.equal(existsSync(overlay), true);
});

test("IMG-R18 (review F3): a run that never claimed its stamp removes nothing: the files are another build's", async () => {
  const { code, overlay } = await runChild('throw new Error("EEXIST");', null, { owned: false });
  assert.notEqual(code, 0);
  assert.equal(existsSync(overlay), true);
});

test("IMG-R18 (review F3): the seed folder is the claim: only its EEXIST means another build owns the stamp", () => {
  const dir = join(scratch, "claim");
  mkdirSync(dir);
  let collision;
  try {
    mkdirSync(dir);
  } catch (error) {
    collision = error;
  }
  assert.equal(ownsStamp(collision, dir), false);
  assert.equal(ownsStamp(collision, join(scratch, "other")), true);
  assert.equal(ownsStamp(new Error("xorriso failed"), dir), true);
  assert.equal(ownsStamp(undefined, dir), true);
});

// Only a reachable libvirt answers "domain not found"; without one, virsh fails to connect and that is rightly said.
const libvirtReachable = () => {
  try {
    execFileSync("virsh", ["--connect", "qemu:///system", "list", "--name"], { stdio: "ignore", timeout: 10000 });
    return true;
  } catch {
    return false;
  }
};

test("IMG-R18 (review F1): a build VM that no longer exists is not an error: the files still go, quietly", { skip: !libvirtReachable() && "needs a reachable libvirt (qemu:///system)" }, async () => {
  const { code, overlay, stderr } = await runChild('throw new Error("boom");', null, { buildVm: "nbs-build-19700101T0000Z" });
  assert.notEqual(code, 0);
  assert.equal(existsSync(overlay), false);
  assert.doesNotMatch(stderr, /could not stop the build VM/);
});

test("IMG-R18 (review F5): a cleanup that cannot remove a file says so, and the build's own error is still the one reported", async () => {
  const { code, overlay, stderr } = await runChild('chmodSync(dirname(cleanup.paths[0]), 0o555); throw new Error("the original failure");');
  chmodSync(dirname(overlay), 0o755);
  assert.notEqual(code, 0);
  assert.match(stderr, /could not remove every file of the build/);
  assert.match(stderr, /the original failure/);
});

test("IMG-R18 (review round 2): a run owns its stamp only once its seed folder was made", async () => {
  const seedDir = "/pool/nbs-base-20261207T0300Z.seed";
  const writeSeed = { type: "writeSeed", dir: seedDir };
  const fails = (error) => async () => {
    throw error;
  };
  const collision = Object.assign(new Error("EEXIST"), { code: "EEXIST", syscall: "mkdir", path: seedDir });
  const denied = Object.assign(new Error("EACCES"), { code: "EACCES", syscall: "mkdir", path: seedDir });
  const xorriso = new Error("xorriso failed");

  const ok = claimingStamp(async () => {});
  assert.equal(ok.owned(), false, "nothing made yet");
  await ok.apply({ type: "verifyImage" });
  assert.equal(ok.owned(), false, "a step before the seed makes no file with the stamp");
  await ok.apply(writeSeed);
  assert.equal(ok.owned(), true);

  for (const [error, owned] of [[collision, false], [denied, false], [xorriso, true]]) {
    const claim = claimingStamp(fails(error));
    await assert.rejects(claim.apply(writeSeed));
    assert.equal(claim.owned(), owned, error.message);
  }
});
