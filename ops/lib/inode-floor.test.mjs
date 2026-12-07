import { test } from "node:test";
import assert from "node:assert/strict";
import { planVmCopy } from "./hourly-copy.mjs";
import { LOG_MODULES } from "./log-serve.mjs";
import { inodeFloor, inodesStop, inodesTooFew, MIN_FREE_INODES, nearestInodeFloor, planPullLogs, REQUIRED_TOOLS } from "./pull-logs-plan.mjs";

test("HRLY-D9, VM-D9: the inode floor is a million free inodes, or 5 % of a smaller filesystem's", () => {
  assert.equal(MIN_FREE_INODES, 1_000_000);
  assert.equal(inodeFloor(100_000_000), 1_000_000);
  assert.equal(inodeFloor(2_500_000), 125_000);
});

test("HRLY-D9: too few free inodes is below the floor; a filesystem that makes inodes on demand (0 in total, btrfs) or unknown never is", () => {
  assert.equal(inodesTooFew({ free: 100_000, total: 2_500_000 }), true);
  assert.equal(inodesTooFew({ free: 125_000, total: 2_500_000 }), false);
  assert.equal(inodesTooFew({ free: 0, total: 0 }), false);
  assert.equal(inodesTooFew(null), false);
});

test("HRLY-D9: of the archive's and the root's filesystems, the one nearest its own floor counts, and the stop names it", () => {
  const archiveFs = { path: "/archive", free: 2_000_000, total: 100_000_000 };
  const rootFs = { path: "/srv/nbs", free: 100_000, total: 2_500_000 };
  assert.deepEqual(nearestInodeFloor([archiveFs, rootFs]), rootFs, "the small root filesystem is under its 5 % floor");
  assert.deepEqual(nearestInodeFloor([null, { path: "/b", free: 0, total: 0 }, archiveFs]), archiveFs);
  assert.equal(nearestInodeFloor([null, { path: "/b", free: 0, total: 0 }]), null);
  assert.match(inodesStop(rootFs, "/archive"), /^only 100000 inodes free for \/srv\/nbs: at least 125000 needed$/);
});

const archive = "/srv/nbs/archive/shop";
const ready = {
  domain: "running",
  address: "192.168.122.50",
  keyExists: true,
  knownHostsExists: true,
  freeBytes: 50 * 1024 ** 3,
  freeInodes: { free: 5_000_000, total: 10_000_000 },
  historyExists: false,
  existingDirs: LOG_MODULES("shop").map(({ to }) => `${archive}/${to}`),
};
const keys = { key: "/k/id", knownHostsFile: "/k/kh" };

test("HRLY-D9: a VM can't fill the archive's filesystem with empty files: below the inode floor nothing is copied", () => {
  const plan = planVmCopy({ project: "shop", archive, stamp: "s", keys, facts: { ...ready, freeInodes: { free: 900_000, total: 100_000_000 } } });
  assert.deepEqual(plan.copies, []);
  assert.match(plan.error, /900000 inodes free for \/srv\/nbs\/archive\/shop: at least 1000000 needed/);
  assert.equal(planVmCopy({ project: "shop", archive, stamp: "s", keys, facts: ready }).copies.length, 3);
});

test("HRLY-D9: unknown inodes, or none counted (btrfs), never stop the hourly copy", () => {
  for (const freeInodes of [null, { free: 0, total: 0 }]) {
    const plan = planVmCopy({ project: "shop", archive, stamp: "s", keys, facts: { ...ready, freeInodes } });
    assert.equal(plan.error, undefined, JSON.stringify(freeInodes));
    assert.equal(plan.copies.length, 3);
  }
});

test("VM-D9: pull-vm-logs stops below the inode floor too", () => {
  const config = { hostName: "box", root: "/srv/nbs", libvirtPool: "scald", projects: [{ name: "shop", owner: "me", repo: "shop" }] };
  const facts = {
    projectName: "shop",
    commands: Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, `/usr/bin/${tool}`])),
    domainRunning: true,
    address: "192.168.122.50",
    knownHostsFile: "/vm/k",
    knownHostsExists: true,
    userKeyUsable: true,
    dest: { path: archive, exists: true, writable: true, explicit: false },
    existingDirs: [],
    poolError: null,
    freeBytes: 50 * 1024 ** 3,
    freeInodes: { free: 10, total: 1_000_000 },
    historyPath: `${archive}/history/s`,
    historyExists: false,
  };
  for (const freeInodes of [null, { free: 0, total: 0 }]) {
    assert.ok(!planPullLogs(config, { ...facts, freeInodes }, "s").stops.some((stop) => /inode/.test(stop)), JSON.stringify(freeInodes));
  }
  const plan = planPullLogs(config, facts, "s");
  assert.ok(plan.stops.some((stop) => /10 inodes free for \/srv\/nbs\/archive\/shop: at least 50000 needed/.test(stop)), plan.stops.join("\n"));
});
