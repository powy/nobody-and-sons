import { test } from "node:test";
import assert from "node:assert/strict";
import { isSameProcess, parseProcStat } from "./process.mjs";

const stat = (name, state = "S", pgrp = 4242, start = "987654") =>
  `4242 (${name}) ${state} 1 ${pgrp} 4242 0 -1 4194560 100 0 0 0 1 2 0 0 20 0 1 0 ${start} 1000 200 18446744073709551615`;

test("DIR-R11: /proc/<pid>/stat read past the command name, whatever it holds", () => {
  assert.deepEqual(parseProcStat(stat("claude")), { state: "S", pgrp: 4242, startTicks: "987654" });
  assert.deepEqual(parseProcStat(stat("a) b (c")), { state: "S", pgrp: 4242, startTicks: "987654" });
  assert.equal(parseProcStat("garbage"), null);
  assert.equal(parseProcStat("1 (x) S 1"), null);
});

test("DIR-R11: a session is its process only with the same boot and start time, and not a zombie", () => {
  const attempt = { pid: 4242, startTicks: "987654", bootId: "boot-1" };
  assert.equal(isSameProcess(attempt, parseProcStat(stat("claude")), "boot-1"), true);
  assert.equal(isSameProcess(attempt, parseProcStat(stat("claude", "S", 4242, "111")), "boot-1"), false, "a reused pid");
  assert.equal(isSameProcess(attempt, parseProcStat(stat("claude")), "boot-2"), false, "after a reboot");
  assert.equal(isSameProcess(attempt, parseProcStat(stat("claude", "Z")), "boot-1"), false, "a zombie");
  assert.equal(isSameProcess(attempt, null, "boot-1"), false, "gone");
  assert.equal(isSameProcess({ pid: 4242 }, parseProcStat(stat("claude")), "boot-1"), false, "an attempt without identity is never alive");
});

// DIR-S2b (from S2a's review): a session whose leader exited while its group lives on.
test("DIR-S2b: a session runs while its leader is the same process, or, the leader gone, while its group lives on the same boot", async () => {
  const { sessionRunning } = await import("./process.mjs");
  const attempt = { pid: 4242, startTicks: "987654", bootId: "boot-1" };
  const same = parseProcStat(stat("claude"));
  const reused = parseProcStat(stat("claude", "S", 4242, "111"));
  const zombie = parseProcStat(stat("claude", "Z"));
  assert.equal(sessionRunning(attempt, { leader: same, groupAlive: false, bootId: "boot-1" }), true);
  assert.equal(sessionRunning(attempt, { leader: null, groupAlive: true, bootId: "boot-1" }), true, "leader gone, group alive");
  assert.equal(sessionRunning(attempt, { leader: zombie, groupAlive: true, bootId: "boot-1" }), true, "leader a zombie, group alive");
  assert.equal(sessionRunning(attempt, { leader: null, groupAlive: false, bootId: "boot-1" }), false);
  assert.equal(sessionRunning(attempt, { leader: reused, groupAlive: true, bootId: "boot-1" }), false, "the pid is another process's: never ours");
  assert.equal(sessionRunning(attempt, { leader: null, groupAlive: true, bootId: "boot-2" }), false, "another boot");
  assert.equal(sessionRunning({ pid: 4242 }, { leader: null, groupAlive: true, bootId: "boot-1" }), false, "no identity, never running");
});
