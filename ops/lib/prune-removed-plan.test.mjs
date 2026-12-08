import { test } from "node:test";
import assert from "node:assert/strict";
import { planRemovedVms } from "./prune-removed-plan.mjs";

const GiB = 2 ** 30;
const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-08T12:00:00Z");
const at = (daysAgo) => now.getTime() - daysAgo * DAY;
const file = (name, bytes, daysAgo = 10) => ({ name, bytes, mtimeMs: at(daysAgo) });
const pool = "/var/lib/libvirt/images";

/** A pool with the live project shop's VM, an old project's VM files, a base image and a build's leftovers. */
const facts = (extra = {}) => ({
  poolPath: pool,
  entries: [
    file("nbs-base-20261207T0042Z.qcow2", 6 * GiB),
    file("nbs-base-20261207T0042Z.json", 1),
    file("nbs-build-x.qcow2", 1),
    file("nbs-old.qcow2", 20 * GiB, 12),
    file("nbs-old.seed", 4096, 40),
    file("nbs-old.seed.iso", 1024 * 1024, 40),
    file("nbs-old.push.pub", 100, 40),
    file("nbs-old.known_hosts", 200, 40),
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
  assert.match(notes, /prune never deletes a VM disk/);
  assert.match(notes, /nbs project remove/);
});

test("PRN-R6: a declared project's VM, base images, build files and other files are never listed", () => {
  const plan = planRemovedVms(facts(), { projects: ["shop"], now });
  assert.deepEqual(plan.removed.map((removed) => removed.vm), ["nbs-old"]);
  assert.doesNotMatch(plan.notes.join("\n"), /nbs-shop|nbs-base|nbs-build|notes\.txt/);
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
  assert.deepEqual(plan.removed, []);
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
