// Integration test of the VM files' move into vms/ (spec docs/specs/LAY-layout.md, LAY-R8, LAY-Q6, LAY-S5b; from
// WS-S5c): what is observed of a real old pool folder (its files, each disk's backing path read by the real qemu-img),
// the real renames and rebases, the pools' locks, and libvirt.pool removed from a scratch host file; libvirt is a stub
// that answers only the calls the move makes (the pool's folder, the domains' definitions, define).
// Prerequisite: qemu-img on the PATH (else skipped); /dev/shm writable, another filesystem (else its case skipped).
// Runs as the current user; changes nothing outside its scratch folders.
// Run: node --test ops/lib/vm-files-move.integration.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lockRecord, POOL_LOCK } from "./pool-lock.mjs";
import { bootId, startTimeOf } from "./proc.mjs";
import { planDropPoolKey, planVmFilesMove } from "./vm-files-move.ts";
import { applyHostFileAction, applyVmFilesAction, moveVmFiles, observeDropPoolKey, observeVmFilesMove } from "./vm-files-move-io.ts";

const qemuImg = spawnSync("qemu-img", ["--version"]).status === 0;
const shmUsable = (() => {
  try {
    accessSync("/dev/shm", constants.W_OK);
    return statSync("/dev/shm").dev !== statSync(tmpdir()).dev;
  } catch {
    return false;
  }
})();
const scratch = mkdtempSync(join(tmpdir(), "nbs-vm-files-move-"));
const shm = shmUsable ? mkdtempSync("/dev/shm/nbs-vm-files-move-") : null;
after(() => {
  rmSync(scratch, { recursive: true, force: true });
  if (shm) rmSync(shm, { recursive: true, force: true });
});

const base = "nbs-base-20261201T1000Z.qcow2";
const backingOf = (disk: string) => JSON.parse(execFileSync("qemu-img", ["info", "-U", "--output=json", disk], { encoding: "utf8" }))["backing-filename"] ?? null;

/** An old pool folder with a base image, a VM disk backed by it, a seed folder and ISO, and a file that isn't the factory's. */
const oldPool = (name: string, { rootIn = scratch } = {}) => {
  const old = join(scratch, name, "old");
  const root = join(rootIn, name, "new");
  mkdirSync(old, { recursive: true });
  mkdirSync(join(root, "vms"), { recursive: true });
  chmodSync(join(root, "vms"), 0o2775);
  execFileSync("qemu-img", ["create", "-q", "-f", "qcow2", join(old, base), "16M"]);
  execFileSync("qemu-img", ["create", "-q", "-f", "qcow2", "-b", join(old, base), "-F", "qcow2", join(old, "nbs-shop.qcow2")]);
  mkdirSync(join(old, "nbs-shop.seed"));
  writeFileSync(join(old, "nbs-shop.seed", "user-data"), "#cloud-config\n");
  writeFileSync(join(old, "nbs-shop.seed.iso"), "iso\n");
  writeFileSync(join(old, "user-disk.img"), "not ours\n");
  // The host file names the old pool until the move drops it (LAY-Q6, LAY-D12).
  return { old, root, vms: join(root, "vms"), config: { hostName: "box", root, layout: "split", libvirtPool: "scald", projects: [{ name: "shop" }] } };
};

const xmlIn = (folder: string) => `<domain><name>nbs-shop</name><devices><disk type='file' device='disk'><source file='${folder}/nbs-shop.qcow2'/></disk><disk type='file' device='cdrom'><source file='${folder}/nbs-shop.seed.iso'/></disk></devices></domain>\n`;

/**
 * libvirt, stubbed (review of the LAY-S5b tests, B4a): only the calls the move makes, with exactly these arguments;
 * any other throws. define changes what dumpxml gives next, as libvirt would; the old pool's volumes are its folder as
 * of its last refresh (review of LAY-S5b, R-S4); state.active false: the pool isn't started; state.defined false: the
 * user ran virsh pool-undefine scald (C-S2).
 */
