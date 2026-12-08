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
