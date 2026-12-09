import { test } from "node:test";
import assert from "node:assert/strict";
import { disksRecord, diskFolders, fsUse, parsePoolInfo, poolInfoArgs } from "./disks-plan.mjs";

const POOL_INFO = `Name:           default
UUID:           f4f8c21f-9c64-4732-8703-8fb8239f2f87
State:          running
Persistent:     yes
Autostart:      yes
Capacity:       40483942400
Allocation:     14604689408
Available:      25879252992
`;

test("PRN-R8: the pool's filesystem from virsh -r pool-info --bytes: total, used, free", () => {
  assert.deepEqual(parsePoolInfo(POOL_INFO), { totalBytes: 40483942400, usedBytes: 14604689408, freeBytes: 25879252992 });
});

test("PRN-R8: a pool-info without byte counts (an inactive pool, or units) is not guessed", () => {
  assert.equal(parsePoolInfo("Name: default\nState: inactive\n"), null);
  assert.equal(parsePoolInfo(POOL_INFO.replace("Capacity:       40483942400", "Capacity:       37.70 GiB")), null);
});

test("PRN-R8, PRN-D14: a folder's use from statfs: free is what an unprivileged writer gets (bavail), used counts root's reserve as free (blocks - bfree), as libvirt counts a directory pool", () => {
  assert.deepEqual(fsUse({ blocks: 100, bfree: 30, bavail: 20, bsize: 4096 }), { totalBytes: 409600, usedBytes: 70 * 4096, freeBytes: 20 * 4096 });
});

test("PRN-R8: the pool is asked read-only (factory isn't in group libvirt, HRLY), in bytes, on the system libvirt", () => {
  assert.deepEqual(poolInfoArgs("qemu:///system", "default"), ["--readonly", "--connect", "qemu:///system", "pool-info", "--bytes", "default"]);
});

test("PRN-R8, WS-R5: a project the pass refused is recorded with its refusal, never read through", () => {
  const moved = { root: "/srv/nbs", workspacesRoot: "/home/me/work", projects: [{ name: "shop" }, { name: "blog" }] };
  const folders = diskFolders(moved, { state: "/s", index: "/s/index" }, new Map([["blog", "development-logs is a link"]]));
  assert.deepEqual(folders[2], { what: "logs of blog", path: "/home/me/work/blog-ws/development-logs", error: "not read: development-logs is a link" });
  assert.equal(folders[1].error, undefined);
});

test("PRN-R8: the folders recorded: the old layout's root and archive; with workspaces, the state folder and each project's logs", () => {
  assert.deepEqual(diskFolders({ root: "/srv/nbs", projects: [{ name: "shop" }] }, { index: "/srv/nbs/index" }), [
    { what: "root", path: "/srv/nbs" },
    { what: "archive", path: "/srv/nbs/archive" },
  ]);
  const moved = { root: "/srv/nbs", workspacesRoot: "/home/me/work", projects: [{ name: "shop" }, { name: "blog" }] };
  assert.deepEqual(diskFolders(moved, { state: "/var/lib/factory/state", index: "/var/lib/factory/state/index" }), [
    { what: "state", path: "/var/lib/factory/state" },
    { what: "logs of shop", path: "/home/me/work/shop-ws/development-logs" },
    { what: "logs of blog", path: "/home/me/work/blog-ws/development-logs" },
  ]);
});

test("PRN-R8: the record: when, each folder's use or why it can't be read, and the pool's", () => {
  const record = disksRecord({
    at: new Date("2026-12-08T12:00:00Z"),
    folders: [
      { what: "root", path: "/srv/nbs", use: { totalBytes: 100, usedBytes: 40, freeBytes: 55 } },
      { what: "archive", path: "/srv/nbs/archive", error: "ENOENT" },
    ],
    pool: { name: "default", use: { totalBytes: 10, usedBytes: 4, freeBytes: 6 } },
  });
  assert.deepEqual(record, {
    at: "2026-12-08T12:00:00.000Z",
    disks: [
      { what: "root", path: "/srv/nbs", totalBytes: 100, usedBytes: 40, freeBytes: 55 },
      { what: "archive", path: "/srv/nbs/archive", error: "ENOENT" },
      { what: "pool default", pool: "default", totalBytes: 10, usedBytes: 4, freeBytes: 6 },
    ],
  });
  const unreadPool = disksRecord({ at: new Date(0), folders: [], pool: { name: "default", error: "failed to connect" } });
  assert.deepEqual(unreadPool.disks, [{ what: "pool default", pool: "default", error: "failed to connect" }]);
  assert.deepEqual(disksRecord({ at: new Date(0), folders: [], pool: null }).disks, [], "no pool named: none recorded");
});
