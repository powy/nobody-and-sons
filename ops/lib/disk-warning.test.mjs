// HRLY-D12 (user, 2026-12-09: "a visible disk-space warning is wanted"): what the disks record says is worth a warning.
import { test } from "node:test";
import assert from "node:assert/strict";
import { diskWarnings, warnAboutDisks } from "./disk-warning.mjs";

const GIB = 2 ** 30;
const NOW = new Date("2026-12-09T14:00:00Z");
const entry = (what, freeGiB, totalGiB, where = { path: `/srv/nbs/${what}` }) => ({ what, ...where, totalBytes: totalGiB * GIB, usedBytes: (totalGiB - freeGiB) * GIB, freeBytes: freeGiB * GIB });
const record = (disks, at = "2026-12-09T13:30:00.000Z") => ({ at, disks });

test("HRLY-D12: a fresh record with room everywhere gives no warning", () => {
  assert.deepEqual(diskWarnings(record([entry("root", 50, 100), entry("pool default", 30, 100, { pool: "default" })]), NOW), []);
});

test("HRLY-D12: below 10 GiB free is low, whatever the disk's size; the line names the folder and its figures", () => {
  const warnings = diskWarnings(record([entry("root", 9.5, 1000), entry("archive", 50, 100)]), NOW);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /low disk space/);
  assert.match(warnings[0], /root \(\/srv\/nbs\/root\)/);
  assert.match(warnings[0], /9\.5 GiB free of 1000\.0 GiB/);
  assert.match(warnings[0], /below 5 GiB/, "it says where the hourly copy stops (HRLY-D9)");
});

test("HRLY-D12: below 10 % free is low too; 10 GiB and 10 % exactly are not", () => {
  assert.equal(diskWarnings(record([entry("root", 15, 200)]), NOW).length, 1, "7.5 % free");
  assert.deepEqual(diskWarnings(record([entry("root", 10, 100)]), NOW), [], "10 GiB and 10 %: not below");
  assert.deepEqual(diskWarnings(record([entry("root", 11, 100)]), NOW), []);
});

test("HRLY-D12: one warning per low entry, never added up; the pool is named as libvirt's", () => {
  const warnings = diskWarnings(record([entry("root", 4, 40), entry("archive", 4, 40), entry("pool default", 3, 40, { pool: "default" })]), NOW);
  assert.equal(warnings.length, 3);
  assert.match(warnings[2], /pool default \(libvirt pool default\)/);
});

test("HRLY-D12: an entry whose use can't be read is a warning, never silence", () => {
  const warnings = diskWarnings(record([{ what: "archive", path: "/srv/nbs/archive", error: "ENOENT: no such file or directory" }]), NOW);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /archive \(\/srv\/nbs\/archive\)[^\n]*can't be read[^\n]*ENOENT/);
});

test("HRLY-D12: no record, or one that can't be read, is a warning of its own", () => {
  for (const missing of [null, undefined]) {
    const [line, ...rest] = diskWarnings(missing, NOW);
    assert.deepEqual(rest, []);
    assert.match(line, /not recorded yet/);
    assert.match(line, /nbs-hourly\.timer/);
  }
  const [line] = diskWarnings({ error: "not JSON" }, NOW);
  assert.match(line, /can't be read: not JSON/);
});

test("HRLY-D12: a record over 3 hours old says the hourly service may not be running, and still reports what it holds", () => {
  const old = diskWarnings(record([entry("root", 2, 100)], "2026-12-09T09:30:00.000Z"), NOW);
  assert.equal(old.length, 2);
  assert.match(old[0], /4 hours ago/);
  assert.match(old[0], /nbs-hourly\.timer/);
  assert.match(old[1], /low disk space/);
  assert.deepEqual(diskWarnings(record([entry("root", 50, 100)], "2026-12-09T11:30:00.000Z"), NOW), [], "2.5 hours: not stale");
});

test("HRLY-D12: a record dated ahead of the clock is a warning (it would hide a stopped service)", () => {
  const [line] = diskWarnings(record([entry("root", 50, 100)], "2026-12-10T14:00:00.000Z"), NOW);
  assert.match(line, /in the future/);
  assert.match(line, /clock/);
});

test("HRLY-D12: nbs prints each warning on its own line through the given output, and reads the record once", () => {
  const lines = [];
  let reads = 0;
  const read = () => {
    reads += 1;
    return record([entry("root", 2, 100)]);
  };
  const result = warnAboutDisks({}, { read, now: NOW, complain: (line) => lines.push(line) });
  assert.equal(reads, 1);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^Warning: low disk space/);
  assert.equal(result, undefined, "a warning returns nothing: it never changes a command's exit status");
  const quiet = [];
  warnAboutDisks({}, { read: () => record([entry("root", 50, 100)]), now: NOW, complain: (line) => quiet.push(line) });
  assert.deepEqual(quiet, []);
});

test("HRLY-D12 (review): a read that throws is a warning line, never a rejection", () => {
  const lines = [];
  const read = () => {
    throw new Error("EACCES: permission denied");
  };
  assert.doesNotThrow(() => warnAboutDisks({}, { read, now: NOW, complain: (line) => lines.push(line) }));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^Warning: disk use can't be read: EACCES: permission denied/);
});

test("HRLY-D12 (review): the free figure is rounded down, like the share: 9.96 GiB is never shown as 10.0", () => {
  const [line] = diskWarnings(record([{ what: "root", path: "/srv/nbs", totalBytes: 1000 * GIB, usedBytes: 990 * GIB, freeBytes: Math.round(9.96 * GIB) }]), NOW);
  assert.match(line, /9\.9 GiB free/);
  assert.doesNotMatch(line, /10\.0 GiB free/);
});
