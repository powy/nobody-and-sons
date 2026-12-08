// Integration test of prune's ui-runs target (spec docs/specs/PRN-pruning.md, PRN-S2): runs the real `ops/prune.mjs
// --only ui-runs` on a scratch state folder (XDG_STATE_HOME), dry and real. Prerequisite: node on the PATH; reads
// config/hosts/<this host>.json (read only). Touches neither libvirt nor the pool: the ui-runs target takes no lock.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bootId, startTimeOf } from "./proc.mjs";

const PRUNE = fileURLToPath(new URL("../prune.mjs", import.meta.url));
let scratch;
before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-prune-runs-"));
});
after(() => rmSync(scratch, { recursive: true, force: true }));

const DAY = 24 * 3600 * 1000;
const run = (date, kind = "dry-run") => `${date.toISOString().replaceAll(":", "-").replace(".", "-")}_create-vm_sample_${kind}.log`;
const daysAgo = (days) => new Date(Date.now() - days * DAY);

// 202 old logs (40 to 241 days back) plus 3 recent ones: the 200 newest stay, so the 5 oldest go; recent ones stay.
const seed = () => {
  const state = mkdtempSync(join(scratch, "state-"));
  const runs = join(state, "nbs", "ui-runs");
  mkdirSync(runs, { recursive: true });
  const old = Array.from({ length: 202 }, (_, index) => run(daysAgo(40 + index)));
  const recent = [1, 2, 3].map((days) => run(daysAgo(days), "real"));
  for (const name of [...old, ...recent, "notes.txt"]) writeFileSync(join(runs, name), "output\n");
  // A folder named like an old run file is not a run file: never touched.
  const folder = run(daysAgo(400));
  mkdirSync(join(runs, folder));
  return { state, runs, oldest: old.slice(-5).sort(), recent, folder };
};

const prune = (state, ...args) => spawnSync(process.execPath, [PRUNE, "--only", "ui-runs", ...args], { encoding: "utf8", env: { ...process.env, XDG_STATE_HOME: state } });
const report = (state) => JSON.parse(readFileSync(join(state, "nbs", "prune", "last.json"), "utf8"));

test("PRN-R5, R2: a dry run lists the run logs that would go and removes nothing", () => {
  const { state, runs, oldest } = seed();
  const before = readdirSync(runs).sort();
  const result = prune(state, "--dry-run");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`remove 5 run logs of the interface \\(.*\\) in ${runs}: ${oldest[0]}`));
  assert.deepEqual(readdirSync(runs).sort(), before);
  assert.equal(report(state).dryRun, true);
  assert.equal(report(state).targets["ui-runs"].planned[0].paths.length, 5);
});

test("PRN-R5, R7: a real run removes the oldest beyond the rule, keeps the rest and every other file, and reports it", () => {
  const { state, runs, oldest, recent, folder } = seed();
  const result = prune(state);
  assert.equal(result.status, 0, result.stderr);
  const left = readdirSync(runs);
  assert.equal(left.length, 202 - 5 + 3 + 1 + 1);
  for (const name of oldest) assert.equal(left.includes(name), false, `${name} goes`);
  for (const name of [...recent, "notes.txt", folder]) assert.ok(left.includes(name), `${name} stays`);
  const written = report(state);
  assert.equal(written.dryRun, false);
  assert.equal(written.failed, false);
  assert.deepEqual(written.targets["ui-runs"].removed[0].paths, oldest.map((name) => join(runs, name)));
  assert.equal(written.freedBytes, written.targets["ui-runs"].freedBytes);
  assert.ok(written.freedBytes > 0);
  // PRN-R7: the use of the run logs' filesystem.
  const disk = written.disks.find((entry) => entry.path === runs);
  assert.ok(disk, JSON.stringify(written.disks));
  for (const key of ["totalBytes", "usedBytes", "freeBytes"]) assert.equal(typeof disk[key], "number", key);
});

test("PRN-R5: the run in progress (a live marker of this boot) stays, and running.json with it", () => {
  const { state, runs, oldest } = seed();
  const started = oldest[0].slice(0, 19).replace(/T(\d\d)-(\d\d)-(\d\d)$/, "T$1:$2:$3") + "Z";
  const marker = { bootId: bootId(), holder: { pid: process.pid, start: startTimeOf(process.pid) }, pgid: null, pgidStart: null, label: "create-vm sample", started };
  writeFileSync(join(runs, "running.json"), JSON.stringify(marker));
  const result = prune(state);
  assert.equal(result.status, 0, result.stderr);
  const left = readdirSync(runs);
  assert.ok(left.includes(oldest[0]), "the run in progress stays");
  assert.ok(left.includes("running.json"));
  for (const name of oldest.slice(1)) assert.equal(left.includes(name), false);
});

test("PRN-R5: a marker that can't be read as JSON stops the target: nothing removed, the run fails", () => {
  const { state, runs } = seed();
  writeFileSync(join(runs, "running.json"), "{half");
  const before = readdirSync(runs).sort();
  const result = prune(state);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /ui-runs: not pruned: cannot tell which run is in progress/);
  assert.deepEqual(readdirSync(runs).sort(), before);
  assert.equal(report(state).failed, true);
});

test("PRN-R5: no run logs' folder yet: nothing to do, exit 0", () => {
  const state = mkdtempSync(join(scratch, "empty-"));
  const result = prune(state);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /no run logs yet/);
});
