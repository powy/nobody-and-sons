// Unit tests of the VM files' and base images' move into vms/, the instance pool's folder (spec
// docs/specs/LAY-layout.md, LAY-R8, LAY-Q6, LAY-S5b; from WS-R10, WS-S5c): the plan from observed facts, a domain's
// definition with its files' new paths, and libvirt.pool removed from the host file once every file has moved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { domainUsesFolder, dropPoolKey, parseRestoreconDryRun, parseVolList, planDropPoolKey, planVmFilesMove, relocateDomainXml, vmFilesToMove } from "./vm-files-move.ts";

// LAY-Q6 (by: user): the move drops libvirt.pool from the host file. Until it has (LAY-D12, by: agent, the director:
// the last step before install-host, once every file has moved), the host file still names the old pool.
const config = { hostName: "box", root: "/srv/nobody-and-sons", layout: "split", libvirtPool: "scald", projects: [{ name: "shop" }, { name: "blog" }] };
const keyGone = { ...config, libvirtPool: "nbs" };
const old = "/data/scald";
const vms = "/srv/nobody-and-sons/vms";
const base = "nbs-base-20261201T1000Z.qcow2";

/** A project VM's inactive definition (virsh dumpxml --inactive), its disk and seed ISO in a folder. */
const domainXml = (name: string, folder: string, extra = "") => `<domain type='kvm'>
  <name>${name}</name>
  <devices>
    <disk type='file' device='disk'>
      <driver name='qemu' type='qcow2'/>
      <source file='${folder}/${name}.qcow2'/>
      <target dev='vda' bus='virtio'/>
    </disk>
    <disk type='file' device='cdrom'>
      <driver name='qemu' type='raw'/>
      <source file="${folder}/${name}.seed.iso"/>
      <target dev='sda' bus='sata'/>
    </disk>${extra}
  </devices>
</domain>
`;
const domain = (name: string, folder: string, extra = "") => ({ xml: domainXml(name, folder, extra), managedSave: false, snapshots: 0 });

const SHOP_FILES = ["nbs-shop.qcow2", "nbs-shop.seed", "nbs-shop.seed.iso", "nbs-shop.push.pub", "nbs-shop.known_hosts"];
const BLOG_FILES = SHOP_FILES.map((name) => name.replace("shop", "blog"));
const BASE_FILES = [base, "nbs-base-20261201T1000Z.json"];
const NOT_OURS = ["nbs-pool.lock", "ubuntu-24.04-server-cloudimg-amd64-20261101.img", "user-disk.qcow2"];
const VMS_DIR = { kind: "dir", owner: "root", group: "libvirt", mode: 0o2775, dev: 7 };

type Facts = Record<string, unknown>;
/** The old pool scald with one VM (shop; blog has none), one base image, and files that aren't the factory's to move. */
const facts = (extra: Facts = {}): Facts => ({
  fromPool: "scald",
  oldPool: { folder: old },
  oldFolder: { kind: "dir", dev: 7 },
  vms: { kind: "missing" },
  rootDev: 7,
  nbsPool: { defined: false },
  selinux: { enforcing: false, vmsType: null },
  oldEntries: [...BASE_FILES, ...SHOP_FILES, ...NOT_OURS],
  newEntries: [],
  disks: {
    [`${old}/nbs-shop.qcow2`]: { backing: `${old}/${base}` },
    [`${old}/${base}`]: { backing: null },
    [`${old}/user-disk.qcow2`]: { backing: null },
  },
  domains: { "nbs-shop": domain("nbs-shop", old), "user-vm": domain("user-vm", "/var/lib/libvirt/images") },
  vmStates: { shop: "shut off", blog: null },
  poolLocks: { old: null, nbs: null },
  ...extra,
});
type Plan = { stops: string[]; actions: Array<Record<string, unknown>>; notes: string[] };
const kinds = (plan: Plan) => plan.actions.map((action) => action.type);
const moved = (plan: Plan) => plan.actions.filter((action) => action.type === "moveVmFile").map((action) => [action.from, action.to]);

test("LAY-R8, WS-R10: what moves: the base images' files and each declared project's VM files, by name; nothing else of the pool", () => {
  assert.deepEqual(vmFilesToMove(config, [...BASE_FILES, ...SHOP_FILES, ...NOT_OURS, "nbs-old.qcow2"]).sort(), [...BASE_FILES, ...SHOP_FILES].sort());
  // An undeclared project's VM files (nbs-old) are not this config's: they stay; so do the upstream image and the pool's lock.
});

test("VM-R17 (#208's follow-up): the seeds a re-seed kept aside (.bak-<stamp>) move with their VM's files; another project's, or another .bak name, stay", () => {
  const kept = ["nbs-shop.seed.bak-20261210T0100Z", "nbs-shop.seed.iso.bak-20261210T0100Z"];
  const others = ["nbs-old.seed.bak-20261210T0100Z", "nbs-shop.qcow2.bak-20261210T0100Z", "nbs-shop.seed.bak-old"];
  assert.deepEqual(vmFilesToMove(config, [...SHOP_FILES, ...kept, ...others]).sort(), [...SHOP_FILES, ...kept].sort());
  const plan = planVmFilesMove(config, facts({ oldEntries: [...BASE_FILES, ...SHOP_FILES, ...kept, ...others, ...NOT_OURS] })) as Plan;
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(moved(plan), [...BASE_FILES, ...SHOP_FILES, ...kept].sort().map((name) => [`${old}/${name}`, `${vms}/${name}`]));
  // What stays is listed for the user, as any file that isn't the factory's.
  for (const name of others) assert.ok(plan.notes.some((note) => note.includes(name)), name);
  // On both sides, as any file that moves: the user keeps the right one.
  const both = planVmFilesMove(config, facts({ oldEntries: [...BASE_FILES, ...SHOP_FILES, kept[0]], newEntries: [kept[0]] })) as Plan;
  assert.ok(both.stops.some((stop) => /both .*nbs-shop\.seed\.bak-20261210T0100Z/.test(stop)), both.stops.join("\n"));
});

