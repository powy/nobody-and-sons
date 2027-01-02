import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Action, TargetPlan } from "./prune-plan.ts";
import { TARGETS, composePrune, forbiddenFolders, needsPoolLock, oldRootGuard, parsePruneArgs, pruneReport, refusedReport, stateFolder } from "./prune-plan.ts";

const GiB = 2 ** 30;
const removal = (stamp: string, bytes: number, dir = "/vm") => ({ type: "removeImageFiles", stamp, paths: [`${dir}/nbs-base-${stamp}.json`, `${dir}/nbs-base-${stamp}.qcow2`], bytes });
const imagesPlan = (actions: Array<Action & { bytes: number }>, notes: string[] = []): TargetPlan => ({ stops: [], actions: actions.length ? [...actions, { type: "refreshPool", pool: "default" }] : [], notes, freedBytes: actions.reduce((sum, action) => sum + action.bytes, 0) });
const result = (plan: TargetPlan, extra = {}) => ({ target: "base-images", plan, allowedDirs: ["/vm"], forbiddenDirs: ["/srv/nbs", "/home/me/.agent-workflow"], ...extra });

test("PRN-R2: the command line: --dry-run, --host, and --only with the known targets", () => {
  assert.deepEqual(TARGETS, ["base-images", "ui-runs", "removed-vms"]);
  assert.deepEqual(parsePruneArgs(["--dry-run"]), { ok: true, host: undefined, dryRun: true, only: ["base-images", "ui-runs", "removed-vms"], help: false });
  assert.deepEqual((parsePruneArgs(["--only", "ui-runs"]) as { only: string[] }).only, ["ui-runs"]);
  assert.deepEqual(parsePruneArgs(["--host", "box", "--only", "base-images"]), { ok: true, host: "box", dryRun: false, only: ["base-images"], help: false });
  const unknown = parsePruneArgs(["--only", "everything"]);
  assert.equal(unknown.ok, false);
  assert.match((unknown as { error: string }).error, /unknown target everything: base-images, ui-runs, removed-vms/);
  assert.equal(parsePruneArgs(["--force"]).ok, false);
});

test("PRN-R2: each target's notes are named after it, and the total freed is given", () => {
  const plan = composePrune([result(imagesPlan([removal("20261204T1346Z", 6 * GiB)], ["kept nbs-base-20261206T0111Z.qcow2: newest"]))]);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["removeImageFiles", "refreshPool"]);
  assert.match(plan.notes.join("\n"), /base-images: kept nbs-base-20261206T0111Z\.qcow2: newest/);
  assert.match(plan.notes.join("\n"), /in total, pruning frees about 6\.0 GiB/);
  assert.equal(plan.freedBytes, 6 * GiB);
  assert.deepEqual(plan.failed, []);
});

test("PRN-R2: a target that cannot be read safely is not pruned, says why, and fails the run; the others go on", () => {
  const unreadable = { stops: ["cannot read the backing file of /vm/nbs-shop.qcow2 (Permission denied): nothing is pruned on a guess"], actions: [], notes: [], freedBytes: 0 };
  const plan = composePrune([result(unreadable), result(imagesPlan([removal("20261204T1346Z", GiB, "/other")]), { target: "other-pool", allowedDirs: ["/other"] })]);
  assert.deepEqual(plan.stops, [], "one target's problem never stops the others");
  assert.deepEqual(plan.failed, ["base-images"]);
  assert.match(plan.notes.join("\n"), /base-images: not pruned: cannot read the backing file of \/vm\/nbs-shop\.qcow2/);
  assert.equal((plan.actions[0].paths as string[])[0], "/other/nbs-base-20261204T1346Z.json");
});

