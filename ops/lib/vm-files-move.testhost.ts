// Test-host run of the VM files' move into vms/ (spec docs/specs/LAY-layout.md, LAY-R8, LAY-Q6, LAY-S5b; review of the
// LAY-S5b tests, B5): a throwaway directory pool in a scratch folder, a base image and a VM disk backed by it (qemu-img
// create), a domain defined on them; move-vm-files run through sudo as migrate-layout runs it, from a scratch checkout
// whose host file (never config/hosts/*) names the throwaway pool; then the host file's edit as the user (LAY-D12).
// Checks: the definition's paths, the disk's backing path, the old pool still defined, the moved domain starting (LAY-S6,
// LAY-R9: qemu opens the moved, rebased chain at its new paths; no OS: it sits in the firmware, then is destroyed), a
// second run planning nothing.
// CHANGES THE SYSTEM: refuses to run without /etc/nbs/test-host, so never on the real host (DEV-R6). It never touches the
// shared test pool, nor any domain or pool it didn't make; it removes what it made (its pool, its domain, its scratch).
// Prerequisite: libvirt (qemu:///system, this user in group libvirt), qemu-img, passwordless sudo.
// Run: node --test --test-concurrency=1 ops/lib/vm-files-move.testhost.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LIBVIRT_URI } from "./libvirt.mjs";
import { requireTestHost } from "./testhost-guard.mjs";

requireTestHost();

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const tag = Math.random().toString(36).slice(2, 8);
const POOL = `nbs-vmfiles-test-${tag}`;
const PROJECT = `vmft${tag}`;
const DOMAIN = `nbs-${PROJECT}`;
const HOST = `vmfiles-test-${tag}`;
const BASE = "nbs-base-20261201T1000Z.qcow2";
// VM-R17 (#208's follow-up): the seed folder and ISO a re-seed kept aside move with the VM.
const KEPT = [`${DOMAIN}.seed.bak-20261210T0100Z`, `${DOMAIN}.seed.iso.bak-20261210T0100Z`];

const scratch = mkdtempSync(join(tmpdir(), "nbs-vm-files-testhost-"));
const old = join(scratch, "old");
const root = join(scratch, "root");
const vms = join(root, "vms");
const checkout = join(scratch, "repo");
const hostFile = join(checkout, "config", "hosts", `${HOST}.json`);

const virsh = (...args: string[]) => spawnSync("virsh", ["--connect", LIBVIRT_URI, ...args], { encoding: "utf8" });
const sudo = (...args: string[]) => spawnSync("sudo", ["-n", ...args], { encoding: "utf8" });
const assertRan = (result: { status: number | null; stdout: string; stderr: string }, what: string) => assert.equal(result.status, 0, `${what}\n${result.stdout}\n${result.stderr}`);
const moveVmFiles = (...args: string[]) => spawnSync("sudo", ["-n", process.execPath, "ops/move-vm-files.mjs", "--from-pool", POOL, "--host", HOST, ...args], { cwd: checkout, encoding: "utf8" });
const asUser = (...args: string[]) => spawnSync(process.execPath, ["ops/move-vm-files.mjs", "--from-pool", POOL, "--host", HOST, ...args], { cwd: checkout, encoding: "utf8" });
const backingOf = (disk: string) => JSON.parse(execFileSync("qemu-img", ["info", "-U", "--output=json", disk], { encoding: "utf8" }))["backing-filename"] ?? null;

// Only what this file made: its domain, its pool, its scratch folder (vms/ is root's: removed through sudo).
after(() => {
  virsh("destroy", DOMAIN);
  virsh("undefine", DOMAIN);
  virsh("pool-destroy", POOL);
  virsh("pool-undefine", POOL);
  sudo("rm", "-rf", "--one-file-system", scratch);
});

const arch = execFileSync("uname", ["-m"], { encoding: "utf8" }).trim();
const domainXml = (folder: string) => `<domain type='kvm'>
  <name>${DOMAIN}</name>
  <memory unit='MiB'>256</memory>
  <vcpu>1</vcpu>
  <os><type arch='${arch}'>hvm</type></os>
  <devices>
    <disk type='file' device='disk'><driver name='qemu' type='qcow2'/><source file='${folder}/${DOMAIN}.qcow2'/><target dev='vda' bus='virtio'/></disk>
    <disk type='file' device='cdrom'><driver name='qemu' type='raw'/><source file='${folder}/${DOMAIN}.seed.iso'/><target dev='sda' bus='sata'/><readonly/></disk>
  </devices>
</domain>
`;

// DEV-D7: one step per test; after a failed step the rest is skipped.
let failedStep: string | null = null;
const step = (name: string, body: () => void | Promise<void>) =>
  test(name, async (t) => {
    if (failedStep) return t.skip(`an earlier step failed: ${failedStep}`);
    try {
      await body();
    } catch (error) {
      failedStep = name;
      throw error;
    }
  });

