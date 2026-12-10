// Integration test of the move of the user's run logs into nbs-instance/state/ (spec docs/specs/LAY-layout.md, LAY-R6,
// LAY-R8, LAY-S5a): real renames and the old root's record, on a scratch home and a scratch factory root.
// Prerequisite: none (runs as the current user). Changes nothing outside its scratch folder.
// Run: node --test ops/lib/user-state-move.integration.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { accessSync, constants, existsSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { movedFromRecord } from "./layout.mjs";
import { planUserStateMoves } from "./user-state-move.ts";
import { applyUserStateAction, observeUserState } from "./user-state-move-io.ts";

// Prerequisite of the cross-filesystem case: /dev/shm writable, another filesystem than the temp folder (else skipped).
const shmUsable = (() => {
  try {
    accessSync("/dev/shm", constants.W_OK);
    return statSync("/dev/shm").dev !== statSync(tmpdir()).dev;
  } catch {
    return false;
  }
})();
const scratch = mkdtempSync(join(tmpdir(), "nbs-user-state-move-"));
const shm = shmUsable ? mkdtempSync("/dev/shm/nbs-user-state-move-") : null;
after(() => {
  rmSync(scratch, { recursive: true, force: true });
  if (shm) rmSync(shm, { recursive: true, force: true });
});

test("LAY-R8: the old run logs are renamed into nbs-instance/state/, nbs-instance/state/ made private, the old root recorded; a second run plans nothing", async () => {
  const home = join(scratch, "home");
  const root = join(scratch, "new");
  mkdirSync(join(root, "nbs-instance"), { recursive: true });
  mkdirSync(join(home, ".local", "state", "nbs", "ui-runs"), { recursive: true });
  writeFileSync(join(home, ".local", "state", "nbs", "ui-runs", "2026-12-08T080000Z-up.log"), "a run log\n");
  const config = { hostName: "box", root, layout: "split", projects: [] };
  const plan = planUserStateMoves(config, {}, home, observeUserState(config, {}, home, "/srv/nbs"));
  assert.deepEqual(plan.stops, []);
  for (const action of plan.actions) await applyUserStateAction(action);
  const state = join(root, "nbs-instance", "state");
  assert.equal(statSync(state).mode & 0o777, 0o700);
  assert.equal(readFileSync(join(state, "ui-runs", "2026-12-08T080000Z-up.log"), "utf8"), "a run log\n");
  assert.equal(existsSync(join(home, ".local", "state", "nbs", "ui-runs")), false, "renamed, not copied");
  assert.equal(JSON.parse(readFileSync(movedFromRecord(config) as string, "utf8")).from, "/srv/nbs");
  const again = planUserStateMoves(config, {}, home, observeUserState(config, {}, home, "/srv/nbs"));
  assert.deepEqual(again.stops, []);
  assert.deepEqual(again.actions, []);
});

test("LAY-R8 (review of the LAY-S5a tests, m2): across filesystems a copy, its check and a rename; the old copy left and named; a second run counts it done", { skip: !shmUsable && "no tmpfs at /dev/shm" }, async () => {
  const home = join(scratch, "home-cross");
  const root = join(shm as string, "new");
  mkdirSync(join(root, "nbs-instance"), { recursive: true });
  const oldRuns = join(home, ".local", "state", "nbs", "ui-runs");
  mkdirSync(oldRuns, { recursive: true });
  writeFileSync(join(oldRuns, "2026-12-08T080000Z-up.log"), "a run log\n", { mode: 0o600 });
  const config = { hostName: "box", root, layout: "split", projects: [] };
  const plan = planUserStateMoves(config, {}, home, observeUserState(config, {}, home, "/srv/nbs"));
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.filter((action) => ["copyTree", "checkCopy", "renamePath"].includes(action.type as string)).map((action) => action.type), ["copyTree", "checkCopy", "renamePath"]);
  assert.match(plan.notes.join("\n"), new RegExp(`${oldRuns} is left .*remove it yourself`));
  for (const action of plan.actions) await applyUserStateAction(action);
  const moved = join(root, "nbs-instance", "state", "ui-runs", "2026-12-08T080000Z-up.log");
  assert.equal(readFileSync(moved, "utf8"), "a run log\n");
  assert.equal(statSync(moved).mode & 0o777, 0o600, "modes kept");
  assert.equal(readFileSync(join(oldRuns, "2026-12-08T080000Z-up.log"), "utf8"), "a run log\n", "the old copy left");
  assert.equal(existsSync(join(root, "nbs-instance", "state", "ui-runs.nbs-new")), false);
  const again = planUserStateMoves(config, {}, home, observeUserState(config, {}, home, "/srv/nbs"));
  assert.deepEqual(again.stops, []);
  assert.deepEqual(again.actions, []);
  assert.match(again.notes.join("\n"), /already (matches|moved)/);
});

// Review of LAY-S5a, m5: a write cut short leaves moved-from.json.nbs-write-<pid>.tmp: the next write removes such files
// (that exact pattern, in that folder, nothing else).
test("LAY-D8 (review m5): the record's next write removes a leftover moved-from.json.nbs-write-<pid>.tmp, and nothing else", async () => {
  const folder = join(scratch, "leftover-tmp");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "moved-from.json.nbs-write-4242.tmp"), "half");
  writeFileSync(join(folder, "moved-from.json.nbs-write-x.tmp"), "not ours");
  writeFileSync(join(folder, "other.nbs-write-4242.tmp"), "not ours");
  await applyUserStateAction({ type: "writeUserFile", path: join(folder, "moved-from.json"), content: "{}\n" });
  assert.deepEqual(readdirSync(folder).sort(), ["moved-from.json", "moved-from.json.nbs-write-x.tmp", "other.nbs-write-4242.tmp"]);
});

// Review of LAY-S5a, m1: on the old layout there is nothing to observe (no instance folder): no error.
test("LAY-R8 (review m1): observeUserState on the old layout observes nothing and throws nothing", () => {
  assert.doesNotThrow(() => observeUserState({ root: join(scratch, "old-layout") }, {}, join(scratch, "home-old"), "/srv/nbs"));
});