const libvirt = (old: string, { nbsFolder = null as string | null, domainXml = null as string | null } = {}) => {
  const defined: string[] = [];
  const state = { active: true, defined: true };
  let xml = domainXml ?? xmlIn(old);
  let volumes = readdirSync(old);
  const notFound = (pool: string) => Object.assign(new Error("virsh failed"), { stderr: `error: failed to get pool '${pool}'\nerror: Storage pool not found: no storage pool with matching name '${pool}'\n` });
  const inactive = () => Object.assign(new Error("virsh failed"), { stderr: "error: Requested operation is not valid: storage pool 'scald' is not active\n" });
  const virsh = (args: string[], input?: string) => {
    const call = args.join(" ");
    if (call.endsWith(" scald") && !state.defined) throw notFound("scald");
    if (call === "pool-dumpxml scald") return `<pool type='dir'><name>scald</name><target><path>${old}</path></target></pool>\n`;
    if (call === "vol-list scald") {
      if (!state.active) throw inactive();
      return ` Name                 Path\n------------------------------------------------\n${volumes.map((name) => ` ${name}   ${old}/${name}\n`).join("")}\n`;
    }
    if (call === "pool-refresh scald") {
      if (!state.active) throw inactive();
      volumes = readdirSync(old);
      return "Pool scald refreshed\n";
    }
    if (call === "pool-dumpxml nbs") {
      if (nbsFolder === null) throw notFound("nbs");
      return `<pool type='dir'><name>nbs</name><target><path>${nbsFolder}</path></target></pool>\n`;
    }
    if (call === "list --all --name") return "nbs-shop\n\n";
    if (call === "dumpxml --inactive nbs-shop") return xml;
    if (call === "domstate nbs-shop") return "shut off\n";
    if (call === "dominfo nbs-shop") return "Name:           nbs-shop\nManaged save:   no\n";
    if (call === "snapshot-list --name nbs-shop") return "\n";
    if (call === "define /dev/stdin") {
      defined.push(input ?? "");
      xml = input ?? "";
      return "";
    }
    throw new Error(`unexpected virsh ${call}`);
  };
  return { virsh, defined, state };
};

// vms/ is root:libvirt 2775 on a host (made by move-vm-files or install-host); this test runs unprivileged, so the
// owner's and group's names are read as those (the mode is the real one).
const AS_ROOT = { userName: () => "root", groupName: () => "libvirt" };

type Plan = { stops: string[]; actions: Array<Record<string, unknown>>; notes: string[] };
const apply = async (plan: Plan, virsh: unknown) => {
  for (const action of plan.actions) await applyVmFilesAction(action, { virsh });
};

test("LAY-R8: observed: the old pool's folder and files, vms/ and the filesystems, each disk's backing path (the real qemu-img), the domains, the pools' locks", { skip: !qemuImg && "qemu-img is not installed" }, () => {
  const { old, config } = oldPool("observe");
  const { virsh } = libvirt(old);
  const facts = observeVmFilesMove(config, "scald", { virsh, accounts: AS_ROOT }) as Record<string, any>;
  assert.deepEqual(facts.oldPool, { folder: old });
  assert.equal(facts.oldFolder.kind, "dir");
  assert.equal(facts.vms.kind, "dir");
  assert.equal(facts.oldFolder.dev, facts.vms.dev);
  assert.deepEqual([...facts.oldEntries].sort(), [base, "nbs-shop.qcow2", "nbs-shop.seed", "nbs-shop.seed.iso", "user-disk.img"]);
  assert.deepEqual(facts.newEntries, []);
  assert.deepEqual(facts.disks[join(old, "nbs-shop.qcow2")], { backing: join(old, base) });
  assert.deepEqual(facts.disks[join(old, base)], { backing: null });
  assert.deepEqual(facts.domains["nbs-shop"], { xml: xmlIn(old), managedSave: false, snapshots: 0 });
  assert.deepEqual(facts.vmStates, { shop: "shut off" });
  assert.deepEqual(facts.nbsPool, { defined: false });
  assert.deepEqual(facts.poolLocks, { old: null, nbs: null });
});

