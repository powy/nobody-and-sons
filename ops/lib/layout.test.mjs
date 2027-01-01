// Unit tests of the layout (spec docs/specs/WS-workspaces.md, WS-R2, slice WS-S1: every path from layout.mjs; spec
// docs/specs/LAY-layout.md, LAY-R1, R2, R7, slice LAY-S1: the split layout's tree behind layout: "split", the WS target
// layout gone, LAY-D3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { baseImageFiles, BASE_IMAGE_FILE, BUILD_FILE, checkoutPath, factoryPaths, instanceFolder, instancePoolFolder, isBaseImageFile, movedFromRecord, oldLayoutNote, splitNotBuilt, SPLIT_ROOT_DEFAULT, usesWorkspaces, vmFiles, workspacePaths } from "./layout.mjs";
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
  // LAY-R2: the split layout's names too (LAY-S1), and the WS target's names, gone.
  const forbidden = ["development-buffer", "development-logs", "-vm-development", "-ws/", "nobody-and-sons-instance", "/archive/", "/srv/nbs", "nbs-base-", "}.git", "/srv/nobody-and-sons", "nbs-instance", "/exchange/", "/projects/${", "mailbox.git", "/from-vm", "/to-vm"];
  const allowed = "https://project@github.com/${project.owner}/${project.repo}.git";
  const found = scanned.flatMap((path) =>
    readFileSync(path, "utf8")
      .split("\n")
      .flatMap((line, index) => forbidden.filter((text) => line.replace(allowed, "").includes(text)).map((text) => `${relative(ops, path)}:${index + 1}: ${text}`)),
  );
  assert.deepEqual(found, []);
});

// LAY-R1, R2 (ADR-0023): the split layout, behind the host file's layout: "split" (LAY-R7, LAY-Q1).
const moved = { root: "/srv/nobody-and-sons", libvirtPool: "nbs", layout: "split" };

test("LAY-R2: with layout split, a project's paths: its workspace under projects/, what passes to and from the VM under exchange/", () => {
  assert.deepEqual(workspacePaths(moved, "shop"), {
    workspace: "/srv/nobody-and-sons/projects/shop-ws",
    worktrees: "/srv/nobody-and-sons/projects/shop-ws/worktrees",
    exchange: "/srv/nobody-and-sons/exchange/shop",
    mailbox: "/srv/nobody-and-sons/exchange/shop/mailbox.git",
    logs: "/srv/nobody-and-sons/exchange/shop/logs",
    state: "/srv/nobody-and-sons/exchange/shop/logs/state",
    vmPool: "nbs",
    // ADR-0015, PRM-D11, LAY-Q2, Q3: the VM's drop and the user's, both in exchange/<project>/.
    userDrop: "/srv/nobody-and-sons/exchange/shop/to-vm",
    mainBundle: "/srv/nobody-and-sons/exchange/shop/to-vm/main.bundle",
    factoryDrop: "/srv/nobody-and-sons/exchange/shop/from-vm",
    branchesBundle: "/srv/nobody-and-sons/exchange/shop/from-vm/branches.bundle",
    staging: "/srv/nobody-and-sons/projects/shop-ws/staging.git",
  });
  assert.equal(checkoutPath(moved, "shop"), "/srv/nobody-and-sons/projects/shop-ws/shop");
  assert.equal(checkoutPath(config, "shop"), null);
});

test("LAY-R2: with layout split, the instance folder is nbs-instance/ and the instance's pool is in vms/", () => {
  assert.equal(instanceFolder(moved), "/srv/nobody-and-sons/nbs-instance");
  assert.equal(instanceFolder(config), null);
  assert.equal(instancePoolFolder(moved), "/srv/nobody-and-sons/vms");
  assert.equal(instancePoolFolder({ ...moved, libvirtPool: "scald" }), null, "a pool the host names is not the instance's");
  assert.equal(instancePoolFolder(config), null);
});