step("setup: a throwaway pool with a base image and a VM disk backed by it, a domain defined on them (not started), a scratch checkout whose host file names the pool", () => {
  // qemu (another user) must reach the files through the scratch folder (mkdtemp makes it 700): 711, the scratch only.
  chmodSync(scratch, 0o711);
  mkdirSync(old);
  mkdirSync(root);
  execFileSync("qemu-img", ["create", "-q", "-f", "qcow2", join(old, BASE), "64M"]);
  execFileSync("qemu-img", ["create", "-q", "-f", "qcow2", "-b", join(old, BASE), "-F", "qcow2", join(old, `${DOMAIN}.qcow2`)]);
  writeFileSync(join(old, `${DOMAIN}.seed.iso`), "not an ISO: never booted\n");
  writeFileSync(join(old, "not-ours.img"), "stays\n");
  mkdirSync(join(old, KEPT[0]));
  writeFileSync(join(old, KEPT[0], "user-data"), "kept seed\n");
  writeFileSync(join(old, KEPT[1]), "kept seed ISO\n");
  assertRan(virsh("pool-define-as", POOL, "dir", "--target", old), "pool-define-as");
  assertRan(virsh("pool-start", POOL), "pool-start");
  const xml = join(scratch, "domain.xml");
  writeFileSync(xml, domainXml(old));
  assertRan(virsh("define", xml), "define");
  // The scratch checkout: ops/ and the defaults copied; its own host file (never config/hosts/*).
  cpSync(join(REPO, "ops"), join(checkout, "ops"), { recursive: true });
  mkdirSync(join(checkout, "config", "hosts"), { recursive: true });
  cpSync(join(REPO, "config", "defaults.json"), join(checkout, "config", "defaults.json"));
  const host = JSON.parse(readFileSync(join(REPO, "config", "hosts", "nbs-nobody-and-sons.json"), "utf8"));
  writeFileSync(hostFile, `${JSON.stringify({ ...host, layout: "split", paths: { ...host.paths, root }, libvirt: { ...host.libvirt, pool: POOL }, projects: { [PROJECT]: { github: `nbs--placeholder/${PROJECT}` } } }, null, 2)}\n`);
});

step("LAY-R8: a dry run plans the move and changes nothing", () => {
  const dry = asUser("--dry-run");
  assertRan(dry, "move-vm-files --dry-run");
  assert.match(dry.stdout, new RegExp(`${DOMAIN}\\.qcow2`));
  for (const name of KEPT) assert.ok(dry.stdout.includes(name), `the dry run shows ${name} moving`);
  assert.equal(existsSync(join(old, `${DOMAIN}.qcow2`)), true);
  assert.equal(existsSync(vms), false);
});

step("LAY-R8, WS-S5c, VM-R17: the move: the files in vms/ (root:libvirt 2775) with the seeds a re-seed kept, the disk backed by the base image's new path, the definition pointing there, the old pool still defined with what isn't the factory's", () => {
  assertRan(moveVmFiles(), "move-vm-files");
  assert.equal(execFileSync("stat", ["-c", "%U:%G %a", vms], { encoding: "utf8" }).trim(), "root:libvirt 2775");
  assert.equal(backingOf(join(vms, `${DOMAIN}.qcow2`)), join(vms, BASE));
  const xml = virsh("dumpxml", "--inactive", DOMAIN).stdout;
  assert.match(xml, new RegExp(`<source file='${vms}/${DOMAIN}\\.qcow2'/>`));
  assert.match(xml, new RegExp(`<source file='${vms}/${DOMAIN}\\.seed\\.iso'/>`));
  assert.doesNotMatch(xml, new RegExp(`${old}/`));
  assert.equal(virsh("pool-info", POOL).status, 0, "the old pool is left defined");
  assert.equal(readFileSync(join(old, "not-ours.img"), "utf8"), "stays\n");
  for (const name of KEPT) assert.equal(existsSync(join(old, name)), false, `${name} left in the old pool`);
  assert.equal(sudo("cat", join(vms, KEPT[0], "user-data")).stdout, "kept seed\n");
  assert.equal(sudo("cat", join(vms, KEPT[1])).stdout, "kept seed ISO\n");
  assert.equal(virsh("domstate", DOMAIN).stdout.trim(), "shut off", "not started yet");
});

step("LAY-R9 (LAY-S6): the moved domain starts: qemu opens its disk and the base image at their new paths in vms/", () => {
  assertRan(virsh("start", DOMAIN), "virsh start");
  assert.equal(virsh("domstate", DOMAIN).stdout.trim(), "running");
  assertRan(virsh("destroy", DOMAIN), "virsh destroy");
});

step("LAY-R8: a second run plans nothing", () => {
  const again = moveVmFiles();
  assertRan(again, "move-vm-files, again");
  assert.match(again.stdout, /Nothing to do\./);
});

step("LAY-Q6, LAY-D12: libvirt.pool removed from the scratch host file as the user, the old file kept beside it; again, nothing", () => {
  const before = readFileSync(hostFile, "utf8");
  assertRan(asUser("--drop-pool-key"), "move-vm-files --drop-pool-key");
  assert.equal(JSON.parse(readFileSync(hostFile, "utf8")).libvirt.pool, undefined);
  assert.equal(readFileSync(`${hostFile}.before-lay-s5b`, "utf8"), before);
  const again = asUser("--drop-pool-key");
  assertRan(again, "move-vm-files --drop-pool-key, again");
  assert.match(again.stdout, /Nothing to do\./);
});
