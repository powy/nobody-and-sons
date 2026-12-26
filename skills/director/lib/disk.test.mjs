import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statfsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCacheFlag, cleanupCommands, cleanupDue, cleanupLine, diskHold, freeBytesOf, freeBytesOverride, plainCount, DISK_FLOOR_BYTES } from "./disk.mjs";

const GIB = 2 ** 30;

test("DSK-R1: the cleanup is due only with no task running", () => {
  assert.equal(cleanupDue([]), true);
  assert.equal(cleanupDue([{ id: "a" }]), false);
});

test("DSK-R1: only the safe prunes, never a container, system or volume prune, nor a tagged image", () => {
  const all = cleanupCommands().map((args) => args.join(" "));
  assert.deepEqual(all, ["image prune -f", "builder prune -f -a --keep-storage 2GB"]);
  for (const line of all) assert.doesNotMatch(line, /container|system|volume/);
  assert.doesNotMatch(all[0], /-a\b|--all/, "-a on images would remove the tagged ones");
});

test("DSK-D5: the build cache prune takes every unused entry above 2 GB, with the flag the Docker has", () => {
  assert.deepEqual(cleanupCommands("--max-used-space")[1], ["builder", "prune", "-f", "-a", "--max-used-space", "2GB"]);
  assert.deepEqual(cleanupCommands("--keep-storage")[1], ["builder", "prune", "-f", "-a", "--keep-storage", "2GB"]);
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

test("DSK-R2: the real measure: a folder that exists gives the system's free bytes, a missing one its nearest existing parent's", () => {
  const folder = mkdtempSync(join(tmpdir(), "nbs-disk-"));
  try {
    const here = statfsSync(folder);
    const expected = here.bavail * here.bsize;
    const near = (bytes) => Math.abs(bytes - expected) < 64 * 2 ** 20;
    assert.ok(expected > 0);
    assert.ok(near(freeBytesOf(folder)), "an existing folder");
    assert.ok(near(freeBytesOf(join(folder, "no", "such", "place"))), "a folder that doesn't exist: the walk reaches the folder");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("DSK-R2: the walk goes up one parent at a time, and gives undefined when not even the root can be measured", () => {
  const asked = [];
  const refuse = (path) => {
    asked.push(path);
    if (path !== "/a") throw new Error("no such place");
    return { bavail: 3, bsize: 1024 };
  };
  assert.equal(freeBytesOf("/a/b/c", refuse), 3072);
  assert.deepEqual(asked, ["/a/b/c", "/a/b", "/a"]);
  assert.equal(freeBytesOf("/x/y", () => { throw new Error("no"); }), undefined);
});

test("a stand-in count is only a plain number", () => {
  assert.equal(plainCount("1000"), 1000);
  for (const value of ["", "1e3", "-5", "12 ", "abc", undefined]) assert.equal(plainCount(value), undefined, String(value));
});
