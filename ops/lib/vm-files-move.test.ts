// Unit tests of the VM files' and base images' move into vms/, the instance pool's folder (spec
// docs/specs/LAY-layout.md, LAY-R8, LAY-Q6, LAY-S5b; from WS-R10, WS-S5c): the plan from observed facts, a domain's
// definition with its files' new paths, and libvirt.pool removed from the host file once every file has moved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dropPoolKey, planDropPoolKey, planVmFilesMove, relocateDomainXml, vmFilesToMove } from "./vm-files-move.ts";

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

test("LAY-R8, LAY-Q6, WS-S5c: the plan: vms/ made as install-host makes it (root:libvirt 2775), each file renamed into it, each VM disk's backing path rewritten (qemu-img rebase -u, metadata only), each VM's definition pointed at its files' new paths; the old pool and what isn't the factory's left", () => {
  const plan = planVmFilesMove(config, facts()) as Plan;
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(kinds(plan), ["createDir", ...Array(7).fill("moveVmFile"), "rebaseDisk", "defineDomain"]);
  assert.deepEqual(plan.actions[0], { type: "createDir", path: vms, kind: "dir", owner: "root", group: "libvirt", mode: 0o2775 });
  assert.deepEqual(moved(plan), [...BASE_FILES, ...SHOP_FILES].sort().map((name) => [`${old}/${name}`, `${vms}/${name}`]));
  // LAY-R3: each rename's two sides walked, never following a link: the target from the new root, the source from /.
  assert.ok(plan.actions.filter((action) => action.type === "moveVmFile").every((action) => action.walkFrom === config.root && action.sourceWalkFrom === "/"));
  assert.deepEqual(plan.actions.find((action) => action.type === "rebaseDisk"), { type: "rebaseDisk", disk: `${vms}/nbs-shop.qcow2`, backing: `${vms}/${base}`, format: "qcow2" });
  // Review of the LAY-S5b tests, m7: the files the new definition names, checked (never a link) before libvirt gets it.
  assert.deepEqual(plan.actions.find((action) => action.type === "defineDomain"), { type: "defineDomain", name: "nbs-shop", xml: domainXml("nbs-shop", vms), files: [`${vms}/nbs-shop.qcow2`, `${vms}/nbs-shop.seed.iso`] });
  const notes = plan.notes.join("\n");
  assert.match(notes, /the pool scald is left defined, its folder \/data\/scald with what isn't the factory's \(nbs-pool\.lock, ubuntu-24\.04-server-cloudimg-amd64-20261101\.img, user-disk\.qcow2\): remove them yourself once nothing uses them \(virsh pool-undefine scald\)/);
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
  assert.deepEqual(rest.actions.find((action) => action.type === "rebaseDisk"), { type: "rebaseDisk", disk: `${vms}/nbs-shop.qcow2`, backing: `${vms}/${base}`, format: "qcow2" });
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
    { type: "rebaseDisk", disk: `${vms}/nbs-blog.qcow2`, backing: `${vms}/${base}`, format: "qcow2" },
    { type: "defineDomain", name: "nbs-blog", xml: domainXml("nbs-blog", vms), files: [`${vms}/nbs-blog.qcow2`, `${vms}/nbs-blog.seed.iso`] },
  ]);
});

test("LAY-R8 (review of the LAY-S5b tests, m6): a relative backing path is read from the disk's folder; a file that stays and can't be read doesn't stop the move", () => {
  const relative = facts({ disks: { [`${old}/nbs-shop.qcow2`]: { backing: base }, [`${old}/${base}`]: { backing: null }, [`${old}/user-disk.qcow2`]: { error: "Permission denied" } } });
  const plan = planVmFilesMove(config, relative) as Plan;
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.find((action) => action.type === "rebaseDisk"), { type: "rebaseDisk", disk: `${vms}/nbs-shop.qcow2`, backing: `${vms}/${base}`, format: "qcow2" });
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
    [config, facts({ fromPool: "../x" }), /--from-pool \.\.\/x: a pool name is letters, digits and dashes/],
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
    "uri": "qemu:///system",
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
  assert.equal(last.text, hostText.replace(`"uri": "qemu:///system",\n    "pool": "scald"\n`, `"uri": "qemu:///system"\n`));
  const first = `{\n  "libvirt": {\n    "pool": "scald",\n    "uri": "qemu:///system"\n  }\n}\n`;
  assert.equal(dropPoolKey(first, "scald").text, `{\n  "libvirt": {\n    "uri": "qemu:///system"\n  }\n}\n`);
  const alone = `{\n  "libvirt": {\n    "pool": "scald"\n  },\n  "layout": "split"\n}\n`;
  assert.equal(dropPoolKey(alone, "scald").text, `{\n  "libvirt": {\n  },\n  "layout": "split"\n}\n`);
  assert.deepEqual(JSON.parse(dropPoolKey(alone, "scald").text), { libvirt: {}, layout: "split" });
  // Not the key itself: a "pool" elsewhere (another object) is never touched.
  const elsewhere = `{\n  "prune": { "pool": "scald" },\n  "libvirt": {\n    "pool": "scald"\n  }\n}\n`;
  assert.equal(dropPoolKey(elsewhere, "scald").text, `{\n  "prune": { "pool": "scald" },\n  "libvirt": {\n  }\n}\n`);
  assert.deepEqual(dropPoolKey(`{\n  "libvirt": {\n    "uri": "x"\n  }\n}\n`, "scald"), { absent: true });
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
