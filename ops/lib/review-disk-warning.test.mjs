// HRLY-D12: which of the disk warnings a project's review report opens with: the shared disks' and its own logs', in the
// words nbs start and the interface's home page use.
import { test } from "node:test";
import assert from "node:assert/strict";
import { diskWarnings, projectDiskWarnings } from "./disk-warning.mjs";

const GIB = 2 ** 30;
const NOW = new Date("2026-12-09T14:00:00Z");
const entry = (what, freeGiB, where = { path: `/srv/nbs/${what}` }) => ({ what, ...where, totalBytes: 1000 * GIB, usedBytes: (1000 - freeGiB) * GIB, freeBytes: freeGiB * GIB });
const record = (disks, at = "2026-12-09T13:30:00.000Z") => ({ at, disks });
const warningsOf = (project, found) => projectDiskWarnings({}, project, { read: () => found, now: NOW });

test("HRLY-D12: a project's report gets the warnings of the shared disks and of its own logs, never another project's", () => {
  const state = entry("state", 4);
  const shop = entry("logs of shop", 6);
  const pool = entry("pool default", 3, { pool: "default" });
  // shop-api: a name that starts with the other's.
  const found = record([state, shop, { what: "logs of shop-api", path: "/x", error: "not read: a link" }, pool]);
  assert.deepEqual(warningsOf("shop", found), diskWarnings(record([state, shop, pool]), NOW));
  assert.equal(warningsOf("shop", found).length, 3);
  assert.equal(warningsOf("blog", found).length, 2, "the shared ones only");
});

test("HRLY-D12: a record that is missing, unreadable or old is a warning in every project's report; room everywhere is none", () => {
  for (const found of [null, { error: "not JSON" }, record([entry("state", 500)], "2026-12-09T09:30:00.000Z")]) {
    assert.deepEqual(warningsOf("shop", found), diskWarnings(found, NOW));
    assert.equal(warningsOf("shop", found).length, 1);
  }
  assert.deepEqual(warningsOf("shop", record([entry("state", 500), entry("logs of shop", 500)])), []);
});

test("HRLY-D12: a read that throws is a warning, never a report that isn't written", () => {
  const read = () => {
    throw new Error("EACCES: permission denied");
  };
  assert.deepEqual(projectDiskWarnings({}, "shop", { read, now: NOW }), ["disk use can't be read: EACCES: permission denied"]);
});
