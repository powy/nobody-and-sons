// Test-host test of the keep rule against libvirt itself (IMG-R17): a running VM whose disk is backed by an older
// base image keeps that image, read while QEMU holds the disk open. It boots a transient VM with no system on it
// (it waits at "no bootable device": enough for QEMU to hold its disk), in a scratch folder inside the copy's pool.
// Prerequisites: the nbs dev VM after provision-vm with testHost (/etc/nbs/test-host), libvirt's pool `default`
// active (the host copy's chain defines it), about 300 MiB of free memory.
// Run: node --test "ops/**/*.testhost.mjs"
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePoolPath } from "./base-image-plan.mjs";
import { applyPoolAction, observePrune } from "./image-pool.mjs";
import { planPrune } from "./prune-images-plan.mjs";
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

test("IMG-R17: prune-base-images --dry-run on the copy's pool reads every VM disk and changes nothing", () => {
  const before = execFileSync("ls", ["-A", poolPath], { encoding: "utf8" });
  const result = spawnSync(process.execPath, [join(REPO, "ops/prune-base-images.mjs"), "--dry-run"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /dry run: nothing is changed/);
  assert.equal(execFileSync("ls", ["-A", poolPath], { encoding: "utf8" }), before);
});
