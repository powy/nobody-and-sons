import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBackingStores, parseDomainDisks, planPrune } from "./prune-images-plan.ts";
import type { TargetPlan } from "./prune-plan.ts";

const GiB = 2 ** 30;
const pool = "/vm";

// One published build (image, manifest, console log, seed), a failed build's leftovers, and files that are not images.
const build = (stamp: string, gib: number) => [
  { name: `nbs-base-${stamp}.qcow2`, bytes: gib * GiB },
  { name: `nbs-base-${stamp}.json`, bytes: 1000 },
  { name: `nbs-base-${stamp}.console.log`, bytes: 2000 },
  { name: `nbs-base-${stamp}.seed`, bytes: 4000 },
  { name: `nbs-base-${stamp}.seed.iso`, bytes: 400000 },
];
const entries = [
  ...build("20261204T1346Z", 6),
  ...build("20261204T1442Z", 6),
  ...build("20261206T0111Z", 7),
  { name: "nbs-base-20261206T0126Z.build.failed.qcow2", bytes: 5 * GiB },
  { name: "nbs-base-20261206T0126Z.status.failed.raw", bytes: 1024 * 1024 },
  { name: "nbs-base-20261206T0126Z.seed", bytes: 4000 },
  { name: "nbs-base-20261206T0126Z.seed.iso", bytes: 400000 },
  { name: "nbs-sample.qcow2", bytes: GiB },
  { name: "nbs-sample.seed.iso", bytes: 300000 },
  { name: "nbs-sample.push.pub", bytes: 97 },
  { name: "ubuntu-24.04-server-cloudimg-amd64-20261017.img", bytes: 0.6 * GiB },
];
const facts = { pool: "default", poolPath: pool, entries, backing: [], runningBuilds: [], unreadable: [] };
const removed = (plan: TargetPlan) => plan.actions.filter((action) => action.type === "removeImageFiles").flatMap((action) => action.paths as string[]);
const removedStamps = (plan: TargetPlan) => plan.actions.filter((action) => action.type === "removeImageFiles").map((action) => action.stamp);

test("IMG-R17: only the newest published image stays when no VM disk uses another", () => {
  const plan = planPrune(facts);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(removedStamps(plan), ["20261204T1346Z", "20261204T1442Z", "20261206T0126Z"]);
  assert.ok(!removed(plan).some((path) => path.includes("20261206T0111Z")), "the newest image and its files are kept");
});

test("IMG-R17: every file of a pruned build goes, its seed and a failed build's leftovers included", () => {
  const paths = removed(planPrune(facts));
  for (const suffix of ["qcow2", "json", "console.log", "seed", "seed.iso"]) assert.ok(paths.includes(`/vm/nbs-base-20261204T1346Z.${suffix}`), suffix);
  for (const suffix of ["build.failed.qcow2", "status.failed.raw", "seed", "seed.iso"]) assert.ok(paths.includes(`/vm/nbs-base-20261206T0126Z.${suffix}`), suffix);
});

test("IMG-R17: nothing but base-image files is ever removed (VM disks, seeds, keys, the upstream image)", () => {
  const paths = removed(planPrune(facts));
  assert.ok(paths.every((path) => /^\/vm\/nbs-base-\d{8}T\d{4}Z\./.test(path)), paths.join("\n"));
});

test("IMG-R17: an image a VM disk uses as backing file is kept, and named with its user", () => {
  const plan = planPrune({ ...facts, backing: [{ image: "/vm/nbs-base-20261204T1442Z.qcow2", by: "/vm/nbs-sample.qcow2" }] });
  assert.deepEqual(removedStamps(plan), ["20261204T1346Z", "20261206T0126Z"]);
  assert.match(plan.notes.join("\n"), /nbs-base-20261204T1442Z\.qcow2.*\/vm\/nbs-sample\.qcow2/);
  assert.match(plan.notes.join("\n"), /nbs-base-20261206T0111Z\.qcow2.*newest/);
});

test("IMG-R17: a backing file outside the pool keeps nothing in it, even with the same name", () => {
  const plan = planPrune({ ...facts, backing: [{ image: "/elsewhere/nbs-base-20261204T1442Z.qcow2", by: "/elsewhere/x.qcow2" }] });
  assert.deepEqual(removedStamps(plan), ["20261204T1346Z", "20261204T1442Z", "20261206T0126Z"]);
});

test("IMG-R17: the files of a build in progress are kept", () => {
  const inProgress = [{ name: "nbs-base-20261207T0100Z.build.qcow2", bytes: 3 * GiB }, { name: "nbs-base-20261207T0100Z.seed.iso", bytes: 400000 }];
  const plan = planPrune({ ...facts, entries: [...entries, ...inProgress], runningBuilds: ["20261207T0100Z"] });
  assert.ok(!removed(plan).some((path) => path.includes("20261207T0100Z")));
});

