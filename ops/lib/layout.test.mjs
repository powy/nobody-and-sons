// Unit tests of the layout (spec docs/specs/WS-workspaces.md, WS-R2, slice WS-S1: every path from layout.mjs,
// today's values, no change of behaviour).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { baseImageFiles, BASE_IMAGE_FILE, BUILD_FILE, factoryPaths, instanceFolder, isBaseImageFile, oldLayoutNote, usesWorkspaces, vmFiles, workspacePaths } from "./layout.mjs";
import * as layout from "./layout.mjs";

const config = { root: "/srv/nbs", libvirtPool: "nbs" };

test("WS-R2, WS-S1: a project's paths, today's values", () => {
  assert.deepEqual(workspacePaths(config, "shop"), {
    mailbox: "/srv/nbs/shop.git",
    logs: "/srv/nbs/archive/shop",
    state: "/srv/nbs/archive/shop/state",
    vmPool: "nbs",
  });
});

test("WS-R2, WS-S1: the factory's own paths, today's values", () => {
  assert.deepEqual(factoryPaths(config), {
    imagesPool: "nbs",
    hourlyLock: "/srv/nbs/hourly.lock",
    index: "/srv/nbs/index",
    toReview: "/srv/nbs/index/to-review.md",
  });
});

test("WS-R2, WS-S1: a VM's files in its folder, today's names", () => {
  assert.deepEqual(vmFiles("/var/lib/libvirt/images/nbs", "shop"), {
    name: "nbs-shop",
    disk: "/var/lib/libvirt/images/nbs/nbs-shop.qcow2",
    seedDir: "/var/lib/libvirt/images/nbs/nbs-shop.seed",
    seedIso: "/var/lib/libvirt/images/nbs/nbs-shop.seed.iso",
    pushKey: "/var/lib/libvirt/images/nbs/nbs-shop.push.pub",
    knownHosts: "/var/lib/libvirt/images/nbs/nbs-shop.known_hosts",
  });
});

test("WS-R2, WS-S1: a base image build's files and names, today's", () => {
  assert.deepEqual(baseImageFiles("/pool", "20261208T0200Z"), {
    name: "nbs-base-20261208T0200Z",
    image: "/pool/nbs-base-20261208T0200Z.qcow2",
    manifest: "/pool/nbs-base-20261208T0200Z.json",
    overlay: "/pool/nbs-base-20261208T0200Z.build.qcow2",
    seedDir: "/pool/nbs-base-20261208T0200Z.seed",
    seedIso: "/pool/nbs-base-20261208T0200Z.seed.iso",
    consoleLog: "/pool/nbs-base-20261208T0200Z.console.log",
    statusDisk: "/pool/nbs-base-20261208T0200Z.status.raw",
  });
  assert.equal(BASE_IMAGE_FILE.exec("nbs-base-20261208T0200Z.qcow2")[1], "20261208T0200Z");
  assert.equal(BASE_IMAGE_FILE.test("nbs-base-20261208T0200Z.build.qcow2"), false);
  assert.equal(BUILD_FILE.exec("nbs-base-20261208T0200Z.console.log")[1], "20261208T0200Z");
  assert.equal(isBaseImageFile("nbs-base-x.qcow2"), true);
  assert.equal(isBaseImageFile("nbs-shop.qcow2"), false);
});

// WS-R2's test: no file but layout.mjs builds a path of the layout by hand. The gate is WS-R2's one exception: it is
// installed as a single file (node: imports only); it receives its mailbox path (WS-R7) and still builds the old
// layout's from an old-form argument until WS-S6.
test("WS-R2: no script builds a layout path by hand", () => {
  const ops = fileURLToPath(new URL("../", import.meta.url));
  const files = (folder) =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(folder, entry.name)) : entry.name.endsWith(".mjs") ? [join(folder, entry.name)] : []));
  const scanned = files(ops).filter((path) => !/\.(test|integration|testhost)\.mjs$/.test(path) && !path.endsWith("/lib/layout.mjs") && !relative(ops, path).startsWith("gate/"));
  assert.ok(scanned.length > 20, "the scripts were found");
  const forbidden = ["development-buffer", "development-logs", "-vm-development", "-ws/", "nobody-and-sons-instance", "/archive/", "/srv/nbs", "nbs-base-", "}.git"];
  const allowed = "https://project@github.com/${project.owner}/${project.repo}.git";
  const found = scanned.flatMap((path) =>
    readFileSync(path, "utf8")
      .split("\n")
      .flatMap((line, index) => forbidden.filter((text) => line.replace(allowed, "").includes(text)).map((text) => `${relative(ops, path)}:${index + 1}: ${text}`)),
  );
  assert.deepEqual(found, []);
});

const moved = { root: "/srv/nbs", libvirtPool: "nbs", workspacesRoot: "/home/me/work" };

test("WS-R3, WS-R8, WS-S2: with workspaces.root set, a project's paths are in its workspace", () => {
  assert.deepEqual(workspacePaths(moved, "shop"), {
    workspace: "/home/me/work/shop-ws",
    worktrees: "/home/me/work/shop-ws/worktrees",
    mailbox: "/home/me/work/shop-ws/development-buffer.git",
    logs: "/home/me/work/shop-ws/development-logs",
    state: "/home/me/work/shop-ws/development-logs/state",
    vmPool: "nbs",
    // ADR-0015, PRM-D11
    userDrop: "/home/me/work/shop-ws/drop",
    mainBundle: "/home/me/work/shop-ws/drop/main.bundle",
    factoryDrop: "/home/me/work/shop-ws/development-buffer-drop",
    branchesBundle: "/home/me/work/shop-ws/development-buffer-drop/branches.bundle",
    staging: "/home/me/work/shop-ws/staging.git",
  });
});

test("WS-R4, WS-R6, WS-S2: with workspaces.root set, the instance folder is named next to the workspaces", () => {
  assert.equal(instanceFolder(moved), "/home/me/work/nobody-and-sons-instance");
  assert.equal(instanceFolder(config), null);
});

test("WS-R9: the layout in use, and the one note while the host has not moved", () => {
  assert.equal(usesWorkspaces(config), false);
  assert.equal(usesWorkspaces(moved), true);
  assert.match(oldLayoutNote(config), /workspaces\.root/);
  assert.match(oldLayoutNote(config), /\/srv\/nbs/);
  assert.equal(oldLayoutNote(moved), null);
});

test("WS-D13 (by: user, 2026-12-08): one pool for the instance: no VM folder or pool per project, with or without the setting", () => {
  assert.equal("vmFolder" in workspacePaths(moved, "shop"), false);
  assert.equal(workspacePaths(moved, "shop").vmPool, moved.libvirtPool);
  assert.equal(workspacePaths({ ...moved, libvirtPool: "scald" }, "blog").vmPool, "scald");
  assert.equal(layout.vmFolderOf, undefined, "a VM's files are in the pool's folder, as libvirt says");
  assert.equal(layout.INSTANCE_POOL, "nbs");
  assert.equal(factoryPaths(moved).imagesPool, workspacePaths(moved, "shop").vmPool, "the base images are in the same pool");
});

test("WS-R5, WS-S3b (WS-Q3 by: user, 2026-12-08): with the setting, the factory's own state is in /var/lib/factory/state", () => {
  assert.deepEqual(factoryPaths(moved), {
    imagesPool: "nbs",
    state: "/var/lib/factory/state",
    hourlyLock: "/var/lib/factory/state/hourly.lock",
    index: "/var/lib/factory/state/index",
    toReview: "/var/lib/factory/state/index/to-review.md",
  });
});