test("PRN-R10: a removal outside the target's own folder is refused, whatever produced it", () => {
  const strays = [
    { ...removal("20261204T1346Z", GiB), paths: ["/vm/../etc/passwd"] },
    { ...removal("20261204T1346Z", GiB), paths: ["/vm/sub/nbs-base-20261204T1346Z.qcow2"] },
    { ...removal("20261204T1346Z", GiB), paths: ["/elsewhere/nbs-base-20261204T1346Z.qcow2"] },
    { ...removal("20261204T1346Z", GiB), paths: ["/vm"] },
    { ...removal("20261204T1346Z", GiB), paths: ["/vm2/nbs-base-20261204T1346Z.qcow2"] },
    { ...removal("20261204T1346Z", GiB), paths: ["nbs-base-20261204T1346Z.qcow2"] },
    { ...removal("20261204T1346Z", GiB), paths: ["vm/nbs-base-20261204T1346Z.qcow2"] },
  ];
  for (const stray of strays) {
    const plan = composePrune([result(imagesPlan([stray]))]);
    assert.deepEqual(plan.actions, [], stray.paths[0]);
    assert.deepEqual(plan.failed, ["base-images"]);
    assert.match(plan.notes.join("\n"), /refusing to remove .* outside \/vm/);
  }
});

test("PRN-R10: the factory's root itself is never removed, even as a direct child of a target's folder", () => {
  const plan = composePrune([result(imagesPlan([{ ...removal("20261204T1346Z", GiB, "/srv"), paths: ["/srv/nbs"] }]), { allowedDirs: ["/srv"] })]);
  assert.deepEqual(plan.actions, []);
  assert.deepEqual(plan.failed, ["base-images"]);
});

test("PRN-R10: a folder whose name merely starts like the root's is not inside it", () => {
  const plan = composePrune([result(imagesPlan([removal("20261204T1346Z", GiB, "/srv/nbs2/pool")]), { allowedDirs: ["/srv/nbs2/pool"] })]);
  assert.deepEqual(plan.failed, []);
  assert.equal(plan.actions.length, 2);
});

test("PRN-R10: the folders prune never touches come from the config and the home folder: the factory's root (its archive inside) and the personal logs", () => {
  assert.deepEqual(forbiddenFolders({ root: "/srv/nbs" }, "/home/me"), ["/srv/nbs", "/home/me/.agent-workflow"]);
});

test("PRN-R10: a target whose folder lies in the factory's root or the personal logs is refused whole", () => {
  for (const dir of ["/srv/nbs/pool", "/srv/nbs", "/home/me/.agent-workflow/logs"]) {
    const plan = composePrune([result(imagesPlan([removal("20261204T1346Z", GiB, dir)]), { allowedDirs: [dir] })]);
    assert.deepEqual(plan.actions, [], dir);
    assert.match(plan.notes.join("\n"), /base-images: not pruned: .* (inside|is) (\/srv\/nbs|\/home\/me\/\.agent-workflow)/);
  }
});

const disk = { path: "/vm", totalBytes: 40 * GiB, usedBytes: 18 * GiB, freeBytes: 20 * GiB };
const at = new Date("2026-12-07T01:00:00Z");

test("PRN-R7: a real run's report says per target what went, what stayed and why, the space freed, and each disk's use as df counts it", () => {
  const gone = removal("20261204T1346Z", 6 * GiB);
  const plan = imagesPlan([gone], ["kept nbs-base-20261206T0111Z.qcow2: newest"]);
  const report = pruneReport({ at, dryRun: false, results: [result(plan)], done: [gone], applyError: null, disks: [disk] });
  assert.deepEqual(report, {
    at: "2026-12-07T01:00:00.000Z",
    dryRun: false,
    failed: false,
    applyError: null,
    targets: {
      "base-images": {
        planned: [{ stamp: "20261204T1346Z", paths: ["/vm/nbs-base-20261204T1346Z.json", "/vm/nbs-base-20261204T1346Z.qcow2"], bytes: 6 * GiB }],
        removed: [{ stamp: "20261204T1346Z", paths: ["/vm/nbs-base-20261204T1346Z.json", "/vm/nbs-base-20261204T1346Z.qcow2"], bytes: 6 * GiB }],
        kept: ["kept nbs-base-20261206T0111Z.qcow2: newest"],
        plannedBytes: 6 * GiB,
        freedBytes: 6 * GiB,
        notPruned: [],
      },
    },
    plannedBytes: 6 * GiB,
    freedBytes: 6 * GiB,
    disks: [disk],
  });
});

test("PRN-R7: a dry run's report plans removals but frees nothing", () => {
  const plan = imagesPlan([removal("20261204T1346Z", 6 * GiB)]);
  const report = pruneReport({ at, dryRun: true, results: [result(plan)], done: [], applyError: null, disks: [] });
  assert.equal(report.dryRun, true);
  assert.equal(report.freedBytes, 0);
  assert.equal(report.plannedBytes, 6 * GiB);
  assert.deepEqual(report.targets["base-images"].removed, []);
  assert.equal(report.targets["base-images"].planned.length, 1);
});