test("IMG-R17: an image still being written, or without its manifest, is not the newest", () => {
  const partial = [{ name: "nbs-base-20261207T0200Z.qcow2.part", bytes: 2 * GiB }, { name: "nbs-base-20261207T0300Z.qcow2", bytes: 7 * GiB }];
  const plan = planPrune({ ...facts, entries: [...entries, ...partial] });
  assert.ok(!removed(plan).some((path) => path.includes("20261206T0111Z")), "the newest complete image is kept");
  assert.ok(removed(plan).includes("/vm/nbs-base-20261207T0200Z.qcow2.part"));
  assert.ok(removed(plan).includes("/vm/nbs-base-20261207T0300Z.qcow2"));
});

test("IMG-R17: a disk whose backing file cannot be read stops the prune: nothing is removed", () => {
  const plan = planPrune({ ...facts, unreadable: [{ disk: "/vm/nbs-shop.qcow2", error: "Permission denied" }] });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops[0], /\/vm\/nbs-shop\.qcow2.*Permission denied/);
});

test("IMG-R17: the plan counts the space each removal frees and refreshes the pool last", () => {
  const plan = planPrune(facts);
  const expected = entries.filter((entry) => /^nbs-base-(20261204|20261206T0126Z)/.test(entry.name)).reduce((sum, entry) => sum + entry.bytes, 0);
  assert.equal(plan.freedBytes, expected);
  assert.deepEqual(plan.actions.at(-1), { type: "refreshPool", pool: "default" });
  const first = plan.actions[0];
  assert.equal(first.bytes, build("20261204T1346Z", 6).reduce((sum, entry) => sum + entry.bytes, 0));
});

test("IMG-R17: a pool with nothing to prune gives an empty plan", () => {
  const plan = planPrune({ ...facts, entries: build("20261206T0111Z", 7) });
  assert.deepEqual(plan.actions, []);
  assert.equal(plan.freedBytes, 0);
});

test("IMG-R17: the dry run's notes give the total space freed", () => {
  const plan = planPrune(facts);
  assert.match(plan.notes.join("\n"), new RegExp(`frees about ${(plan.freedBytes / GiB).toFixed(1)} GiB`));
});

test("IMG-R17 (review F4): a domain's disks are read from virsh domblklist --details; its seed ISO is not a disk; a disk that is not a file is named, never skipped", () => {
  const text = [
    " Type   Device   Target   Source",
    "----------------------------------------------------------------------",
    " file   disk     vda      /var/lib/nbs-test-pool/nbs-sample.qcow2",
    " file   cdrom    sda      /var/lib/nbs-test-pool/nbs-sample.seed.iso",
    " file   disk     vdb      /srv/disks/with space.qcow2",
    " network disk    vdc      pool/volume",
    "",
  ].join("\n");
  assert.deepEqual(parseDomainDisks(text), {
    files: ["/var/lib/nbs-test-pool/nbs-sample.qcow2", "/srv/disks/with space.qcow2"],
    others: [{ type: "network", target: "vdc", source: "pool/volume" }],
  });
});

test("IMG-R17: a running domain's backing chain is read from its live XML when the disk cannot be", () => {
  const xml = `<disk type='file' device='disk'>
      <source file='/vm/nbs-shop.qcow2' index='2'/>
      <backingStore type='file' index='3'>
        <format type='qcow2'/>
        <source file='/vm/mid.qcow2'/>
        <backingStore type='file' index='4'>
          <format type='qcow2'/>
          <source file='/vm/nbs-base-20261204T1346Z.qcow2'/>
          <backingStore/>
        </backingStore>
      </backingStore>
    </disk>`;
  assert.deepEqual(parseBackingStores(xml), ["/vm/mid.qcow2", "/vm/nbs-base-20261204T1346Z.qcow2"]);
});

test("IMG-R17 (review): libvirt's VMs that cannot be listed stop the prune with their own message", () => {
  const plan = planPrune({ ...facts, domainsError: "failed to connect to the hypervisor" });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops[0], /cannot list libvirt's VMs \(failed to connect to the hypervisor\): nothing is pruned on a guess/);
});

test("PRN-R1: keepNewest keeps that many newest published images, each named as such", () => {
  const plan = planPrune(facts, { keepNewest: 2 });
  assert.deepEqual(removedStamps(plan), ["20261204T1346Z", "20261206T0126Z"]);
  assert.match(plan.notes.join("\n"), /nbs-base-20261204T1442Z\.qcow2: among the 2 newest/);
});

test("PRN-R1, PRN-D5: keepNewest counts the newest by age, whatever their use; images in use are kept on top", () => {
  const plan = planPrune({ ...facts, backing: [{ image: "/vm/nbs-base-20261204T1442Z.qcow2", by: "/vm/nbs-sample.qcow2" }] }, { keepNewest: 2 });
  assert.deepEqual(removedStamps(plan), ["20261204T1346Z", "20261206T0126Z"]);
});
