// Integration test of the removed-vms target's folder side (spec docs/specs/PRN-pruning.md, PRN-S3, R6): observePoolFiles
// on a scratch pool folder. Prerequisite: none (no libvirt: the domains' side is read by observeRemovedVms through virsh,
// exercised on the test host). Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { observePoolFiles } from "./image-pool.mjs";

let pool;

before(() => {
  pool = mkdtempSync(join(tmpdir(), "nbs-removed-"));
  writeFileSync(join(pool, "nbs-old.qcow2"), "x".repeat(10000));
  mkdirSync(join(pool, "nbs-old.seed"));
  writeFileSync(join(pool, "nbs-old.seed", "user-data"), "y".repeat(5000));
  writeFileSync(join(pool, "nbs-old.seed", "meta-data"), "z");
  const old = new Date("2026-11-01T00:00:00Z");
  utimesSync(join(pool, "nbs-old.qcow2"), old, old);
});

after(() => rmSync(pool, { recursive: true, force: true }));

test("PRN-R6: each entry of the pool folder has its size on disk and its last change; a seed folder is one entry with its files", () => {
  const { poolPath, entries } = observePoolFiles(pool);
  assert.equal(poolPath.endsWith(pool.split("/").at(-1)), true);
  assert.deepEqual(entries.map((entry) => entry.name), ["nbs-old.qcow2", "nbs-old.seed"]);
  const [disk, seed] = entries;
  assert.equal(disk.mtimeMs, new Date("2026-11-01T00:00:00Z").getTime());
  assert.ok(disk.bytes >= 10000, "the disk's blocks");
  assert.ok(seed.bytes >= 5000, "the seed folder counts its files");
  assert.equal(typeof seed.mtimeMs, "number");
});
