import { test } from "node:test";
import assert from "node:assert/strict";
import { planRemovedVms } from "./prune-removed-plan.ts";
import { composePrune, pruneReport } from "./prune-plan.ts";

const GiB = 2 ** 30;
const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-08T12:00:00Z");
const at = (daysAgo: number) => now.getTime() - daysAgo * DAY;
const file = (name: string, bytes: number, daysAgo = 10) => ({ name, bytes, mtimeMs: at(daysAgo) });
const pool = "/var/lib/libvirt/images";

/** A pool with the live project shop's VM, an old project's VM files, a base image and a build's leftovers. */
const facts = (extra = {}) => ({
  poolPath: pool,
  entries: [
    file("nbs-base-20261207T0042Z.qcow2", 6 * GiB),
    file("nbs-base-20261207T0042Z.json", 1),
    file("nbs-base-20261207T0042Z.build.qcow2", 1),
    file("nbs-base-20261207T0042Z.seed", 1),
    file("nbs-base-20261207T0042Z.console.log", 1),
    file("nbs-old.qcow2", 20 * GiB, 12),
    file("nbs-old.seed", 4096, 40),
    file("nbs-old.seed.iso", 1024 * 1024, 40),
    file("nbs-old.push.pub", 100, 40),
    file("nbs-old.known_hosts", 200, 40),
    file("nbs-old.console.log", 999, 1),
    file("nbs-shop.qcow2", 30 * GiB, 1),
    file("nbs-shop.seed.iso", 1024 * 1024, 1),
    file("notes.txt", 10),
  ],
  domains: ["nbs-shop"],
  domainDisks: [`${pool}/nbs-shop.qcow2`],
  ...extra,
});

test("PRN-R6: a project gone from the host config whose VM files no domain uses is listed, with its size and age; nothing is removed", () => {
  const plan = planRemovedVms(facts(), { projects: ["shop"], now });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, []);
  assert.equal(plan.freedBytes, 0);
  assert.deepEqual(plan.removed, [
    {
      vm: "nbs-old",
      files: ["nbs-old.known_hosts", "nbs-old.push.pub", "nbs-old.qcow2", "nbs-old.seed", "nbs-old.seed.iso"].map((name) => `${pool}/${name}`),
      bytes: 20 * GiB + 4096 + 1024 * 1024 + 100 + 200,
      ageDays: 12,
    },
  ]);
  const notes = plan.notes.join("\n");
  assert.match(notes, /^kept removed VM nbs-old: 5 files, 20\.0 GiB, last changed 12 days ago/m);
  assert.match(notes, /kept until you remove it/);
  assert.match(notes, /prune never deletes a VM disk/);
  assert.match(notes, /nbs project remove/);
});

test("PRN-R6: a declared project's VM, base images, a build's files and files of other endings are never listed", () => {
  const plan = planRemovedVms(facts(), { projects: ["shop"], now });
  assert.deepEqual(plan.removed.map((removed) => removed.vm), ["nbs-old"]);
  assert.doesNotMatch(plan.notes.join("\n"), /nbs-shop|nbs-base|notes\.txt|console\.log/);
});

test("PRN-R6: a project named like a build (build-x) is a project: its VM files are listed once it leaves the config", () => {
  const plan = planRemovedVms(facts({ entries: [file("nbs-build-x.qcow2", GiB, 3)] }), { projects: ["shop"], now });
  assert.deepEqual(plan.removed.map((removed) => removed.vm), ["nbs-build-x"]);
});

test("PRN-R6: files a libvirt domain uses, or of a VM libvirt still defines, are not a removed VM: said, not listed", () => {
  const byDomain = planRemovedVms(facts({ domains: ["nbs-shop", "nbs-old"] }), { projects: ["shop"], now });
  assert.deepEqual(byDomain.removed, []);
  assert.match(byDomain.notes.join("\n"), /nbs-old.*not in the host config.*libvirt still defines/);
  const byDisk = planRemovedVms(facts({ domainDisks: [`${pool}/nbs-shop.qcow2`, `${pool}/nbs-old.qcow2`] }), { projects: ["shop"], now });
  assert.deepEqual(byDisk.removed, []);
});

test("PRN-R6, PRN-R2: libvirt's VMs that can't be listed stop this target only: nothing reported on a guess", () => {
  const plan = planRemovedVms(facts({ domains: undefined, domainsError: "failed to connect" }), { projects: ["shop"], now });
  assert.match(plan.stops[0], /cannot list libvirt's VMs \(failed to connect\)/);
  assert.deepEqual([plan.removed, plan.actions, plan.notes], [[], [], []]);
});

test("PRN-R6: nothing removed: no note, no listing", () => {
  const plan = planRemovedVms(facts({ entries: facts().entries.filter((entry) => !entry.name.startsWith("nbs-old")) }), { projects: ["shop"], now });
  assert.deepEqual([plan.stops, plan.actions, plan.removed, plan.notes], [[], [], [], []]);
});

test("PRN-R6: the age is the newest file's; under a day says today", () => {
  const plan = planRemovedVms(facts({ entries: [file("nbs-old.qcow2", GiB, 0.5), file("nbs-old.seed.iso", 1, 3)] }), { projects: ["shop"], now });
  assert.equal(plan.removed[0].ageDays, 0);
  assert.match(plan.notes[0], /last changed today/);
});

test("PRN-R7: the report keeps the removed VMs as kept, plans nothing, and fails only when libvirt can't be read (PRN-D6)", () => {
  const forbiddenDirs = ["/srv/nbs", "/home/me/.agent-workflow"];
  const listed = { target: "removed-vms", plan: planRemovedVms(facts(), { projects: ["shop"], now }), allowedDirs: [], forbiddenDirs };
  const report = pruneReport({ at: now, dryRun: false, results: [listed], done: [], applyError: null, disks: [] });
  assert.deepEqual(report.targets["removed-vms"].planned, []);
  assert.equal(report.targets["removed-vms"].plannedBytes, 0);
  assert.match(report.targets["removed-vms"].kept.join("\n"), /kept removed VM nbs-old/);
  assert.equal(report.failed, false);
  assert.deepEqual(composePrune([listed]).actions, []);
  const blind = { ...listed, plan: planRemovedVms(facts({ domains: undefined, domainsError: "failed to connect" }), { projects: ["shop"], now }) };
  const failed = pruneReport({ at: now, dryRun: false, results: [blind], done: [], applyError: null, disks: [] });
  assert.match(failed.targets["removed-vms"].notPruned.join("\n"), /cannot list libvirt's VMs/);
  assert.equal(failed.failed, true);
});

test("VM-R17 (review of VM-S10, M4): a removed VM's seeds kept by a re-seed (.bak-<stamp>) are listed with its files", () => {
  const kept = [file("nbs-old.seed.bak-20261210T0100Z", 4096, 20), file("nbs-old.seed.iso.bak-20261210T0100Z", 1024, 20), file("nbs-old.seed.bak-x", 1, 20)];
  const plan = planRemovedVms(facts({ entries: [...facts().entries, ...kept] }), { projects: ["shop"], now });
  const files = plan.removed[0].files;
  assert.ok(files.includes(`${pool}/nbs-old.seed.bak-20261210T0100Z`), files.join("\n"));
  assert.ok(files.includes(`${pool}/nbs-old.seed.iso.bak-20261210T0100Z`), files.join("\n"));
  assert.ok(!files.includes(`${pool}/nbs-old.seed.bak-x`), "a name that isn't a re-seed's");
});