test("LAY-R8, LAY-Q6, WS-S5c: the plan: vms/ made as install-host makes it (root:libvirt 2775), each file renamed into it, each VM disk's backing path rewritten (qemu-img rebase -u, metadata only), each VM's definition pointed at its files' new paths; the old pool and what isn't the factory's left", () => {
  const plan = planVmFilesMove(config, facts()) as Plan;
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(kinds(plan), ["createDir", ...Array(7).fill("moveVmFile"), "rebaseDisk", "defineDomain"]);
  assert.deepEqual(plan.actions[0], { type: "createDir", path: vms, kind: "dir", owner: "root", group: "libvirt", mode: 0o2775, walkFrom: config.root });
  assert.deepEqual(moved(plan), [...BASE_FILES, ...SHOP_FILES].sort().map((name) => [`${old}/${name}`, `${vms}/${name}`]));
  // LAY-R3: each rename's two sides walked, never following a link: the target from the new root, the source from /.
  assert.ok(plan.actions.filter((action) => action.type === "moveVmFile").every((action) => action.walkFrom === config.root && action.sourceWalkFrom === "/"));
  assert.deepEqual(plan.actions.find((action) => action.type === "rebaseDisk"), { type: "rebaseDisk", disk: `${vms}/nbs-shop.qcow2`, backing: `${vms}/${base}`, format: "qcow2", walkFrom: config.root });
  // Review of the LAY-S5b tests, m7: the files the new definition names, checked (never a link) before libvirt gets it.
  assert.deepEqual(plan.actions.find((action) => action.type === "defineDomain"), { type: "defineDomain", name: "nbs-shop", xml: domainXml("nbs-shop", vms), files: [`${vms}/nbs-shop.qcow2`, `${vms}/nbs-shop.seed.iso`] });
  const notes = plan.notes.join("\n");
  assert.match(notes, /the pool scald is left defined, its folder \/data\/scald with what isn't the factory's \(ubuntu-24\.04-server-cloudimg-amd64-20261101\.img, user-disk\.qcow2\): remove them yourself once nothing uses them \(virsh pool-undefine scald\)/);
  // Nothing is deleted: no action removes anything.
  assert.equal(plan.actions.some((action) => /remove|delete|undefine/i.test(String(action.type))), false);
  // The same plan once the host file no longer names the pool (a rerun after the key's removal): --from-pool names it.
  assert.deepEqual(kinds(planVmFilesMove(keyGone, facts()) as Plan), kinds(plan));
});

test("LAY-R8: resumable: after the renames, only the rebase and the definition; after all of it, nothing; a second run plans nothing", () => {
  const renamed = facts({
    vms: VMS_DIR,
    oldEntries: NOT_OURS,
    newEntries: [...BASE_FILES, ...SHOP_FILES],
    disks: { [`${vms}/nbs-shop.qcow2`]: { backing: `${old}/${base}` }, [`${vms}/${base}`]: { backing: null }, [`${old}/user-disk.qcow2`]: { backing: null } },
  });
  assert.deepEqual(kinds(planVmFilesMove(config, renamed) as Plan), ["rebaseDisk", "defineDomain"]);
  const rebased = { ...renamed, disks: { ...(renamed.disks as object), [`${vms}/nbs-shop.qcow2`]: { backing: `${vms}/${base}` } } };
  assert.deepEqual(kinds(planVmFilesMove(config, rebased) as Plan), ["defineDomain"]);
  const done = { ...rebased, domains: { "nbs-shop": domain("nbs-shop", vms), "user-vm": domain("user-vm", "/var/lib/libvirt/images") } };
  const plan = planVmFilesMove(config, done) as Plan;
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, []);
  // Interrupted midway through the renames: the rest moves.
  const half = facts({ vms: VMS_DIR, oldEntries: [...SHOP_FILES, ...NOT_OURS], newEntries: BASE_FILES, disks: { [`${old}/nbs-shop.qcow2`]: { backing: `${old}/${base}` }, [`${vms}/${base}`]: { backing: null } } });
  const rest = planVmFilesMove(config, half) as Plan;
  assert.deepEqual(rest.stops, []);
  assert.deepEqual(moved(rest), SHOP_FILES.slice().sort().map((name) => [`${old}/${name}`, `${vms}/${name}`]));
  assert.deepEqual(rest.actions.find((action) => action.type === "rebaseDisk"), { type: "rebaseDisk", disk: `${vms}/nbs-shop.qcow2`, backing: `${vms}/${base}`, format: "qcow2", walkFrom: config.root });
  // m3: done, with SELinux enforcing and vms/ labelled: still nothing (a relabel only after renames of this run).
  assert.deepEqual((planVmFilesMove(config, { ...done, selinux: { enforcing: true, vmsType: "virt_image_t" } }) as Plan).actions, []);
});

test("LAY-R8 (review of the LAY-S5b tests, m4): two VMs, one moved and defined already, the other halfway: only the other's rest", () => {
  const twoVms = facts({
    vms: VMS_DIR,
    oldEntries: [...BLOG_FILES.slice(1), ...NOT_OURS],
    newEntries: [...BASE_FILES, ...SHOP_FILES, BLOG_FILES[0]],
    disks: { [`${vms}/nbs-shop.qcow2`]: { backing: `${vms}/${base}` }, [`${vms}/nbs-blog.qcow2`]: { backing: `${old}/${base}` }, [`${vms}/${base}`]: { backing: null } },
    domains: { "nbs-shop": domain("nbs-shop", vms), "nbs-blog": domain("nbs-blog", old) },
    vmStates: { shop: "shut off", blog: "shut off" },
  });
  const plan = planVmFilesMove(config, twoVms) as Plan;
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(moved(plan), BLOG_FILES.slice(1).sort().map((name) => [`${old}/${name}`, `${vms}/${name}`]));
  assert.deepEqual(plan.actions.filter((action) => action.type !== "moveVmFile"), [
    { type: "rebaseDisk", disk: `${vms}/nbs-blog.qcow2`, backing: `${vms}/${base}`, format: "qcow2", walkFrom: config.root },
    { type: "defineDomain", name: "nbs-blog", xml: domainXml("nbs-blog", vms), files: [`${vms}/nbs-blog.qcow2`, `${vms}/nbs-blog.seed.iso`] },
  ]);
});