test("LAY-R1: the split layout's default root", () => {
  assert.equal(SPLIT_ROOT_DEFAULT, "/srv/nobody-and-sons");
});

test("LAY-R7 (LAY-S5a): with layout split, every script acts: no slice is left waiting, the move's pieces included", () => {
  const split = { root: "/home/me/work", libvirtPool: "nbs", layout: "split" };
  for (const script of ["install-host", "add-project", "migrate-layout", "move-workspace", "rewrite-gate-keys", "hourly"]) {
    assert.equal(splitNotBuilt(split, script), null, script);
    assert.equal(splitNotBuilt(config, script), null, `${script}: the old layout, as before`);
  }
});

test("LAY-R8 (LAY-S5a, LAY-D6): the move is ops/migrate-layout.mjs; WS's migrate-workspaces.mjs is gone, and no piece of the move still waits on splitNotBuilt", () => {
  const ops = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
  assert.ok(existsSync(ops("migrate-layout.mjs")), "ops/migrate-layout.mjs");
  assert.equal(existsSync(ops("migrate-workspaces.mjs")), false, "ops/migrate-workspaces.mjs");
  for (const script of ["migrate-layout", "move-workspace", "rewrite-gate-keys"]) assert.equal(readFileSync(ops(`${script}.mjs`), "utf8").includes("splitNotBuilt("), false, script);
});

test("LAY-R8 (LAY-S5a): each piece of the move takes the old root on its command line (--help names it; the ops/ scripts' flags are a contract)", () => {
  for (const script of ["migrate-layout", "move-workspace", "rewrite-gate-keys", "move-user-state"]) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL(`../${script}.mjs`, import.meta.url)), "--help"], { encoding: "utf8", timeout: 30000 });
    assert.equal(result.status, 0, `${script}: ${result.stderr}`);
    assert.match(`${result.stdout}${result.stderr}`, new RegExp(`Usage: node ops/${script}\\.mjs .*--from <old root>`), script);
  }
  const help = spawnSync(process.execPath, [fileURLToPath(new URL("../move-user-state.mjs", import.meta.url)), "--help"], { encoding: "utf8", timeout: 30000 });
  assert.match(`${help.stdout}${help.stderr}`, /--record-only/, "move-user-state: the record alone, migrate-layout's first step");
});

test("LAY-R8, LAY-Q6 (LAY-S5b): the VM files' move takes the old pool on its command line (--help names it): move-vm-files, and migrate-layout passing it on", () => {
  for (const script of ["move-vm-files", "migrate-layout"]) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL(`../${script}.mjs`, import.meta.url)), "--help"], { encoding: "utf8", timeout: 30000 });
    assert.equal(result.status, 0, `${script}: ${result.stderr}`);
    assert.match(`${result.stdout}${result.stderr}`, new RegExp(`Usage: node ops/${script}\\.mjs .*--from-pool <pool>`), script);
  }
  // LAY-D12: the key's removal, migrate-layout's own step as the user.
  const help = spawnSync(process.execPath, [fileURLToPath(new URL("../move-vm-files.mjs", import.meta.url)), "--help"], { encoding: "utf8", timeout: 30000 });
  assert.match(`${help.stdout}${help.stderr}`, /--drop-pool-key/);
});

test("LAY-R8, LAY-Q5 (LAY-S5c): the checkouts' move takes the old root and each checkout on its command line (--help names them): move-checkouts, and migrate-layout passing them on", () => {
  for (const script of ["move-checkouts", "migrate-layout"]) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL(`../${script}.mjs`, import.meta.url)), "--help"], { encoding: "utf8", timeout: 30000 });
    assert.equal(result.status, 0, `${script}: ${result.stderr}`);
    assert.match(`${result.stdout}${result.stderr}`, new RegExp(`Usage: node ops/${script}\\.mjs .*--from <old root>.*--checkout <project>=<path>`), script);
  }
});

