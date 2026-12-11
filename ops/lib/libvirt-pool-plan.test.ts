import { test } from "node:test";
import assert from "node:assert/strict";
import { describeAction } from "./plan.mjs";
import type { Plan } from "./libvirt-pool-plan.ts";
import { parsePoolArgs, parsePoolInfo, planLibvirtPool, poolFolder, poolInfoError, poolScriptRefusal } from "./libvirt-pool-plan.ts";

const missing = { virsh: true, libvirtGroup: true, pool: { exists: false }, folder: { exists: false } };
const types = (plan: Plan) => plan.actions.map((action) => action.type);
const pool = (fields: Record<string, unknown>) => ({ exists: true, state: "running", persistent: true, autostart: true, target: "/var/lib/libvirt/images/nbs-scald", ...fields });

test("HOST-R14: a missing pool gets its own folder in libvirt's images folder, writable by group libvirt", () => {
  assert.equal(poolFolder("scald"), "/var/lib/libvirt/images/nbs-scald");
  const plan = planLibvirtPool("scald", missing);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["createDir", "definePool", "startPool", "autostartPool"]);
  assert.deepEqual(plan.actions[0], { type: "createDir", path: "/var/lib/libvirt/images/nbs-scald", kind: "dir", owner: "root", group: "libvirt", mode: 0o2775 });
  assert.deepEqual(plan.actions[1], { type: "definePool", name: "scald", target: "/var/lib/libvirt/images/nbs-scald" });
});

test("HOST-R14: a pool in place, running and started at boot, plans nothing (idempotent)", () => {
  assert.deepEqual(planLibvirtPool("scald", { ...missing, pool: pool({}) }), { stops: [], actions: [], notes: [] });
});

test("HOST-R14: an existing pool is never redefined: only started, or set to start at boot", () => {
  assert.deepEqual(types(planLibvirtPool("scald", { ...missing, pool: pool({ state: "inactive" }) })), ["startPool"]);
  assert.deepEqual(types(planLibvirtPool("scald", { ...missing, pool: pool({ autostart: false }) })), ["autostartPool"]);
  assert.deepEqual(types(planLibvirtPool("scald", { ...missing, pool: pool({ state: "inactive", autostart: false }) })), ["startPool", "autostartPool"]);
});

