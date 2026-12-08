// Test-host test of the keep rule against libvirt itself (IMG-R17): a running VM whose disk is backed by an older
// base image keeps that image, read while QEMU holds the disk open. It boots a transient VM with no system on it
// (it waits at "no bootable device": enough for QEMU to hold its disk), in a scratch folder inside the copy's pool.
// Prerequisites: the nbs dev VM after provision-vm with testHost (/etc/nbs/test-host), libvirt's pool `default`
// active (the host copy's chain defines it), about 300 MiB of free memory.
// Run: node --test --test-concurrency=1 "ops/**/*.testhost.mjs"
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePoolPath } from "./base-image-plan.mjs";
import { applyPoolAction, observePrune } from "./image-pool.mjs";
import { planPrune } from "./prune-images-plan.mjs";
import { POOL_LOCK } from "./pool-lock.mjs";
import { requireTestHost } from "./testhost-guard.mjs";

requireTestHost();

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const URI = "qemu:///system";
const DOMAIN = "nbs-prune-test";
const virsh = (...args) => spawnSync("virsh", ["--connect", URI, ...args], { encoding: "utf8" });
const poolPath = parsePoolPath(virsh("pool-dumpxml", "default").stdout);
const scratch = mkdtempSync(join(poolPath, "prune-test-"));
// The VM's disk lives outside the pruned folder: only libvirt's list of the domain's disks can keep its image.
const diskDir = mkdtempSync(join(poolPath, "prune-test-disk-"));
// mkdtemp makes 700 folders; QEMU runs as libvirt-qemu and must reach the disks, like the pool's own folder (755).
for (const dir of [scratch, diskDir]) chmodSync(dir, 0o755);
const qcow2 = (path, backing) => execFileSync("qemu-img", ["create", "-q", "-f", "qcow2", ...(backing ? ["-F", "qcow2", "-b", backing] : []), path, "64M"]);
// prune writes its report in the user's state folder (PRN-R7): a scratch one here, never the dev VM user's.
const scratchState = () => mkdtempSync(join(scratch, "state-"));
const base = (stamp) => join(scratch, `nbs-base-${stamp}.qcow2`);

after(() => {
  virsh("destroy", DOMAIN);
  rmSync(scratch, { recursive: true, force: true });
  rmSync(diskDir, { recursive: true, force: true });
});

