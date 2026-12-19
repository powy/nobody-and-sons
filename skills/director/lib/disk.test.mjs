import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCacheFlag, cleanupCommands, cleanupDue, cleanupLine, diskHold, freeBytesOverride, DISK_FLOOR_BYTES } from "./disk.mjs";

const GIB = 2 ** 30;

test("DSK-R1: the cleanup is due only with no task running", () => {
  assert.equal(cleanupDue([]), true);
  assert.equal(cleanupDue([{ id: "a" }]), false);
});

test("DSK-R1: only the safe prunes, never a container, system, -a or volume prune", () => {
  const all = cleanupCommands().map((args) => args.join(" "));
  assert.deepEqual(all, ["image prune -f", "builder prune -f --keep-storage 5GB"]);
  for (const line of all) assert.doesNotMatch(line, /container|system|volume|-a\b|--all/);
  assert.match(cleanupCommands("--max-used-space")[1].join(" "), /--max-used-space 5GB/);
});

test("DSK-Q2: the build cache flag follows the Docker version's help", () => {
  assert.equal(buildCacheFlag("      --keep-storage bytes   Amount of disk space to keep"), "--keep-storage");
  assert.equal(buildCacheFlag("      --max-used-space bytes\n      --keep-storage bytes"), "--max-used-space");
});

test("DSK-R1: the log line says the bytes freed or the error", () => {
  assert.equal(cleanupLine(["image", "prune", "-f"], { status: 0, out: "Deleted Images:\nTotal reclaimed space: 1.2GB\n" }), "docker image prune: freed 1.2GB");
  assert.equal(cleanupLine(["image", "prune", "-f"], { status: 0, out: "" }), "docker image prune: done");
  assert.match(cleanupLine(["builder", "prune"], { status: 1, err: "boom\nCannot connect" }), /failed \(exit 1\): Cannot connect/);
  assert.match(cleanupLine(["image", "prune"], { error: "spawn docker ENOENT" }), /failed: spawn docker ENOENT/);
});

test("DSK-R2: a hold under the floor, none at or above it, the least free place named, no freesAt", () => {
  assert.equal(diskHold([{ path: "/home/agent", freeBytes: DISK_FLOOR_BYTES }]), null);
  const hold = diskHold([{ path: "/home/agent", freeBytes: 6 * GIB }, { path: "/var/lib/docker", freeBytes: 2 * GIB }, { path: "/x", freeBytes: 3 * GIB }]);
  assert.deepEqual(hold, { limit: "disk", path: "/var/lib/docker", freeBytes: 2 * GIB, floorBytes: DISK_FLOOR_BYTES, reason: "/var/lib/docker has 2.0 GiB free, under the floor of 5.0 GiB" });
  assert.equal("freesAt" in hold, false);
});

test("DSK-R1: buildx's Total line gives the bytes freed", () => {
  assert.equal(cleanupLine(["builder", "prune", "-f"], { status: 0, out: "ID  RECLAIMABLE\nTotal:\t1.5GB\n" }), "docker builder prune: freed 1.5GB");
});

test("DSK-R2: the test stand-in for free bytes counts only as a plain byte count", () => {
  assert.equal(freeBytesOverride("2147483648"), 2147483648);
  for (const wrong of ["", " ", "abc", "5GiB", "NaN", "-1", undefined]) assert.equal(freeBytesOverride(wrong), undefined);
});

test("DSK-R2: a place that couldn't be measured holds nothing", () => {
  assert.equal(diskHold([{ path: "/var/lib/docker" }]), null);
});