test("LAY-R8, WS-S5c: the real move: each file in vms/, the disk backed by the base image's new path (metadata only), the definition given to libvirt; a second observation plans nothing; the old pool's other file left", { skip: !qemuImg && "qemu-img is not installed" }, async () => {
  const { old, vms, config } = oldPool("move");
  const { virsh, defined } = libvirt(old);
  const plan = planVmFilesMove(config, observeVmFilesMove(config, "scald", { virsh, accounts: AS_ROOT })) as Plan;
  assert.deepEqual(plan.stops, []);
  await apply(plan, virsh);
  assert.equal(backingOf(join(vms, "nbs-shop.qcow2")), join(vms, base));
  assert.equal(readFileSync(join(vms, "nbs-shop.seed", "user-data"), "utf8"), "#cloud-config\n");
  assert.deepEqual(defined, [xmlIn(vms)]);
  assert.equal(existsSync(join(old, "user-disk.img")), true);
  assert.equal(existsSync(join(old, "nbs-shop.qcow2")), false);
  const again = planVmFilesMove(config, observeVmFilesMove(config, "scald", { virsh, accounts: AS_ROOT })) as Plan;
  assert.deepEqual(again.stops, []);
  assert.deepEqual(again.actions, []);
});

test("LAY-R8 (review of the LAY-S5b tests, B4b): a run stopped after the base image's rename: the disk's old backing path read without error (the file is gone), the rest moved and rebased, then nothing", { skip: !qemuImg && "qemu-img is not installed" }, async () => {
  const { old, vms, config } = oldPool("stopped");
  const { virsh } = libvirt(old);
  execFileSync("mv", [join(old, base), join(vms, base)]);
  const facts = observeVmFilesMove(config, "scald", { virsh, accounts: AS_ROOT }) as Record<string, any>;
  assert.deepEqual(facts.disks[join(old, "nbs-shop.qcow2")], { backing: join(old, base) });
  const plan = planVmFilesMove(config, facts) as Plan;
  assert.deepEqual(plan.stops, []);
  await apply(plan, virsh);
  assert.equal(backingOf(join(vms, "nbs-shop.qcow2")), join(vms, base));
  assert.deepEqual((planVmFilesMove(config, observeVmFilesMove(config, "scald", { virsh, accounts: AS_ROOT })) as Plan).actions, []);
});

test("LAY-R8 (review of the LAY-S5b tests, B3): a real run holds the old pool's lock, and nbs's when it is defined, from before it observes to its last action: a lock held by another stops it, nothing moved; its own released at the end", { skip: !qemuImg && "qemu-img is not installed" }, async () => {
  const live = () => {
    const record = lockRecord({ bootId: bootId(), pid: process.pid, start: startTimeOf(process.pid), what: "prune", now: new Date() });
    assert.ok(record.ok);
    return record.text;
  };
  const held = oldPool("held");
  writeFileSync(join(held.old, POOL_LOCK), live());
  const first = await moveVmFiles(held.config, "scald", { virsh: libvirt(held.old).virsh, dryRun: false, now: new Date(), accounts: AS_ROOT });
  assert.equal(first.ok, false);
  assert.match(first.error, /locked by prune/);
  assert.equal(existsSync(join(held.old, "nbs-shop.qcow2")), true);
  assert.deepEqual(readdirSync(held.vms), []);
  const heldNbs = oldPool("held-nbs");
  writeFileSync(join(heldNbs.vms, POOL_LOCK), live());
  const second = await moveVmFiles(heldNbs.config, "scald", { virsh: libvirt(heldNbs.old, { nbsFolder: heldNbs.vms }).virsh, dryRun: false, now: new Date(), accounts: AS_ROOT });
  assert.equal(second.ok, false);
  assert.match(second.error, /locked by prune/);
  assert.equal(existsSync(join(heldNbs.old, "nbs-shop.qcow2")), true);
  const free = oldPool("free");
  const done = await moveVmFiles(free.config, "scald", { virsh: libvirt(free.old).virsh, dryRun: false, now: new Date(), accounts: AS_ROOT });
  assert.equal(done.ok, true, done.error);
  assert.equal(existsSync(join(free.vms, "nbs-shop.qcow2")), true);
  assert.equal(existsSync(join(free.old, POOL_LOCK)), false, "its own lock released");
  // A dry run takes no lock and changes nothing.
  const dry = oldPool("dry");
  const planned = await moveVmFiles(dry.config, "scald", { virsh: libvirt(dry.old).virsh, dryRun: true, now: new Date(), accounts: AS_ROOT });
  assert.equal(planned.ok, true);
  assert.equal(existsSync(join(dry.old, "nbs-shop.qcow2")), true);
  assert.equal(existsSync(join(dry.old, POOL_LOCK)), false);
});