test("LAY-R8 (review of the LAY-S5b tests, m6): a relative backing path is read from the disk's folder; a file that stays and can't be read doesn't stop the move", () => {
  const relative = facts({ disks: { [`${old}/nbs-shop.qcow2`]: { backing: base }, [`${old}/${base}`]: { backing: null }, [`${old}/user-disk.qcow2`]: { error: "Permission denied" } } });
  const plan = planVmFilesMove(config, relative) as Plan;
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.find((action) => action.type === "rebaseDisk"), { type: "rebaseDisk", disk: `${vms}/nbs-shop.qcow2`, backing: `${vms}/${base}`, format: "qcow2", walkFrom: config.root });
  assert.match(plan.notes.join("\n"), /\/data\/scald\/user-disk\.qcow2 can't be read \(Permission denied\): it stays; whether it uses a file that moves isn't known/);
});

test("LAY-R8, WS-R10: stops before any change", () => {
  const xmlWith = (extra: string) => ({ "nbs-shop": domain("nbs-shop", old, extra) });
  const cases: Array<[object, Facts, RegExp]> = [
    [{ ...config, layout: undefined }, facts(), /layout is not split in the host file/],
    // LAY-D12 (the director's): the host file names the old pool until the move drops it; any other pool stops.
    [{ ...config, libvirtPool: "tank" }, facts(), /the host file names the pool tank \(libvirt\.pool\), not --from-pool scald: check --from-pool/],
    [keyGone, facts({ fromPool: undefined }), /--from-pool <pool> is needed: the pool your VMs are in \(the host file's libvirt\.pool before the move removed it\)/],
    [config, facts({ fromPool: undefined }), /--from-pool <pool> is needed/],
    [keyGone, facts({ fromPool: "nbs" }), /--from-pool nbs is the instance pool itself/],
    [config, facts({ fromPool: "../x" }), /--from-pool \.\.\/x: not a pool name \(letters, digits, _ \. -, as the host file's libvirt\.pool\)/],
    [config, facts({ oldPool: { missing: true } }), /the pool scald doesn't exist \(virsh pool-info scald\)/],
    [config, facts({ oldPool: { error: "access denied" } }), /the pool scald can't be read: access denied/],
    [config, facts({ oldFolder: { kind: "link" } }), /\/data\/scald \(the pool scald's folder\) is a link or not a folder: never followed/],
    [config, facts({ oldPool: { folder: vms } }), /the pool scald's folder is vms\/ already/],
    [config, facts({ vms: { kind: "link" } }), /\/srv\/nobody-and-sons\/vms is a link or not a folder: never followed/],
    [config, facts({ vms: { ...VMS_DIR, group: "root", mode: 0o755 } }), /\/srv\/nobody-and-sons\/vms exists as root:root 755, not root:libvirt 2775/],
    // The pool nbs defined at another folder than vms/: the files would land where nbs doesn't look.
    [config, facts({ nbsPool: { defined: true, folder: "/var/lib/libvirt/images/nbs" } }), /the pool nbs exists at \/var\/lib\/libvirt\/images\/nbs, not \/srv\/nobody-and-sons\/vms/],
    // LAY-D11 (by: agent): a rename only (LAY-Q6: the root on the pool's disk); another filesystem stops (m5: vms/ there already too).
    [config, facts({ rootDev: 8 }), /\/data\/scald and \/srv\/nobody-and-sons\/vms are on different filesystems: the VM files move only by a rename \(LAY-D11\)/],
    [config, facts({ vms: { ...VMS_DIR, dev: 9 } }), /\/data\/scald and \/srv\/nobody-and-sons\/vms are on different filesystems/],
    [config, facts({ newEntries: ["nbs-shop.qcow2"] }), /both \/data\/scald\/nbs-shop\.qcow2 and \/srv\/nobody-and-sons\/vms\/nbs-shop\.qcow2 exist/],
    [config, facts({ disks: { [`${old}/nbs-shop.qcow2`]: { error: "Could not open" }, [`${old}/${base}`]: { backing: null } } }), /\/data\/scald\/nbs-shop\.qcow2 can't be read \(qemu-img info\): Could not open/],
    // A disk that stays (not the factory's) backed by a file that moves would break.
    [config, facts({ disks: { [`${old}/nbs-shop.qcow2`]: { backing: `${old}/${base}` }, [`${old}/${base}`]: { backing: null }, [`${old}/user-disk.qcow2`]: { backing: `${old}/${base}` } } }), /\/data\/scald\/user-disk\.qcow2 stays and is backed by \/data\/scald\/nbs-base-20261201T1000Z\.qcow2, which moves: it would break/],
    // m8: a removed project's VM (not in the config) on a base image that moves: named, with how to remove it.
    [config, facts({ oldEntries: [...BASE_FILES, ...SHOP_FILES, "nbs-old.qcow2"], disks: { [`${old}/nbs-shop.qcow2`]: { backing: `${old}/${base}` }, [`${old}/${base}`]: { backing: null }, [`${old}/nbs-old.qcow2`]: { backing: `${old}/${base}` } } }), /\/data\/scald\/nbs-old\.qcow2 is the VM of old, a project no longer in the config.*node ops\/prune\.mjs lists it.*virsh undefine nbs-old/],
    // A disk that moves backed by a file of the old pool that stays: its backing path would be wrong.
    [config, facts({ disks: { [`${old}/nbs-shop.qcow2`]: { backing: `${old}/ubuntu-24.04-server-cloudimg-amd64-20261101.img` }, [`${old}/${base}`]: { backing: null } } }), /\/data\/scald\/nbs-shop\.qcow2 is backed by \/data\/scald\/ubuntu-24\.04-server-cloudimg-amd64-20261101\.img, which doesn't move/],
    // m1: a failed build's overlay: named, with the prune that removes it.
    [config, facts({ oldEntries: [...BASE_FILES, ...SHOP_FILES, "nbs-base-20261120T0900Z.build.qcow2"] }), /\/data\/scald\/nbs-base-20261120T0900Z\.build\.qcow2 is a failed build's overlay: remove it first \(node ops\/prune\.mjs --only base-images\)/],
    // WS-R10, m2: a declared VM's definition using anything else of the old pool stops the run.
    [config, facts({ domains: xmlWith(`\n    <disk type='file' device='disk'><source file='${old}/extra.img'/></disk>`) }), /domain nbs-shop uses \/data\/scald\/extra\.img, which doesn't move/],
    [config, facts({ domains: xmlWith(`\n    <disk type='volume' device='disk'><source pool='scald' volume='extra.img'/></disk>`) }), /domain nbs-shop uses a volume of the pool scald/],
    [config, facts({ domains: xmlWith(`\n    <disk type='block' device='disk'><source dev='${old}/dev0'/></disk>`) }), /domain nbs-shop uses \/data\/scald\/dev0, which doesn't move/],
    [config, facts({ domains: xmlWith(`\n    <filesystem type='mount'><source dir='${old}/share'/><target dir='share'/></filesystem>`) }), /domain nbs-shop uses \/data\/scald\/share, which doesn't move/],
    [config, facts({ domains: { "nbs-shop": { xml: domainXml("nbs-shop", old).replace("<devices>", `<os><kernel>${old}/vmlinuz</kernel><initrd>${old}/initrd</initrd><loader>${old}/OVMF.fd</loader><nvram>${old}/nvram.fd</nvram></os>\n  <devices>`), managedSave: false, snapshots: 0 } } }), /domain nbs-shop uses \/data\/scald\/vmlinuz, \/data\/scald\/initrd, \/data\/scald\/OVMF\.fd, \/data\/scald\/nvram\.fd, which don't move/],
    [config, facts({ domains: { "nbs-shop": { ...domain("nbs-shop", old), managedSave: true } } }), /domain nbs-shop has a managed save image: start it once and shut it down \(or virsh managedsave-remove nbs-shop\)/],
    [config, facts({ domains: { "nbs-shop": { ...domain("nbs-shop", old), snapshots: 2 } } }), /domain nbs-shop has 2 snapshots: their definitions name the old paths; remove them first/],
    [config, facts({ domains: { "nbs-shop": domain("nbs-shop", old), "user-vm": domain("user-vm", "/x", `\n    <disk type='file' device='disk'><source file='${old}/${base}'/></disk>`) } }), /domain user-vm uses \/data\/scald\/nbs-base-20261201T1000Z\.qcow2, which moves: it isn't a declared project's VM/],
    [config, facts({ domains: { "nbs-shop": { error: "failed to get domain" } } }), /domain nbs-shop's definition can't be read: failed to get domain/],
    // Review of the LAY-S5b tests, B1: a command that works in each state: the key still there, or already gone.
    // Round 3 (B1'): the files may have moved already (nbs stop then fails): sudo virsh shutdown, the key present or not.
    [config, facts({ vmStates: { shop: "running", blog: null } }), /VM nbs-shop is running: shut it down with sudo virsh shutdown nbs-shop \(nbs stop shop works only while its files are still in the pool scald\), then run again/],
    [config, facts({ vms: VMS_DIR, oldEntries: NOT_OURS, newEntries: [...BASE_FILES, ...SHOP_FILES], disks: { [`${vms}/nbs-shop.qcow2`]: { backing: `${vms}/${base}` }, [`${vms}/${base}`]: { backing: null } }, domains: { "nbs-shop": domain("nbs-shop", vms) }, vmStates: { shop: "running", blog: null } }), /VM nbs-shop is running: shut it down with sudo virsh shutdown nbs-shop/],
    [keyGone, facts({ vmStates: { shop: "running", blog: null } }), /VM nbs-shop is running: shut it down with sudo virsh shutdown nbs-shop \(nbs stop needs the pool, gone from the host file until the migration has run install-host\), then run again$/],
    [config, facts({ vmStates: { shop: "unknown", blog: null } }), /VM nbs-shop's state can't be read/],
    // B3: the locks (the old pool's, nbs's when defined), read before the plan; a real run holds them to its end.
    [config, facts({ poolLocks: { old: { what: "prune", pid: 4242, started: "2026-12-08T08:00:00Z" }, nbs: null } }), /the pool scald is locked by prune \(pid 4242/],
    [config, facts({ poolLocks: { old: "unknown", nbs: null } }), /the pool scald's lock can't be read/],
    [config, facts({ nbsPool: { defined: true, folder: vms }, vms: VMS_DIR, poolLocks: { old: null, nbs: { what: "build-base-image", pid: 77, started: "2026-12-08T08:00:00Z" } } }), /the pool nbs is locked by build-base-image \(pid 77/],
  ];
  for (const [conf, observed, reason] of cases) {
    const plan = planVmFilesMove(conf, observed) as Plan;
    assert.match(plan.stops.join("\n"), reason, String(reason));
    assert.deepEqual(plan.actions, [], String(reason));
  }
});

test("LAY-R8, WS-S5c: SELinux: a rename keeps the old label: vms/ relabelled after the renames when its rule is in place (vms/ labelled already); a vms/ made now is labelled by install-host's step", () => {
  const labelled = facts({ selinux: { enforcing: true, vmsType: "virt_image_t" }, vms: VMS_DIR });
  const plan = planVmFilesMove(config, labelled) as Plan;
  assert.deepEqual(plan.actions.at(-1), { type: "labelTree", path: vms, walkFrom: config.root });
  const fresh = planVmFilesMove(config, facts({ selinux: { enforcing: true, vmsType: null } })) as Plan;
  assert.equal(fresh.actions.some((action) => action.type === "labelTree"), false);
  assert.match(fresh.notes.join("\n"), /install-host labels \/srv\/nobody-and-sons\/vms \(SELinux\)/);
  assert.equal((planVmFilesMove(config, facts()) as Plan).actions.some((action) => action.type === "labelTree"), false, "not enforcing: no label");
});

test("WS-R10: a domain's definition with its files' new paths: only the files that move, quoted either way, never a longer folder's name; anything else of the old pool named", () => {
  const extra = `\n    <disk type='file' device='disk'><source file='${old}/extra.img'/></disk>\n    <disk type='file' device='disk'><source file='${old}2/other.qcow2'/></disk>\n    <disk type='volume' device='disk'><source pool='scald' volume='v.img'/></disk>`;
  const result = relocateDomainXml(domainXml("nbs-shop", old, extra), old, vms, new Set(["nbs-shop.qcow2", "nbs-shop.seed.iso"]), "scald");
  assert.equal(result.xml, domainXml("nbs-shop", vms, extra));
  assert.deepEqual(result.foreign, [`${old}/extra.img`, "a volume of the pool scald"]);
  assert.equal(result.changed, true);
  const untouched = relocateDomainXml(domainXml("user-vm", "/var/lib/libvirt/images"), old, vms, new Set(["nbs-shop.qcow2"]), "scald");
  assert.deepEqual(untouched, { xml: domainXml("user-vm", "/var/lib/libvirt/images"), foreign: [], changed: false });
});

// ---- LAY-Q6 (by: user), LAY-D12 (by: agent, the director): libvirt.pool removed from the host file by the move ----
const HOST_FILE = "/home/me/nbs/config/hosts/box.json";
const hostText = `{
  "layout": "split",
  "libvirt": {
    "pool": "scald"
  },
  "projects": {
    "shop": { "github": "me/shop" }
  }
}
`;
const withoutPool = (text: string) => {
  const parsed = JSON.parse(text);
  delete parsed.libvirt.pool;
  return parsed;
};

test("LAY-Q6, LAY-D12: the key removed as text: only its line (and the comma it leaves), every other byte kept", () => {
  const last = dropPoolKey(hostText, "scald");
  assert.deepEqual(JSON.parse(last.text), withoutPool(hostText));
  assert.equal(last.text, hostText.replace(`\n    "pool": "scald"\n`, "\n"));
  // The edit is generic: a key beside it (none in a host file today) keeps its line, the comma fixed either way.
  const lastOfTwo = `{\n  "libvirt": {\n    "other": "x",\n    "pool": "scald"\n  }\n}\n`;
  assert.equal(dropPoolKey(lastOfTwo, "scald").text, `{\n  "libvirt": {\n    "other": "x"\n  }\n}\n`);
  const first = `{\n  "libvirt": {\n    "pool": "scald",\n    "other": "x"\n  }\n}\n`;
  assert.equal(dropPoolKey(first, "scald").text, `{\n  "libvirt": {\n    "other": "x"\n  }\n}\n`);
  const alone = `{\n  "libvirt": {\n    "pool": "scald"\n  },\n  "layout": "split"\n}\n`;
  assert.equal(dropPoolKey(alone, "scald").text, `{\n  "libvirt": {\n  },\n  "layout": "split"\n}\n`);
  assert.deepEqual(JSON.parse(dropPoolKey(alone, "scald").text), { libvirt: {}, layout: "split" });
  // Not the key itself: a "pool" elsewhere (another object) is never touched.
  const elsewhere = `{\n  "prune": { "pool": "scald" },\n  "libvirt": {\n    "pool": "scald"\n  }\n}\n`;
  assert.equal(dropPoolKey(elsewhere, "scald").text, `{\n  "prune": { "pool": "scald" },\n  "libvirt": {\n  }\n}\n`);
  assert.deepEqual(dropPoolKey(`{\n  "libvirt": {\n  }\n}\n`, "scald"), { absent: true });
  assert.deepEqual(dropPoolKey(hostText.replace('"scald"', '"tank"'), "scald"), { other: "tank" });
  // A key the line edit can't isolate: edit it by hand.
  assert.match(dropPoolKey(`{ "libvirt": { "pool": "scald" } }\n`, "scald").error, /libvirt\.pool isn't on a line of its own: remove it by hand/);
  assert.match(dropPoolKey("not json", "scald").error, /isn't valid JSON/);
});

const dropFacts = (extra: Facts = {}): Facts => ({
  fromPool: "scald",
  hostFile: { path: HOST_FILE, text: hostText, mode: 0o644 },
  backup: { exists: false },
  remaining: { files: [], domains: [] },
  ...extra,
});

test("LAY-D12: the host file's edit: only once every VM file has moved; the old file kept beside it; resumable: the key gone, nothing", () => {
  const plan = planDropPoolKey(config, dropFacts()) as Plan;
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, [{ type: "replaceHostFile", path: HOST_FILE, text: dropPoolKey(hostText, "scald").text, mode: 0o644, backup: `${HOST_FILE}.before-lay-s5b`, before: hostText }]);
  // The key gone already (a resume, or the host file edited by hand): nothing.
  const gone = planDropPoolKey(keyGone, dropFacts({ hostFile: { path: HOST_FILE, text: dropPoolKey(hostText, "scald").text, mode: 0o644 }, backup: { exists: true, same: false } })) as Plan;
  assert.deepEqual(gone.stops, []);
  assert.deepEqual(gone.actions, []);
  // A backup of these same bytes (an earlier run stopped between the backup and the rename): kept, the edit goes on.
  assert.deepEqual((planDropPoolKey(config, dropFacts({ backup: { exists: true, same: true } })) as Plan).stops, []);
  const cases: Array<[object, Facts, RegExp]> = [
    [{ ...config, layout: undefined }, dropFacts(), /layout is not split in the host file/],
    [config, dropFacts({ remaining: { files: [`${old}/nbs-shop.qcow2`], domains: [] } }), /the VM files haven't all moved \(\/data\/scald\/nbs-shop\.qcow2\): run move-vm-files first; libvirt\.pool stays until they have/],
    [config, dropFacts({ remaining: { files: [], domains: ["nbs-shop"] } }), /domain nbs-shop still uses the pool scald's folder: run move-vm-files first/],
    [config, dropFacts({ remaining: { error: "Permission denied" } }), /whether the VM files have all moved can't be read: Permission denied/],
    [config, dropFacts({ hostFile: { path: HOST_FILE, error: "EACCES" } }), /config\/hosts\/box\.json can't be read: EACCES/],
    [config, dropFacts({ backup: { exists: true, same: false } }), /config\/hosts\/box\.json\.before-lay-s5b exists with other content: move it aside, then run again/],
    [{ ...config, libvirtPool: "tank" }, dropFacts({ hostFile: { path: HOST_FILE, text: hostText.replace('"scald"', '"tank"'), mode: 0o644 } }), /the host file names the pool tank, not --from-pool scald/],
  ];
  for (const [conf, observed, reason] of cases) {
    const result = planDropPoolKey(conf, observed) as Plan;
    assert.match(result.stops.join("\n"), reason, String(reason));
    assert.deepEqual(result.actions, [], String(reason));
  }
});

// ---- Review of LAY-S5b (correctness, risk) ----
const SHOP_DISKS = (folder: string) => ({ [`${folder}/nbs-shop.qcow2`]: { backing: `${folder}/${base}` }, [`${folder}/${base}`]: { backing: null } });
/** Every file moved, rebased and defined: nothing left to do. */
const doneFacts = (extra: Facts = {}): Facts =>
  facts({ vms: VMS_DIR, oldEntries: NOT_OURS, newEntries: [...BASE_FILES, ...SHOP_FILES], disks: SHOP_DISKS(vms), domains: { "nbs-shop": domain("nbs-shop", vms) }, ...extra });

test("LAY-D16 (review of LAY-S5b, C-B1): the root inside the old pool's folder: vms/ paths are never the old folder's; the root's own folder never named as the user's; the old folder inside vms/ stops", () => {
  const outer = "/mnt/scald";
  const inner = { ...config, root: "/mnt/scald/nobody-and-sons" };
  const innerVms = "/mnt/scald/nobody-and-sons/vms";
  const start = facts({ oldPool: { folder: outer }, oldEntries: [...BASE_FILES, ...SHOP_FILES, ...NOT_OURS, "nobody-and-sons"], disks: { ...SHOP_DISKS(outer), [`${outer}/user-disk.qcow2`]: { backing: null } }, domains: { "nbs-shop": domain("nbs-shop", outer) } });
  const plan = planVmFilesMove(inner, start) as Plan;
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(moved(plan), [...BASE_FILES, ...SHOP_FILES].sort().map((name) => [`${outer}/${name}`, `${innerVms}/${name}`]));
  assert.deepEqual(plan.actions.find((action) => action.type === "defineDomain"), { type: "defineDomain", name: "nbs-shop", xml: domainXml("nbs-shop", innerVms), files: [`${innerVms}/nbs-shop.qcow2`, `${innerVms}/nbs-shop.seed.iso`] });
  assert.match(plan.notes.join("\n"), /its folder \/mnt\/scald with what isn't the factory's \(ubuntu-24\.04-server-cloudimg-amd64-20261101\.img, user-disk\.qcow2\)/);
  assert.doesNotMatch(plan.notes.join("\n"), /nobody-and-sons\b[^/]/);
  // After the move: the definition names /mnt/scald/nobody-and-sons/vms/…, under /mnt/scald/: not the old folder's.
  const done = facts({ oldPool: { folder: outer }, vms: VMS_DIR, oldEntries: [...NOT_OURS, "nobody-and-sons"], newEntries: [...BASE_FILES, ...SHOP_FILES], disks: SHOP_DISKS(innerVms), domains: { "nbs-shop": domain("nbs-shop", innerVms) } });
  const again = planVmFilesMove(inner, done) as Plan;
  assert.deepEqual(again.stops, []);
  assert.deepEqual(again.actions, []);
  assert.deepEqual(relocateDomainXml(domainXml("nbs-shop", innerVms), outer, innerVms, new Set(["nbs-shop.qcow2", "nbs-shop.seed.iso"]), "scald"), { xml: domainXml("nbs-shop", innerVms), foreign: [], changed: false });
  // The drop step's check reads the definitions the same way.
  assert.equal(domainUsesFolder(domainXml("nbs-shop", innerVms), outer, innerVms), false);
  assert.equal(domainUsesFolder(domainXml("nbs-shop", outer), outer, innerVms), true);
  // The reverse: the old pool's folder inside vms/ (or vms/ itself) stops.
  const insideVms = planVmFilesMove(config, facts({ oldPool: { folder: `${vms}/old` } })) as Plan;
  assert.match(insideVms.stops.join("\n"), /the pool scald's folder \/srv\/nobody-and-sons\/vms\/old is inside \/srv\/nobody-and-sons\/vms/);
  assert.deepEqual(insideVms.actions, []);
});

test("Review of LAY-S5b, C-B2: --from-pool takes every name the host file's libvirt.pool takes", () => {
  const named = { ...config, libvirtPool: "my_pool.2" };
  assert.deepEqual((planVmFilesMove(named, facts({ fromPool: "my_pool.2" })) as Plan).stops, []);
  assert.match((planVmFilesMove(config, facts({ fromPool: "-x" })) as Plan).stops.join("\n"), /--from-pool -x: not a pool name/);
});

test("LAY-D15 (review of LAY-S5b, R-S1; re-review, S1): vms/ relabelled whenever SELinux enforces, vms/ is labelled, and something is planned or restorecon -R -n -v would change a label in vms/ (a run stopped before its relabel); libvirt's own types, which restorecon leaves, never count", () => {
  // relabel: what restorecon -R -n -v vms/ would change (libvirt's virt_content_t, svirt_image_t are customizable: never listed).
  const selinux = (relabel: string[]) => ({ selinux: { enforcing: true, vmsType: "virt_image_t", relabel } });
  const label = { type: "labelTree", path: vms, walkFrom: config.root };
  assert.deepEqual((planVmFilesMove(config, doneFacts(selinux(["nbs-shop.qcow2"]))) as Plan).actions, [label]);
  assert.deepEqual((planVmFilesMove(config, doneFacts(selinux([]))) as Plan).actions, []);
  // Resumed with only the definition left: relabelled too.
  const defineLeft = doneFacts({ ...selinux([]), domains: { "nbs-shop": domain("nbs-shop", old) } });
  assert.deepEqual(kinds(planVmFilesMove(config, defineLeft) as Plan), ["defineDomain", "labelTree"]);
});

test("WS-R10 (review of LAY-S5b, R-S3, C-S1): a declared VM's definition naming the old folder another way (XML-escaped, a qemu:arg, an alias) stops: once relocated it must name its disk in vms/, and every old-folder path in it is accounted for", () => {
  const amp = "/data/a&b";
  const escaped = facts({ oldPool: { folder: amp }, disks: SHOP_DISKS(amp), domains: { "nbs-shop": domain("nbs-shop", "/data/a&amp;b") } });
  const escapedPlan = planVmFilesMove(config, escaped) as Plan;
  assert.match(escapedPlan.stops.join("\n"), /domain nbs-shop doesn't name \/srv\/nobody-and-sons\/vms\/nbs-shop\.qcow2 once moved/);
  assert.deepEqual(escapedPlan.actions, []);
  const arg = facts({ domains: { "nbs-shop": domain("nbs-shop", old, `\n    <qemu:commandline><qemu:arg value='-drive file=${old}/nbs-shop.qcow2,if=none'/></qemu:commandline>`) } });
  const argPlan = planVmFilesMove(config, arg) as Plan;
  assert.match(argPlan.stops.join("\n"), /domain nbs-shop names \/data\/scald\/nbs-shop\.qcow2 where the move can't rewrite it \(not a <source file=>\): change its definition by hand, then run again/);
  assert.deepEqual(argPlan.actions, []);
  const alias = facts({ domains: { "nbs-shop": domain("nbs-shop", "/var/lib/libvirt/images/scald-link") } });
  const aliasPlan = planVmFilesMove(config, alias) as Plan;
  assert.match(aliasPlan.stops.join("\n"), /domain nbs-shop doesn't name \/srv\/nobody-and-sons\/vms\/nbs-shop\.qcow2 once moved/);
  assert.deepEqual(aliasPlan.actions, []);
  // A longer folder's name that ends with the old one's is another folder: never matched.
  assert.deepEqual(relocateDomainXml(domainXml("user-vm", "/mnt/data/scald"), old, vms, new Set(["user-vm.qcow2"]), "scald").foreign, []);
});

test("Review of LAY-S5b, m3: another domain using a moving image as a volume of the old pool stops", () => {
  const user = domain("user-vm", "/x", `\n    <disk type='volume' device='disk'><source pool='scald' volume='${base}'/></disk>`);
  const plan = planVmFilesMove(config, facts({ domains: { "nbs-shop": domain("nbs-shop", old), "user-vm": user } })) as Plan;
  assert.match(plan.stops.join("\n"), /domain user-vm uses the volume nbs-base-20261201T1000Z\.qcow2 of the pool scald, which moves: it isn't a declared project's VM/);
  assert.deepEqual(plan.actions, []);
});

test("Review of LAY-S5b, R-S4: the old pool refreshed after the renames (the drop step lists its volumes as you, through libvirt); a stale list refreshed on a rerun; none when the pool isn't active", () => {
  const listed = planVmFilesMove(config, facts({ oldVolumes: { names: [...BASE_FILES, ...SHOP_FILES, ...NOT_OURS] } })) as Plan;
  assert.deepEqual(kinds(listed), ["createDir", ...Array(7).fill("moveVmFile"), "rebaseDisk", "defineDomain", "refreshPool"]);
  assert.deepEqual(listed.actions.at(-1), { type: "refreshPool", pool: "scald" });
  assert.deepEqual((planVmFilesMove(config, doneFacts({ oldVolumes: { names: [...SHOP_FILES, ...NOT_OURS] } })) as Plan).actions, [{ type: "refreshPool", pool: "scald" }]);
  assert.deepEqual((planVmFilesMove(config, doneFacts({ oldVolumes: { names: NOT_OURS } })) as Plan).actions, []);
  assert.equal((planVmFilesMove(config, facts({ oldVolumes: { inactive: true } })) as Plan).actions.some((action) => action.type === "refreshPool"), false);
  // virsh vol-list's table: each name read against its path (a name may hold spaces).
  const table = " Name                 Path\n------------------------------------------------\n nbs-shop.qcow2       /data/scald/nbs-shop.qcow2\n my disk.img          /data/scald/my disk.img\n\n";
  assert.deepEqual(parseVolList(table, old), ["nbs-shop.qcow2", "my disk.img"]);
});

test("Review of LAY-S5b, C-S2: after the advised virsh pool-undefine, the same command plans nothing", () => {
  const gone = { fromPool: "scald", oldPool: { missing: true } };
  const plan = planVmFilesMove(keyGone, gone) as Plan;
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes.join("\n"), /the pool scald is gone \(undefined\): nothing of it left to move/);
  // The key still names it: a missing pool is a wrong --from-pool.
  assert.match((planVmFilesMove(config, gone) as Plan).stops.join("\n"), /the pool scald doesn't exist/);
});

test("Review of LAY-S5b (C): the drop step's dry run, before the files have moved (migrate-layout's dry run): no stop, a note", () => {
  const plan = planDropPoolKey(config, dropFacts({ remaining: { files: [`${old}/nbs-shop.qcow2`], domains: ["nbs-shop"] } }), { dryRun: true }) as Plan;
  assert.deepEqual(plan.stops, []);
  assert.equal(plan.actions.length, 1);
  assert.match(plan.notes.join("\n"), /dry run: \/data\/scald\/nbs-shop\.qcow2 and domain nbs-shop still use the pool scald: libvirt\.pool is removed once move-vm-files, the step before this one, has moved them/);
  // A real run still stops.
  assert.match((planDropPoolKey(config, dropFacts({ remaining: { files: [`${old}/nbs-shop.qcow2`], domains: [] } })) as Plan).stops.join("\n"), /haven't all moved/);
});

// ---- Re-review of LAY-S5b (risk) ----
test("Re-review of LAY-S5b, S1: restorecon -n -v's lines read as the paths it would relabel (either wording); none, nothing", () => {
  const out = "Would relabel /srv/nobody-and-sons/vms/nbs-shop.qcow2 from unconfined_u:object_r:user_tmp_t:s0 to unconfined_u:object_r:virt_image_t:s0\nRelabeled /srv/nobody-and-sons/vms/nbs-base-20261201T1000Z.qcow2 from system_u:object_r:default_t:s0 to system_u:object_r:virt_image_t:s0\n";
  assert.deepEqual(parseRestoreconDryRun(out), ["/srv/nobody-and-sons/vms/nbs-shop.qcow2", "/srv/nobody-and-sons/vms/nbs-base-20261201T1000Z.qcow2"]);
  assert.deepEqual(parseRestoreconDryRun(""), []);
});

test("Re-review of LAY-S5b, M1: a path under vms/ counts as vms/'s only without a ., .. or empty segment after it; else it stops", () => {
  const outer = "/mnt/scald";
  const inner = { ...config, root: "/mnt/scald/nobody-and-sons" };
  const innerVms = "/mnt/scald/nobody-and-sons/vms";
  const odd = domain("nbs-shop", innerVms, `\n    <disk type='file' device='disk'><source file='${innerVms}/../vms/extra.img'/></disk>`);
  const done = facts({ oldPool: { folder: outer }, vms: VMS_DIR, oldEntries: [...NOT_OURS, "nobody-and-sons"], newEntries: [...BASE_FILES, ...SHOP_FILES], disks: SHOP_DISKS(innerVms), domains: { "nbs-shop": odd } });
  const plan = planVmFilesMove(inner, done) as Plan;
  assert.match(plan.stops.join("\n"), /domain nbs-shop names \/mnt\/scald\/nobody-and-sons\/vms\/\.\.\/vms\/extra\.img, a path with a \., \.\. or empty segment: change its definition by hand, then run again/);
  assert.deepEqual(plan.actions, []);
  assert.equal(domainUsesFolder(odd.xml, outer, innerVms), true);
  // In the old folder itself too, whatever the domain.
  const dotted = facts({ domains: { "nbs-shop": domain("nbs-shop", old), "user-vm": domain("user-vm", "/x", `\n    <disk type='file' device='disk'><source file='${old}/./${base}'/></disk>`) } });
  assert.match((planVmFilesMove(config, dotted) as Plan).stops.join("\n"), /domain user-vm names \/data\/scald\/\.\/nbs-base-20261201T1000Z\.qcow2, a path with a \., \.\. or empty segment/);
});

test("Re-review of LAY-S5b, M2: any domain's <source file=> that is the same file (device and inode) as one that moves, under another path, stops; a missing file is no match", () => {
  const ids = { entryIds: { "nbs-shop.qcow2": "7:100", [base]: "7:101" } };
  const alias = "/var/lib/libvirt/images/scald-link/nbs-shop.qcow2";
  const declared = facts({ ...ids, domains: { "nbs-shop": domain("nbs-shop", old, `\n    <disk type='file' device='disk'><source file='${alias}'/></disk>`) }, sourceIds: { "nbs-shop": [{ path: `${old}/nbs-shop.qcow2`, id: "7:100" }, { path: alias, id: "7:100" }] } });
  const plan = planVmFilesMove(config, declared) as Plan;
  assert.match(plan.stops.join("\n"), /domain nbs-shop names \/var\/lib\/libvirt\/images\/scald-link\/nbs-shop\.qcow2, the same file as \/data\/scald\/nbs-shop\.qcow2, which moves: change its definition by hand, then run again/);
  assert.deepEqual(plan.actions, []);
  const other = facts({ ...ids, domains: { "nbs-shop": domain("nbs-shop", old), "user-vm": domain("user-vm", "/x") }, sourceIds: { "user-vm": [{ path: "/x/user-vm.qcow2", id: "7:101" }] } });
  assert.match((planVmFilesMove(config, other) as Plan).stops.join("\n"), /domain user-vm names \/x\/user-vm\.qcow2, the same file as \/data\/scald\/nbs-base-20261201T1000Z\.qcow2, which moves/);
  // Its own paths (the old one, rewritten; the new one) and files of no moving id: no stop.
  const own = facts({ ...ids, sourceIds: { "nbs-shop": [{ path: `${old}/nbs-shop.qcow2`, id: "7:100" }], "user-vm": [{ path: "/var/lib/libvirt/images/user-vm.qcow2", id: "7:555" }] } });
  assert.deepEqual((planVmFilesMove(config, own) as Plan).stops, []);
  const moved = doneFacts({ entryIds: { "nbs-shop.qcow2": "7:100" }, sourceIds: { "nbs-shop": [{ path: `${vms}/nbs-shop.qcow2`, id: "7:100" }] } });
  assert.deepEqual((planVmFilesMove(config, moved) as Plan).stops, []);
});