test("IMG-R17: a running VM's disk keeps its backing image; an unused older image goes", async () => {
  for (const stamp of ["19980101T0000Z", "19990101T0000Z", "19990102T0000Z"]) {
    qcow2(base(stamp));
    writeFileSync(base(stamp).replace(/\.qcow2$/, ".json"), "{}\n");
  }
  const disk = join(diskDir, "nbs-prune-test.qcow2");
  qcow2(disk, base("19990101T0000Z"));
  virsh("destroy", DOMAIN);
  execFileSync("virt-install", [
    "--connect", URI, "--name", DOMAIN, "--transient", "--import", "--memory", "256", "--vcpus", "1",
    "--os-variant", "generic", "--disk", `path=${disk},format=qcow2,bus=virtio`, "--network", "none",
    "--graphics", "none", "--noautoconsole",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  assert.match(virsh("domstate", DOMAIN).stdout, /running/);

  const facts = observePrune("default", scratch);
  assert.deepEqual(facts.unreadable, [], "a disk QEMU holds open is read (qemu-img -U)");
  const plan = planPrune(facts);
  assert.match(plan.notes.join("\n"), /nbs-base-19990101T0000Z\.qcow2: used by .*nbs-prune-test\.qcow2/);
  const removedStamps = plan.actions.filter((action) => action.type === "removeImageFiles").map((action) => action.stamp);
  assert.deepEqual(removedStamps, ["19980101T0000Z"]);
  for (const action of plan.actions) await applyPoolAction({ ...action, pool: "default" });
  assert.equal(existsSync(base("19990101T0000Z")), true, "the image the running VM uses stays");
  assert.equal(existsSync(base("19990102T0000Z")), true, "the newest stays");
  assert.equal(existsSync(base("19980101T0000Z")), false);
  assert.match(virsh("domstate", DOMAIN).stdout, /running/, "the VM never noticed");
});

test("IMG-R17, PRN-R2: prune --dry-run on the copy's pool reads every VM disk and changes nothing", () => {
  const before = execFileSync("ls", ["-A", poolPath], { encoding: "utf8" });
  const result = spawnSync(process.execPath, [join(REPO, "ops/prune.mjs"), "--dry-run"], { env: { ...process.env, XDG_STATE_HOME: scratchState() }, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /dry run: nothing is changed/);
  assert.equal(execFileSync("ls", ["-A", poolPath], { encoding: "utf8" }), before);
});

test("PRN-R3: while another process holds the pool's lock, prune, build-base-image and create-vm stop at once, naming it", async () => {
  const module = join(REPO, "ops/lib/pool-lock.mjs");
  const program = `
    import { takePoolLock } from ${JSON.stringify(module)};
    console.log(takePoolLock(${JSON.stringify(poolPath)}, "test holder", new Date()).ok ? "held" : "refused");
    setTimeout(() => {}, 60000);
  `;
  const holder = (await import("node:child_process")).spawn(process.execPath, ["--input-type=module", "-e", program], { stdio: ["ignore", "pipe", "inherit"] });
  try {
    const said = await new Promise((resolve) => {
      holder.stdout.once("data", (chunk) => resolve(String(chunk).trim()));
      holder.once("exit", () => resolve("exited"));
    });
    assert.equal(said, "held");
    const heldState = scratchState();
    const before = execFileSync("ls", ["-A", poolPath], { encoding: "utf8" });
    for (const script of [["ops/prune.mjs"], ["ops/build-base-image.mjs"], ["ops/create-vm.mjs", "sample"]]) {
      const run = spawnSync(process.execPath, [join(REPO, script[0]), ...script.slice(1)], { encoding: "utf8", timeout: 60000, env: { ...process.env, XDG_STATE_HOME: heldState } });
      assert.equal(run.status, 1, `${script[0]}: ${run.stdout}${run.stderr}`);
      assert.match(run.stdout + run.stderr, new RegExp(`held by test holder \\(PID ${holder.pid}`), script[0]);
    }
    assert.equal(execFileSync("ls", ["-A", poolPath], { encoding: "utf8" }), before, "nothing changed in the pool");
    // PRN-R7 (review M4): the refused prune still left its report, as failed, naming the holder.
    const refused = JSON.parse(readFileSync(join(heldState, "nbs", "prune", "last.json"), "utf8"));
    assert.equal(refused.failed, true);
    assert.match(refused.refused, new RegExp(`held by test holder \\(PID ${holder.pid}`));
    // PRN-D4: a dry run changes nothing, so it neither waits for nor takes the lock.
    const dry = spawnSync(process.execPath, [join(REPO, "ops/prune.mjs"), "--dry-run"], { env: { ...process.env, XDG_STATE_HOME: scratchState() }, encoding: "utf8", timeout: 60000 });
    assert.equal(dry.status, 0, dry.stdout + dry.stderr);
    assert.equal(JSON.parse(readFileSync(join(poolPath, POOL_LOCK), "utf8")).pid, holder.pid, "the holder's lock stays");
  } finally {
    holder.kill("SIGKILL");
    await new Promise((resolve) => holder.on("exit", resolve));
  }
  // The success path of a real run: lock taken (the killed holder's is stale), plan applied, report written, lock released.
  const state = mkdtempSync(join(scratch, "state-"));
  const real = spawnSync(process.execPath, [join(REPO, "ops/prune.mjs"), "--only", "base-images"], { encoding: "utf8", timeout: 120000, env: { ...process.env, XDG_STATE_HOME: state } });
  assert.equal(real.status, 0, real.stdout + real.stderr);
  const report = JSON.parse(readFileSync(join(state, "nbs", "prune", "last.json"), "utf8"));
  assert.equal(report.dryRun, false);
  assert.ok(report.targets["base-images"], "a base-images entry");
  assert.equal(existsSync(join(poolPath, POOL_LOCK)), false, "the lock is released");
});