test("LAY-R8, LAY-R3: a rename never replaces what appeared at the target since the plan, nor follows a link swapped in at the source or on the way to vms/", { skip: !qemuImg && "qemu-img is not installed" }, async () => {
  const { old, vms, root } = oldPool("refuse");
  const { virsh } = libvirt(old);
  // Each rename's two sides walked (LAY-R3): the target from the new root, the source from /.
  const walks = { walkFrom: root, sourceWalkFrom: "/" };
  writeFileSync(join(vms, "nbs-shop.seed.iso"), "appeared\n");
  await assert.rejects(applyVmFilesAction({ type: "moveVmFile", from: join(old, "nbs-shop.seed.iso"), to: join(vms, "nbs-shop.seed.iso"), ...walks }, { virsh }), /appeared since the plan: nothing moved/);
  assert.equal(readFileSync(join(vms, "nbs-shop.seed.iso"), "utf8"), "appeared\n");
  assert.equal(readFileSync(join(old, "nbs-shop.seed.iso"), "utf8"), "iso\n");
  // The source swapped for a link: refused, the link's target untouched.
  const elsewhere = join(scratch, "refuse", "elsewhere");
  writeFileSync(elsewhere, "secret\n");
  rmSync(join(old, "user-disk.img"));
  symlinkSync(elsewhere, join(old, "user-disk.img"));
  await assert.rejects(applyVmFilesAction({ type: "moveVmFile", from: join(old, "user-disk.img"), to: join(vms, "user-disk.img"), ...walks }, { virsh }), /is a link since the plan: nothing moved/);
  assert.equal(existsSync(join(vms, "user-disk.img")), false);
  // Review of the LAY-S5b tests, m7: a link at the disk is refused before qemu-img, define or the label touch it.
  symlinkSync(elsewhere, join(vms, "nbs-link.qcow2"));
  await assert.rejects(applyVmFilesAction({ type: "rebaseDisk", disk: join(vms, "nbs-link.qcow2"), backing: join(vms, base), format: "qcow2", walkFrom: root }, { virsh }), /nbs-link\.qcow2 is a link or not a file: never followed/);
  await assert.rejects(applyVmFilesAction({ type: "defineDomain", name: "nbs-shop", xml: "<domain/>\n", files: [join(vms, "nbs-link.qcow2")] }, { virsh }), /nbs-link\.qcow2 is a link or not a file: the definition isn't given to libvirt/);
  assert.equal(readFileSync(elsewhere, "utf8"), "secret\n");
  // vms/ swapped for a link: the walk from the root refuses the rename and the label.
  rmSync(vms, { recursive: true });
  mkdirSync(join(scratch, "refuse", "other"));
  symlinkSync(join(scratch, "refuse", "other"), vms);
  await assert.rejects(applyVmFilesAction({ type: "moveVmFile", from: join(old, base), to: join(vms, base), ...walks }, { virsh }), /never followed/);
  await assert.rejects(applyVmFilesAction({ type: "labelTree", path: vms, walkFrom: root }, { virsh }), /never followed/);
  assert.equal(existsSync(join(old, base)), true);
});

test("LAY-D11 (review of the LAY-S5b tests, m5): vms/ on another filesystem (a tmpfs) than the old pool: observed, and the plan stops before any change", { skip: (!qemuImg && "qemu-img is not installed") || (!shmUsable && "/dev/shm is not another writable filesystem") }, () => {
  const { old, config } = oldPool("tmpfs", { rootIn: shm ?? scratch });
  const facts = observeVmFilesMove(config, "scald", { virsh: libvirt(old).virsh, accounts: AS_ROOT }) as Record<string, any>;
  assert.notEqual(facts.oldFolder.dev, facts.vms.dev);
  const plan = planVmFilesMove(config, facts) as Plan;
  assert.match(plan.stops.join("\n"), /different filesystems: the VM files move only by a rename \(LAY-D11\)/);
  assert.deepEqual(plan.actions, []);
});

test("LAY-Q6, LAY-D12: libvirt.pool removed from a scratch host file: written whole (no temporary file left), its mode kept, the old file kept beside it; a second run changes nothing", { skip: !qemuImg && "qemu-img is not installed" }, async () => {
  const { old, vms, config } = oldPool("host-file");
  const { virsh } = libvirt(old);
  await apply(planVmFilesMove(config, observeVmFilesMove(config, "scald", { virsh, accounts: AS_ROOT })) as Plan, virsh);
  const hosts = join(scratch, "host-file", "config", "hosts");
  mkdirSync(hosts, { recursive: true });
  const path = join(hosts, "box.json");
  const before = `{\n  "layout": "split",\n  "libvirt": {\n    "pool": "scald"\n  }\n}\n`;
  writeFileSync(path, before, { mode: 0o640 });
  // Review of LAY-S5b (C): a temporary file left by a writer that died: removed, never in the way.
  writeFileSync(join(hosts, ".box.json.nbs-write-2147483646.tmp"), "half\n");
  const plan = planDropPoolKey(config, observeDropPoolKey(config, "scald", path, { virsh })) as Plan;
  assert.deepEqual(plan.stops, []);
  for (const action of plan.actions) await applyHostFileAction(action);
  assert.equal(readFileSync(path, "utf8"), `{\n  "layout": "split",\n  "libvirt": {\n  }\n}\n`);
  assert.equal(statSync(path).mode & 0o777, 0o640);
  assert.equal(readFileSync(`${path}.before-lay-s5b`, "utf8"), before);
  assert.deepEqual(readdirSync(hosts).sort(), ["box.json", "box.json.before-lay-s5b"]);
  const again = planDropPoolKey({ ...config, libvirtPool: "nbs" }, observeDropPoolKey({ ...config, libvirtPool: "nbs" }, "scald", path, { virsh })) as Plan;
  assert.deepEqual(again.stops, []);
  assert.deepEqual(again.actions, []);
  void vms;
});

// ---- Review of LAY-S5b (correctness, risk) ----
const asUser = process.getuid?.() !== 0;

test("Review of LAY-S5b, R-S4: the drop step, as you, lists the old pool through libvirt (its folder may be root's, 711): before the move it stops, after the root step's refresh it plans the edit; a pool not started and a folder you can't read: a stop that says so", { skip: (!qemuImg && "qemu-img is not installed") || (!asUser && "as root, a folder's mode doesn't keep you out") }, async () => {
  const { old, config } = oldPool("drop-as-user");
  const { virsh, state } = libvirt(old);
  const hosts = join(scratch, "drop-as-user", "config", "hosts");
  mkdirSync(hosts, { recursive: true });
  const path = join(hosts, "box.json");
  writeFileSync(path, `{\n  "layout": "split",\n  "libvirt": {\n    "pool": "scald"\n  }\n}\n`);
  // 311: the owner (this test's user) can pass through but not list it, as a 711 folder of root's is to you.
  chmodSync(old, 0o311);
  try {
    const before = planDropPoolKey(config, observeDropPoolKey(config, "scald", path, { virsh })) as Plan;
    assert.match(before.stops.join("\n"), /the VM files haven't all moved \(.*nbs-shop\.qcow2/);
    chmodSync(old, 0o755);
    await apply(planVmFilesMove(config, observeVmFilesMove(config, "scald", { virsh, accounts: AS_ROOT })) as Plan, virsh);
    chmodSync(old, 0o311);
    const afterMove = planDropPoolKey(config, observeDropPoolKey(config, "scald", path, { virsh })) as Plan;
    assert.deepEqual(afterMove.stops, []);
    assert.equal(afterMove.actions.length, 1);
    state.active = false;
    const unread = planDropPoolKey(config, observeDropPoolKey(config, "scald", path, { virsh })) as Plan;
    assert.match(unread.stops.join("\n"), /whether the VM files have all moved can't be read: the pool scald isn't active and its folder .* can't be read as you/);
  } finally {
    chmodSync(old, 0o755);
  }
});

test("Review of LAY-S5b (C): a dry run as you that can't read the old pool's folder: a stop that says so, never a crash", { skip: (!qemuImg && "qemu-img is not installed") || (!asUser && "as root, a folder's mode doesn't keep you out") }, async () => {
  const { old, config } = oldPool("dry-unreadable");
  const { virsh } = libvirt(old);
  chmodSync(old, 0o311);
  try {
    const result = await moveVmFiles(config, "scald", { virsh, dryRun: true, now: new Date(), accounts: AS_ROOT });
    assert.equal(result.ok, false);
    assert.match(result.plan?.stops.join("\n") ?? "", /can't be read as you .*run it through sudo/);
  } finally {
    chmodSync(old, 0o755);
  }
});

test("Review of LAY-S5b, C-S2: once moved, the key dropped and the old pool undefined (as the report advises), the same command plans nothing", { skip: !qemuImg && "qemu-img is not installed" }, async () => {
  const { old, vms, config } = oldPool("undefined");
  const { virsh, state } = libvirt(old, { nbsFolder: join(scratch, "undefined", "new", "vms") });
  const moved = await moveVmFiles(config, "scald", { virsh, dryRun: false, now: new Date(), accounts: AS_ROOT });
  assert.equal(moved.ok, true, moved.error);
  state.defined = false;
  const keyGone = { ...config, libvirtPool: "nbs" };
  const again = await moveVmFiles(keyGone, "scald", { virsh, dryRun: false, now: new Date(), accounts: AS_ROOT });
  assert.equal(again.ok, true, again.error);
  assert.deepEqual(again.plan?.actions, []);
  assert.match(again.plan?.notes.join("\n") ?? "", /the pool scald is gone/);
  const hosts = join(scratch, "undefined", "config", "hosts");
  mkdirSync(hosts, { recursive: true });
  writeFileSync(join(hosts, "box.json"), `{\n  "layout": "split",\n  "libvirt": {\n  }\n}\n`);
  assert.deepEqual((planDropPoolKey(keyGone, observeDropPoolKey(keyGone, "scald", join(hosts, "box.json"), { virsh })) as Plan).actions, []);
  void vms;
});

// ---- Re-review of LAY-S5b (risk) ----
test("Re-review of LAY-S5b, M2: a definition naming a moving disk through a link to the old folder: observed as the same file (device and inode), and the plan stops", { skip: !qemuImg && "qemu-img is not installed" }, () => {
  const { old, config } = oldPool("alias");
  const link = join(scratch, "alias", "pool-link");
  symlinkSync(old, link);
  const { virsh } = libvirt(old, { domainXml: xmlIn(old).replace(`${old}/nbs-shop.qcow2`, `${link}/nbs-shop.qcow2`) });
  const plan = planVmFilesMove(config, observeVmFilesMove(config, "scald", { virsh, accounts: AS_ROOT })) as Plan;
  assert.match(plan.stops.join("\n"), new RegExp(`domain nbs-shop names ${link.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/nbs-shop\\.qcow2, the same file as .*/old/nbs-shop\\.qcow2, which moves`));
  assert.deepEqual(plan.actions, []);
});

test("Re-review of LAY-S5b, M3: a temporary host file of a live process (another run, or a reused pid) stops the write and is named, to remove by hand", async () => {
  const hosts = join(scratch, "reused-pid", "config", "hosts");
  mkdirSync(hosts, { recursive: true });
  const path = join(hosts, "box.json");
  const before = `{\n  "layout": "split",\n  "libvirt": {\n    "pool": "scald"\n  }\n}\n`;
  writeFileSync(path, before);
  const temporary = join(hosts, `.box.json.nbs-write-${process.ppid}.tmp`);
  writeFileSync(temporary, "half\n");
  await assert.rejects(
    applyHostFileAction({ type: "replaceHostFile", path, text: "{}\n", mode: 0o644, backup: `${path}.before-lay-s5b`, before }),
    (error: Error) => error.message.includes(temporary) && /remove it by hand/.test(error.message),
  );
  assert.equal(readFileSync(path, "utf8"), before);
});