test("PRN-R7: a partial apply reports only what actually went, and the run as failed", () => {
  const first = removal("20261204T1346Z", 6 * GiB);
  const second = removal("20261204T1442Z", 5 * GiB);
  const report = pruneReport({ at, dryRun: false, results: [result(imagesPlan([first, second]))], done: [first], applyError: "EACCES: permission denied", disks: [] });
  assert.equal(report.failed, true);
  assert.equal(report.applyError, "EACCES: permission denied");
  assert.deepEqual(report.targets["base-images"].removed.map((entry) => entry.stamp), ["20261204T1346Z"]);
  assert.equal(report.freedBytes, 6 * GiB);
});

test("PRN-R7: a target not pruned is named with why, and fails the run", () => {
  const unreadable = { stops: ["cannot list libvirt's VMs (x): nothing is pruned on a guess"], actions: [], notes: [], freedBytes: 0 };
  const report = pruneReport({ at, dryRun: true, results: [result(unreadable)], done: [], applyError: null, disks: [] });
  assert.equal(report.failed, true);
  assert.deepEqual(report.targets["base-images"].notPruned, ["cannot list libvirt's VMs (x): nothing is pruned on a guess"]);
});

test("PRN-R7: the report's folder is $XDG_STATE_HOME when it is absolute, else ~/.local/state, like the interface's run logs", () => {
  assert.equal(stateFolder({ XDG_STATE_HOME: "/data/state" }, "/home/me"), "/data/state");
  assert.equal(stateFolder({ XDG_STATE_HOME: "relative/state" }, "/home/me"), "/home/me/.local/state");
  assert.equal(stateFolder({}, "/home/me"), "/home/me/.local/state");
});

test("PRN-R7 (review M4): a real run refused before any target (the pool's lock held) still writes its report, as failed and why", () => {
  assert.deepEqual(refusedReport({ at, dryRun: false, reason: "the pool /vm is held by build-base-image (PID 7, since x)" }), {
    at: "2026-12-07T01:00:00.000Z",
    dryRun: false,
    failed: true,
    applyError: null,
    refused: "the pool /vm is held by build-base-image (PID 7, since x)",
    targets: {},
    plannedBytes: 0,
    freedBytes: 0,
    disks: [],
  });
});

test("PRN-R3, S2: a real run takes the pool's lock only when it prunes base images; the run logs need none", () => {
  assert.equal(needsPoolLock(["base-images", "ui-runs"]), true);
  assert.equal(needsPoolLock(["ui-runs"]), false);
  // PRN-S3: removed VMs are only read: no lock.
  assert.equal(needsPoolLock(["removed-vms"]), false);
  assert.equal(needsPoolLock(["ui-runs", "removed-vms"]), false);
});

const RUNS = "/home/me/.local/state/nbs/ui-runs";
const runLogs = (paths: string[], bytes = 2048) => ({
  target: "ui-runs",
  plan: { stops: [], actions: [{ type: "removeRunLogs", dir: RUNS, paths, bytes }], notes: ["kept 3 run logs: the 200 newest or younger than 30 days", "pruning frees about 2.0 KiB"], freedBytes: bytes },
  allowedDirs: [RUNS],
  forbiddenDirs: ["/srv/nbs", "/home/me/.agent-workflow"],
});

test("PRN-R5, R10: run logs are removed only inside the run logs' folder", () => {
  assert.deepEqual(composePrune([runLogs([`${RUNS}/a.log`])]).failed, []);
  const outside = composePrune([runLogs([`${RUNS}/a.log`, "/home/me/.ssh/id_ed25519"])]);
  assert.deepEqual(outside.failed, ["ui-runs"]);
  assert.deepEqual(outside.actions, []);
  assert.ok(outside.notes.some((note) => note.includes("ui-runs: not pruned: refusing to remove /home/me/.ssh/id_ed25519")));
});

