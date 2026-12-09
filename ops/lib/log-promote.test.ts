// Unit tests of the promotion's decisions (spec docs/specs/LOGS-log-retrieval.md, LOGS-S2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { addCounts, countsLine, emptyCounts, needsPrefixCheck, promotionOf, stagingOrder } from "./log-promote.ts";
import type { Entry } from "./log-promote.ts";
import { incomingPaths } from "./layout.mjs";
import { runStamp } from "./plan.mjs";

const absent: Entry = { kind: "absent" };
const dir: Entry = { kind: "dir" };
const other: Entry = { kind: "other" };
const file = (size: number): Entry => ({ kind: "file", size });

test("LOGS-R1: nothing in the archive: the staged file is new, no bytes compared", () => {
  assert.equal(needsPrefixCheck(absent, file(10)), false);
  assert.equal(promotionOf(absent, file(10), null), "new");
});

test("LOGS-R1, D2: the same length and the same bytes: identical (only the time is set)", () => {
  assert.equal(needsPrefixCheck(file(10), file(10)), true);
  assert.equal(promotionOf(file(10), file(10), true), "identical");
  assert.equal(promotionOf(file(0), file(0), true), "identical");
});

test("LOGS-D5: the archive copy is a byte prefix of a longer staged copy: grown", () => {
  assert.equal(needsPrefixCheck(file(10), file(25)), true);
  assert.equal(promotionOf(file(10), file(25), true), "grown");
  assert.equal(promotionOf(file(0), file(25), true), "grown", "an empty archive file is a prefix of anything");
});

test("LOGS-R2, D2: any other change of a file is a rewrite: shorter, same length with other bytes, longer with another start", () => {
  assert.equal(needsPrefixCheck(file(25), file(10)), false, "a shorter staged copy can't hold the archive's bytes");
  assert.equal(promotionOf(file(25), file(10), null), "rewritten");
  assert.equal(promotionOf(file(10), file(10), false), "rewritten");
  assert.equal(promotionOf(file(10), file(25), false), "rewritten");
});

test("LOGS-R2: an entry that changed type is a rewrite; folders are walked", () => {
  assert.equal(needsPrefixCheck(dir, file(10)), false);
  assert.equal(needsPrefixCheck(file(10), dir), false);
  assert.equal(promotionOf(dir, file(10), null), "rewritten", "a folder became a file");
  assert.equal(promotionOf(file(10), dir, null), "rewritten", "a file became a folder");
  assert.equal(promotionOf(dir, dir, null), "descend");
  assert.equal(promotionOf(absent, dir, null), "descend");
});

test("LOGS-R7: a link, device, socket or FIFO on either side is refused, whatever the other side", () => {
  for (const archive of [absent, dir, file(3), other]) assert.equal(promotionOf(archive, other, null), "refuse", `staged other over ${archive.kind}`);
  for (const staged of [dir, file(3)]) {
    assert.equal(needsPrefixCheck(other, staged), false);
    assert.equal(promotionOf(other, staged, null), "refuse", `${staged.kind} over an archive link`);
  }
});

test("LOGS-R5: staging folders are promoted oldest first; names that aren't a pass's stamp are not staging folders", () => {
  const names = ["20261209T140000Z", ".replaced", "20261208T230000Z", "20261209T090000Z", "notes", "20261209T090000Z.tmp", "2026-12-09"];
  assert.deepEqual(stagingOrder(names), ["20261208T230000Z", "20261209T090000Z", "20261209T140000Z"]);
  assert.deepEqual(stagingOrder([]), []);
  // A pass names its staging folder with runStamp, to the second (review of LOGS-S3: a minute stamp was expected).
  const stamp = runStamp(new Date("2026-12-09T14:00:05Z"));
  assert.deepEqual(stagingOrder([stamp, "20261209T1400Z"]), [stamp], "the pass's own stamp; a minute stamp is not one");
  assert.deepEqual(names[0], "20261209T140000Z", "the input is left as it was");
});

test("LOGS-R10: counts add up, the inputs untouched", () => {
  const a = { ...emptyCounts(), new: 1, grown: 2, grownBytes: 30, leftStaged: ["claude/a"] };
  const b = { ...emptyCounts(), identical: 4, rewritten: 1, rewrittenBytes: 7, leftStaged: ["agent-workflow/b"] };
  assert.deepEqual(addCounts(a, b), { new: 1, identical: 4, grown: 2, grownBytes: 30, rewritten: 1, rewrittenBytes: 7, leftStaged: ["claude/a", "agent-workflow/b"] });
  assert.deepEqual(a.leftStaged, ["claude/a"]);
});

test("LOGS-R4, R8, D5: the destination's staging folder, lock and set-aside folder", () => {
  assert.deepEqual(incomingPaths("/srv/nbs/archive/shop"), {
    incoming: "/srv/nbs/archive/shop/incoming",
    lock: "/srv/nbs/archive/shop/incoming.lock",
    replaced: "/srv/nbs/archive/shop/incoming/.replaced",
  });
});

test("LOGS-R10: one module's counts as one journal line: files and bytes per outcome, and how many were left staged", () => {
  assert.equal(countsLine(emptyCounts()), "0 new, 0 grown (0 bytes added), 0 identical, 0 moved to history (0 bytes), 0 left staged");
  const counts = { new: 2, identical: 5, grown: 1, grownBytes: 340, rewritten: 1, rewrittenBytes: 12, leftStaged: ["a", "b"] };
  assert.equal(countsLine(counts), "2 new, 1 grown (340 bytes added), 5 identical, 1 moved to history (12 bytes), 2 left staged");
});