test("HOST-R14: a pool in another state, or transient, stops (starting it would fail every run); one at another folder is named", () => {
  for (const state of ["building", "degraded", "inaccessible", null]) {
    const plan = planLibvirtPool("scald", { ...missing, pool: pool({ state }) });
    assert.deepEqual(plan.actions, [], String(state));
    assert.match(plan.stops.join("\n"), /virsh pool-info scald/);
  }
  assert.match(planLibvirtPool("scald", { ...missing, pool: pool({ persistent: false }) }).stops.join("\n"), /transient/);
  const elsewhere = planLibvirtPool("scald", { ...missing, pool: pool({ target: "/var/lib/libvirt/images" }) });
  assert.deepEqual(elsewhere.actions, []);
  assert.match(elsewhere.notes.join("\n"), /scald already exists at \/var\/lib\/libvirt\/images, not .*nbs-scald.*another pool name/);
  // Its folder unread: said, never silent.
  const unread = planLibvirtPool("scald", { ...missing, pool: pool({ target: null, targetError: "access denied" }) });
  assert.deepEqual(unread.actions, []);
  assert.match(unread.notes.join("\n"), /scald: its folder can't be read \(access denied\).*virsh pool-dumpxml scald/);
});

test("HOST-R14: a folder already there is used only when it is the one this step makes; anything else stops", () => {
  const ours = { exists: true, isDir: true, isSymlink: false, owner: "root", group: "libvirt", mode: 0o2775 };
  assert.deepEqual(types(planLibvirtPool("scald", { ...missing, folder: ours })), ["definePool", "startPool", "autostartPool"]);
  for (const folder of [{ ...ours, isDir: false }, { ...ours, isSymlink: true }, { ...ours, owner: "agent" }, { ...ours, group: "users" }, { ...ours, mode: 0o777 }]) {
    const plan = planLibvirtPool("scald", { ...missing, folder });
    assert.deepEqual(plan.actions, [], JSON.stringify(folder));
    assert.match(plan.stops.join("\n"), /nbs-scald/);
  }
});

test("HOST-R14: without libvirt yet (a fresh host before its packages), a note: the pool waits for the next run", () => {
  const plan = planLibvirtPool("scald", { virsh: false, libvirtGroup: false, pool: null, folder: { exists: false } });
  assert.deepEqual(plan.actions, []);
  assert.deepEqual(plan.stops, []);
  assert.match(plan.notes.join("\n"), /libvirt.*run .*again/);
});

test("HOST-R14: what can't be read stops, never taken as missing", () => {
  assert.match(planLibvirtPool("scald", { ...missing, pool: { error: "failed to connect to the hypervisor" } }).stops.join("\n"), /failed to connect/);
  // Without root (a dry run before the user is in group libvirt), libvirt's state out of reach is a note.
  const unrooted = planLibvirtPool("scald", { ...missing, root: false, dryRun: true, pool: { error: "access denied" } });
  assert.deepEqual([unrooted.stops, unrooted.actions], [[], []]);
  assert.match(unrooted.notes.join("\n"), /scald can't be read: access denied.*sudo/);
  // Not a dry run: nothing would be checked, so it stops even without root.
  assert.match(planLibvirtPool("scald", { ...missing, root: false, dryRun: false, pool: { error: "access denied" } }).stops.join("\n"), /access denied/);
  assert.match(planLibvirtPool("scald", { ...missing, libvirtGroup: false }).stops.join("\n"), /group libvirt/);
  const unreadable = planLibvirtPool("scald", { ...missing, folder: { error: "EACCES" } });
  assert.deepEqual(unreadable.actions, []);
  assert.match(unreadable.stops.join("\n"), /nbs-scald.*EACCES/);
});

test("HOST-R14: pool-info's state and autostart", () => {
  const info = "Name:           scald\nUUID:           x\nState:          running\nPersistent:     yes\nAutostart:      no\n";
  assert.deepEqual(parsePoolInfo(info), { exists: true, state: "running", persistent: true, autostart: false });
  assert.deepEqual(parsePoolInfo(info.replace("running", "inactive").replace("Persistent:     yes", "Persistent:     no").replace("Autostart:      no", "Autostart:      yes")), { exists: true, state: "inactive", persistent: false, autostart: true });
  assert.equal(parsePoolInfo("Name: scald\n").state, null);
});

test("HOST-R14: a failed pool-info means missing only on libvirt's not-found error", () => {
  assert.deepEqual(poolInfoError("error: failed to get pool 'scald'\nerror: Storage pool not found: no storage pool with matching name 'scald'\n"), { exists: false });
  for (const cause of ["error: access denied: 'pool-lookup-by-name' denied", "error: this function is not supported by the connection driver: virStoragePoolLookupByName", "error: failed to connect to the hypervisor"]) {
    assert.deepEqual(poolInfoError(`error: failed to get pool 'scald'\n${cause}\n`), { error: cause }, cause);
  }
});

test("HOST-R14: every action is described with the virsh command it runs", () => {
  const plan = planLibvirtPool("scald", missing);
  assert.match(describeAction(plan.actions[1]), /virsh pool-define-as scald dir --target \/var\/lib\/libvirt\/images\/nbs-scald/);
  assert.match(describeAction(plan.actions[2]), /virsh pool-start scald/);
  assert.match(describeAction(plan.actions[3]), /virsh pool-autostart scald/);
});

test("HOST-R14: ops/libvirt-pool.mjs takes --host, --pool and --dry-run; a pool name is letters, digits, dashes", () => {
  assert.deepEqual(parsePoolArgs(["--dry-run", "--pool", "ws-shop"]), { ok: true, host: undefined, pool: "ws-shop", dryRun: true, help: false });
  assert.deepEqual(parsePoolArgs(["--host", "box"]), { ok: true, host: "box", pool: undefined, dryRun: false, help: false });
  assert.equal((parsePoolArgs(["--help"]) as { help: boolean }).help, true);
  for (const bad of [["--pool", "../x"], ["--pool", "a b"], ["--pool", "-x"], ["extra"], ["--force"]]) assert.equal(parsePoolArgs(bad).ok, false, bad.join(" "));
});

test("HOST-R14: the configured pool's name is checked too before anything", () => {
  assert.match(planLibvirtPool("../etc", missing).stops.join("\n"), /pool name/);
});

test("WS-D13, WS-S4 (review): with layout split the pool step alone refuses: the instance's pool is install-host's (vms/, the chain checked)", () => {
  assert.match(poolScriptRefusal({ root: "/home/me/work", layout: "split", libvirtPool: "nbs" }) as string, /split layout.*install-host/);
  assert.equal(poolScriptRefusal({ root: "/srv/nbs", libvirtPool: "scald" }), null, "without the setting, as before");
});
