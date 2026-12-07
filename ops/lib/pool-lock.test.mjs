import { test } from "node:test";
import assert from "node:assert/strict";
import { lockHolder, lockRecord } from "./pool-lock.mjs";

const probe = { bootId: "boot-a", startTimeOf: (pid) => (pid === 4242 ? "1000" : null) };
const lock = (fields) => JSON.stringify({ pid: 4242, bootId: "boot-a", start: "1000", what: "build-base-image", started: "2026-12-07T01:00:00.000Z", ...fields });

test("PRN-R3 (review): a lock is held only by a live run of this boot, with the start time it recorded", () => {
  assert.deepEqual(lockHolder(lock({}), probe), { pid: 4242, what: "build-base-image", started: "2026-12-07T01:00:00.000Z" });
  assert.equal(lockHolder(lock({ bootId: "boot-b" }), probe), null, "another boot");
  assert.equal(lockHolder(lock({ start: "999" }), probe), null, "the PID was reused");
  assert.equal(lockHolder(lock({ pid: 7 }), probe), null, "the process is gone");
  assert.equal(lockHolder(lock({ pid: 0 }), probe), null);
  assert.equal(lockHolder(lock({ start: undefined }), probe), null);
  assert.equal(lockHolder("{not json", probe), null);
  assert.equal(lockHolder(null, probe), null);
});

test("PRN-R3 (review M1): a run that cannot read its own boot or start time refuses to lock rather than write a lock nobody can check", () => {
  const now = new Date("2026-12-07T01:00:00Z");
  assert.deepEqual(lockRecord({ bootId: "boot-a", pid: 4242, start: "1000", what: "prune", now }), {
    ok: true,
    text: JSON.stringify({ bootId: "boot-a", pid: 4242, start: "1000", what: "prune", started: "2026-12-07T01:00:00.000Z" }),
  });
  assert.match(lockRecord({ bootId: "unknown", pid: 4242, start: "1000", what: "prune", now }).error, /cannot read this boot's identity/);
  assert.match(lockRecord({ bootId: "boot-a", pid: 4242, start: null, what: "prune", now }).error, /cannot read this process's start time/);
});