test("LAY-R7: the layout in use, and the one note while the host has not moved", () => {
  assert.equal(usesWorkspaces(config), false);
  assert.equal(usesWorkspaces(moved), true);
  assert.equal(usesWorkspaces({ ...config, workspacesRoot: "/home/me/work" }), false, "the WS target layout is gone (LAY-D3)");
  assert.match(oldLayoutNote(config), /layout.*split/);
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

test("LAY-R2 (ADR-0014): with layout split, the factory's own state is in exchange/state/", () => {
  assert.deepEqual(factoryPaths(moved), {
    imagesPool: "nbs",
    state: "/srv/nobody-and-sons/exchange/state",
    hourlyLock: "/srv/nobody-and-sons/exchange/state/hourly.lock",
    index: "/srv/nobody-and-sons/exchange/state/index",
    toReview: "/srv/nobody-and-sons/exchange/state/index/to-review.md",
  });
});

// LAY-R6, slice LAY-S4: the user's run logs and state, in nbs-instance/state/ with the split layout; where they were without.
const runLogsConfig = { root: "/srv/nbs", libvirtPool: "scald" };
const runLogsSplit = { root: "/home/me/work", libvirtPool: "nbs", layout: "split" };

test("LAY-R6: with layout split, the user's run logs and state are in nbs-instance/state/, outside data/", () => {
  for (const env of [{}, { XDG_STATE_HOME: "/x/state" }, { XDG_STATE_HOME: "rel" }]) {
    const paths = layout.userStatePaths(runLogsSplit, env, "/home/me");
    assert.deepEqual(paths, {
      state: "/home/me/work/nbs-instance/state",
      uiRuns: "/home/me/work/nbs-instance/state/ui-runs",
      provisionLogs: "/home/me/work/nbs-instance/state/provision-vm",
      prune: "/home/me/work/nbs-instance/state/prune",
      // PRV-S4 (REV-D7): the review reports, <state>/reviews/.
      reviews: "/home/me/work/nbs-instance/state/reviews",
      // PRV-D9 (review of PRV-S4): the folder's name before the rename, renamed once by review-timer or move-user-state.
      reviewsBeforeRename: "/home/me/work/nbs-instance/state/meetings",
      // Named before their first writer: what nbs pr sent, the interface's own files, the board's.
      sent: "/home/me/work/nbs-instance/state/pr",
      ui: "/home/me/work/nbs-instance/state/ui",
      board: "/home/me/work/nbs-instance/state/board",
    });
    for (const path of Object.values(paths)) {
      assert.ok(path.startsWith(`${instanceFolder(runLogsSplit)}/state`), path);
      assert.ok(!path.startsWith(`${instanceFolder(runLogsSplit)}/data`), `${path}: never in data/, a Git repo`);
    }
  }
});

test("LAY-R6: without layout split, each stays where it was (each its own rule, as before)", () => {
  assert.deepEqual(layout.userStatePaths(runLogsConfig, {}, "/home/me"), {
    state: "/home/me/.local/state/nbs",
    uiRuns: "/home/me/.local/state/nbs/ui-runs",
    provisionLogs: "/home/me/.local/state/nbs/provision-vm",
    prune: "/home/me/.local/state/nbs/prune",
    // PRV-S4: the key renamed; where the old layout put them, unchanged.
    reviews: "/home/me/.local/state/nbs/meetings",
    sent: "/home/me/.local/state/nbs/pr",
    ui: "/home/me/.local/state/nbs/ui",
    board: "/home/me/.local/state/nbs/board",
  });
  const xdg = layout.userStatePaths(runLogsConfig, { XDG_STATE_HOME: "/x/state" }, "/home/me");
  assert.equal(xdg.uiRuns, "/x/state/nbs/ui-runs");
  assert.equal(xdg.provisionLogs, "/x/state/nbs/provision-vm");
  assert.equal(xdg.prune, "/x/state/nbs/prune");
  // The folders named since follow the state folder itself.
  assert.deepEqual([xdg.sent, xdg.ui, xdg.board], ["/x/state/nbs/pr", "/x/state/nbs/ui", "/x/state/nbs/board"]);
  // The review reports never read XDG_STATE_HOME on the old layout (PRM-Q5, as built): unchanged.
  assert.equal(xdg.reviews, "/home/me/.local/state/nbs/meetings");
  // provision-vm took a relative XDG_STATE_HOME as is; the others ignore it (as built).
  const relative = layout.userStatePaths(runLogsConfig, { XDG_STATE_HOME: "rel" }, "/home/me");
  assert.equal(relative.provisionLogs, "rel/nbs/provision-vm");
  assert.equal(relative.uiRuns, "/home/me/.local/state/nbs/ui-runs");
  assert.equal(relative.prune, "/home/me/.local/state/nbs/prune");
  assert.deepEqual([relative.sent, relative.ui, relative.board], ["/home/me/.local/state/nbs/pr", "/home/me/.local/state/nbs/ui", "/home/me/.local/state/nbs/board"]);
});

test("LAY-R6: every writer and reader of the user's run logs takes its folder from userStatePaths, never builds it", () => {
  const ops = fileURLToPath(new URL("..", import.meta.url));
  // Each file, the keys it uses.
  const users = { "nbs.mjs": ["reviews"], "provision-vm.mjs": ["provisionLogs"], "prune.mjs": ["uiRuns", "prune"], "lib/ui-server.mjs": ["uiRuns", "prune", "reviews"], "lib/pr-prepare-io.ts": ["sent"] };
  for (const [name, keys] of Object.entries(users)) {
    const source = readFileSync(join(ops, name), "utf8");
    assert.match(source, /userStatePaths\(/, `${name} asks userStatePaths`);
    // Review of LAY-S4: the key read off userStatePaths(...) itself (its arguments may call homedir()), not any .prune.
    for (const key of keys) assert.match(source, new RegExp(`userStatePaths\\((?:[^()]|\\([^()]*\\))*\\)\\.${key}\\b`), `${name} uses userStatePaths(...).${key}`);
    assert.doesNotMatch(source, /\.local\/state|"\.local", "state"|XDG_STATE_HOME|\brunsDir\(|\bstateFolder\(/, `${name} builds no state path itself`);
    if (keys.includes("prune")) assert.doesNotMatch(source, /"nbs", "prune"|\bwriteReport\(/, `${name}: the prune folder from userStatePaths, written by writeReportIn`);
  }
});

test("LAY-R6, LAY-R4 (review of LAY-S4): each writer of the user's state asks userStateRefusal before it writes; provision-vm after its dry run", () => {
  const ops = fileURLToPath(new URL("..", import.meta.url));
  const source = (name) => readFileSync(join(ops, name), "utf8");
  // provision-vm: a real run needs libvirt and a VM to get that far, so its order is read from the source.
  const provision = source("provision-vm.mjs");
  const dryReturn = provision.indexOf("if (commandLine.dryRun) return 0;");
  const asked = provision.indexOf("userStateRefusal(loaded.config)");
  const written = provision.indexOf("mkdirSync(dirname(logFile)");
  assert.ok(dryReturn > 0 && asked > dryReturn && written > asked, "provision-vm: dry run, then the refusal, then the log");
  // nbs ui: the run file's folder is made only once the refusal is asked.
  const ui = source("lib/ui-server.mjs");
  const run = ui.slice(ui.indexOf("const run = async"));
  assert.ok(run.indexOf("userStateRefusal(server.config)") > 0 && run.indexOf("userStateRefusal(server.config)") < run.indexOf("mkdirSync(server.runs"), "nbs ui: refused before its run file");
});

test("LAY-R8 (LAY-S5a, LAY-D8): the move records the old root in nbs-instance/state/moved-from.json; none in the old layout", () => {
  assert.equal(movedFromRecord({ root: "/home/me/work", layout: "split" }), "/home/me/work/nbs-instance/state/moved-from.json");
  assert.equal(movedFromRecord({ root: "/srv/nbs" }), null);
});