test("PRN-R5, RMT-R8: the log of remote acts is never removed, even by a plan that names it", () => {
  const acts = "/home/me/.local/state/nbs/ui/audit.jsonl";
  const plan = composePrune([result({ stops: [], actions: [{ type: "removeRunLogs", paths: [acts], bytes: 1 }], notes: [], freedBytes: 1 }, { target: "ui-runs", allowedDirs: ["/home/me/.local/state/nbs/ui-runs"] })]);
  assert.deepEqual([plan.actions, plan.failed], [[], ["ui-runs"]]);
});

test("PRN-R7, S2: the report lists the run logs planned and removed, without a stamp", () => {
  const result = runLogs([`${RUNS}/a.log`, `${RUNS}/b.log`]);
  const report = pruneReport({ at, dryRun: false, results: [result], done: result.plan.actions, applyError: null, disks: [] });
  assert.deepEqual(report.targets["ui-runs"], {
    planned: [{ paths: [`${RUNS}/a.log`, `${RUNS}/b.log`], bytes: 2048 }],
    removed: [{ paths: [`${RUNS}/a.log`, `${RUNS}/b.log`], bytes: 2048 }],
    kept: ["kept 3 run logs: the 200 newest or younger than 30 days"],
    plannedBytes: 2048,
    freedBytes: 2048,
    notPruned: [],
  });
});

test("WS-S4: with the setting, prune never removes in the state folder, any project's workspace, nor the instance's sources/ and data/; the instance's pool stays prunable", () => {
  const moved = { root: "/home/me/work", layout: "split", projects: [{ name: "shop" }, { name: "blog" }] };
  const forbidden = forbiddenFolders(moved, "/home/me");
  for (const path of ["/home/me/work/exchange/state", "/home/me/work/projects/shop-ws", "/home/me/work/projects/blog-ws", "/home/me/work/nbs-instance/sources", "/home/me/work/nbs-instance/data", "/home/me/.agent-workflow"])
    assert.ok(forbidden.includes(path), path);
  const images = "/home/me/work/vms";
  assert.equal(forbidden.some((folder) => images === folder || images.startsWith(`${folder}/`)), false, "the pool prune works on is never under a forbidden folder");
});

test("LAY-R8 (LAY-S5a, LAY-D8): after the move, prune never removes in the old root (the raw logs' left copies), read from the move's record", () => {
  const moved = { root: "/home/me/work", layout: "split", projects: [{ name: "shop" }] };
  assert.ok(forbiddenFolders(moved, "/home/me", "/srv/nbs").includes("/srv/nbs"));
  assert.equal(forbiddenFolders(moved, "/home/me", null).includes("/srv/nbs"), false, "no record, no old root");
  assert.deepEqual(forbiddenFolders({ root: "/srv/nbs" }, "/home/me", null), ["/srv/nbs", "/home/me/.agent-workflow"], "the old layout, as before");
});

test("LAY-D8 (review of the LAY-S5a tests, m1): a record that exists but can't be read stops prune before any target (never fails open)", () => {
  assert.deepEqual(oldRootGuard(null), { ok: true, from: null }, "no record: no move yet");
  assert.deepEqual(oldRootGuard(`${JSON.stringify({ from: "/srv/nbs" })}\n`), { ok: true, from: "/srv/nbs" });
  for (const text of ["", "nope", "{}", JSON.stringify({ from: "relative" })]) {
    const guard = oldRootGuard(text);
    assert.equal(guard.ok, false, text);
    assert.match((guard as { reason: string }).reason, /moved-from\.json can't be read.*fix it or remove it/, text);
  }
  // ops/prune.mjs refuses on it and passes the old root on (a script without a seam: its source is checked).
  const source = readFileSync(fileURLToPath(new URL("../prune.mjs", import.meta.url)), "utf8");
  assert.match(source, /oldRootGuard\(/);
  assert.match(source, /forbiddenFolders\(config, homedir\(\), guard\.from\)/);
});

// Arbiter, round 3 (gap 2): one rule everywhere: a record without `moved` is a record (no move recorded), never unreadable.
test("LAY-D8, D9: prune reads a record without moved as the move's record: its old root forbidden", () => {
  assert.deepEqual(oldRootGuard(`${JSON.stringify({ from: "/srv/nbs" })}\n`), { ok: true, from: "/srv/nbs" });
  assert.equal(oldRootGuard(JSON.stringify({ from: "/srv/nbs", moved: "x" })).ok, false, "a moved that isn't a list: unreadable");
});
