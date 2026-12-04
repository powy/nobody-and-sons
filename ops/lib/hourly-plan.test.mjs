import { test } from "node:test";
import assert from "node:assert/strict";
import { LOCK_FILE, lockHolder, parseHourlyArgs, userRefusal } from "./hourly-plan.mjs";

test("HRLY-R1: the command line: --host and --dry-run, nothing else", () => {
  assert.deepEqual(parseHourlyArgs([]), { ok: true, host: undefined, dryRun: false });
  assert.deepEqual(parseHourlyArgs(["--dry-run", "--host", "box"]), { ok: true, host: "box", dryRun: true });
  assert.equal(parseHourlyArgs(["--force"]).ok, false);
  assert.equal(parseHourlyArgs(["extra"]).ok, false);
});

test("HRLY-R1: only factory runs a pass; anyone else is told how", () => {
  assert.equal(userRefusal("factory"), null);
  assert.match(userRefusal("agent"), /sudo -u factory/);
  assert.match(userRefusal("root"), /sudo -u factory/);
});

test("HRLY-R2: the lock file lives in the factory's root folder", () => {
  assert.equal(LOCK_FILE, "hourly.lock");
});

const lock = (fields) => JSON.stringify({ bootId: "boot-1", pid: 4242, start: "s4242", started: "2026-12-04T14:00:00Z", ...fields });
const probe = (alive) => ({ bootId: "boot-1", startTimeOf: (pid) => alive[pid] ?? null });

test("HRLY-R2, HRLY-D3: a lock held by a pass still running as recorded is live", () => {
  assert.deepEqual(lockHolder(lock({}), probe({ 4242: "s4242" })), { pid: 4242, started: "2026-12-04T14:00:00Z" });
});

test("HRLY-R2, HRLY-D3: a lock from another boot, or a PID now another process, or gone, is stale", () => {
  assert.equal(lockHolder(lock({ bootId: "boot-0" }), probe({ 4242: "s4242" })), null);
  assert.equal(lockHolder(lock({}), probe({ 4242: "later" })), null);
  assert.equal(lockHolder(lock({}), probe({})), null);
});

test("HRLY-R2: a lock that isn't one is stale", () => {
  for (const text of [null, "", "{", JSON.stringify({}), lock({ pid: 1 }), lock({ pid: "4242" }), lock({ start: null })]) {
    assert.equal(lockHolder(text, probe({ 4242: "s4242", 1: "s1" })), null, String(text));
  }
});
