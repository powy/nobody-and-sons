// Integration test of the meeting job after each hourly copy (PRM-S5: PRM-R6, PRM-D19), on a scratch workspace: the
// director's state as the hourly copy leaves it (checks records), the user's reports folder. Prerequisites: none beyond
// Node. Changes nothing outside the scratch folder.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workspacePaths } from "./layout.mjs";
import { prepareMeeting, prepareMeetings } from "./meeting-io.mjs";
import { checksRecord, checksRecordPath, checksRecordText } from "../../skills/director/lib/checks-record.mjs";

let scratch;
let config;
let count = 0;
const NOW = "2026-12-08T12:20:00Z";

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-meeting-new-"));
  config = { hostName: "box", root: join(scratch, "old"), workspacesRoot: join(scratch, "work"), libvirtPool: "scald", projects: Array.from({ length: 8 }, (_, i) => ({ name: `m${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A project whose last hourly copy holds the director's state; its reports folder, empty. */
const world = () => {
  const project = `m${count++}`;
  const paths = workspacePaths(config, project);
  mkdirSync(join(paths.state, "checks", "feat"), { recursive: true });
  const reportsDir = join(scratch, `reports-${project}`);
  const record = (branch, sha, result, at) => writeFileSync(join(paths.state, "checks", `${branch}.json`), JSON.stringify({ sha: sha.repeat(40), result, kind: "checks", at, log: "logs/x" }));
  const reports = () => (existsSync(join(reportsDir, project)) ? readdirSync(join(reportsDir, project)).filter((name) => name.endsWith(".md")) : []);
  return { project, paths, reportsDir, record, reports };
};
const prepare = (w, options = {}) => {
  const said = [];
  const result = prepareMeeting(config, w.project, { dryRun: false, now: NOW, reportsDir: w.reportsDir, say: (line) => said.push(line), onlyNew: true, ...options });
  return { ...result, said };
};

test("PRM-R6, PRM-D19: with --new, no record yet: no report, and that is said", () => {
  const w = world();
  const run = prepare(w);
  assert.equal(run.ok, true, run.error);
  assert.equal(run.nothingNew, true);
  assert.deepEqual(w.reports(), []);
  assert.match(run.said.join("\n"), /nothing new/);
});

test("PRM-R6, PRM-D19: a new record: one report; the next run, with the same records, writes none", () => {
  const w = world();
  w.record("feat/cart", "a", "pass", "2026-12-08T11:00:00Z");
  const first = prepare(w);
  assert.equal(first.ok, true, first.error);
  assert.ok(first.report);
  assert.equal(w.reports().length, 1);
  assert.ok(existsSync(join(w.reportsDir, w.project, "prepared.json")));
  const second = prepare(w, { now: "2026-12-08T13:20:00Z" });
  assert.equal(second.nothingNew, true);
  assert.equal(w.reports().length, 1);
});

test("REV-R3: a record as the director's loop writes it brings one report; with no check command it is \"no checks run\", never ready", () => {
  const w = world();
  const at = new Date("2026-12-08T11:00:00Z");
  writeFileSync(join(w.paths.state, checksRecordPath("feat/checked")), checksRecordText(checksRecord({ sha: "c".repeat(40), checkCommand: "npm test", at, log: "/home/agent/x.check.log" })));
  writeFileSync(join(w.paths.state, checksRecordPath("feat/unchecked")), checksRecordText(checksRecord({ sha: "d".repeat(40), checkCommand: null, at, log: "" })));
  const run = prepare(w);
  assert.equal(run.ok, true, run.error);
  assert.equal(w.reports().length, 1);
  const text = readFileSync(join(w.reportsDir, w.project, w.reports()[0]), "utf8");
  assert.match(text, /feat\/checked.*claimed ready, unverified \(npm test passed/);
  assert.match(text, /feat\/unchecked.*no checks run/);
  assert.doesNotMatch(text, /feat\/unchecked.*claimed ready/);
  assert.match(text, /## Ready \(1\)/);
  assert.equal(prepare(w, { now: "2026-12-08T13:20:00Z" }).nothingNew, true, "one report, not one per run");
});

test("PRM-D19: a record changed for the same branch (a new tip, or a fail after a pass) is new again", () => {
  const w = world();
  w.record("feat/cart", "a", "pass", "2026-12-08T11:00:00Z");
  prepare(w);
  w.record("feat/cart", "b", "fail", "2026-12-08T12:00:00Z");
  const again = prepare(w, { now: "2026-12-08T13:20:00Z" });
  assert.ok(again.report);
  assert.equal(w.reports().length, 2);
});

test("PRM-D19: a run by hand (no --new) always writes its report, and marks the records it covered", () => {
  const w = world();
  w.record("feat/cart", "a", "pass", "2026-12-08T11:00:00Z");
  const byHand = prepare(w, { onlyNew: false });
  assert.ok(byHand.report);
  const byHandAgain = prepare(w, { onlyNew: false, now: "2026-12-08T12:30:00Z" });
  assert.ok(byHandAgain.report, "by hand: a report each time");
  assert.equal(prepare(w, { now: "2026-12-08T13:20:00Z" }).nothingNew, true, "the timer's run after it finds nothing new");
});

test("PRM-D19: a dry run writes neither the report nor the list of records covered", () => {
  const w = world();
  w.record("feat/cart", "a", "pass", "2026-12-08T11:00:00Z");
  const dry = prepare(w, { dryRun: true });
  assert.equal(dry.ok, true);
  assert.deepEqual(w.reports(), []);
  assert.equal(existsSync(join(w.reportsDir, w.project, "prepared.json")), false);
  assert.match(dry.said.join("\n"), /would write/);
});

test("PRM-D19: a report that can't be written leaves its records new: the next run writes it", () => {
  const w = world();
  w.record("feat/cart", "a", "pass", "2026-12-08T11:00:00Z");
  const dir = join(w.reportsDir, w.project);
  mkdirSync(dir, { recursive: true });
  // Every name the report could take at NOW is taken: the folder stays writable, the report finds no free name.
  const stamp = NOW.replace(/[:]/g, "");
  for (const name of [stamp, ...Array.from({ length: 50 }, (_, i) => `${stamp}-${i + 2}`)]) writeFileSync(join(dir, `${name}.md`), "taken\n");
  const failed = prepare(w);
  assert.equal(failed.ok, false);
  assert.equal(existsSync(join(dir, "prepared.json")), false, "never marked without its report");
  const next = prepare(w, { now: "2026-12-08T13:20:00Z" });
  assert.ok(next.report, next.error);
});

test("PRM-D19: an unreadable record brings one report, not one every hour", () => {
  const w = world();
  writeFileSync(join(w.paths.state, "checks", "feat", "cart.json"), "not json");
  assert.ok(prepare(w).report);
  assert.equal(prepare(w, { now: "2026-12-08T13:20:00Z" }).nothingNew, true);
  assert.equal(w.reports().length, 1);
});

test("PRM-D19: several projects: one that fails never stops the others, and the run says it failed", () => {
  const broken = world();
  const fine = world();
  broken.record("feat/cart", "a", "pass", "2026-12-08T11:00:00Z");
  fine.record("feat/menu", "b", "pass", "2026-12-08T11:00:00Z");
  const reportsDir = join(scratch, `shared-${count++}`);
  mkdirSync(reportsDir);
  writeFileSync(join(reportsDir, broken.project), "a file where the project's reports folder should be");
  const said = [];
  const run = prepareMeetings(config, [broken.project, fine.project], { dryRun: false, now: NOW, reportsDir, say: (line) => said.push(line) });
  assert.equal(run.ok, false);
  assert.deepEqual(run.failed, [broken.project]);
  assert.equal(readdirSync(join(reportsDir, fine.project)).filter((name) => name.endsWith(".md")).length, 1, "the other project's report written");
});

// Added after the risk review (new tests; the approved ones are unchanged).

test("PRM-S5 review: a new record among many old ones heads the report, never hidden by the cut lists", () => {
  const w = world();
  for (let i = 0; i < 14; i += 1) w.record(`feat/a${String(i).padStart(2, "0")}`, "a", "pass", "t0");
  prepare(w);
  w.record("feat/zz", "b", "pass", "2026-12-08T12:00:00Z");
  const run = prepare(w, { now: "2026-12-08T13:20:00Z" });
  const text = readFileSync(run.report, "utf8");
  assert.match(text.split("## Ready")[0], /## New since the last report \(1\)\n- feat\/zz:/);
});

test("PRM-S5 review: past 500 records, a new one still brings a report that names it", () => {
  const w = world();
  for (let i = 0; i < 501; i += 1) w.record(`feat/a${String(i).padStart(3, "0")}`, "a", "pass", "t0");
  prepare(w);
  assert.equal(prepare(w, { now: "2026-12-08T13:20:00Z" }).nothingNew, true);
  w.record("feat/zz", "b", "pass", "2026-12-08T12:00:00Z");
  const run = prepare(w, { now: "2026-12-08T14:20:00Z" });
  assert.ok(run.report, "a report, not nothing new");
  assert.match(readFileSync(run.report, "utf8").split("## Ready")[0], /feat\/zz: .*not read: over 500 records/);
});

test("PRM-S5 review: a folder where prepared.json's temporary file goes: said, and the other projects still run", () => {
  const first = world();
  const second = world();
  first.record("feat/cart", "a", "pass", "t1");
  second.record("feat/menu", "b", "pass", "t1");
  const reportsDir = join(scratch, `shared-${count++}`);
  mkdirSync(join(reportsDir, first.project, `prepared.json.${process.pid}.tmp`), { recursive: true });
  const said = [];
  const run = prepareMeetings(config, [first.project, second.project], { dryRun: false, now: NOW, reportsDir, say: (line) => said.push(line) });
  assert.equal(run.ok, true);
  assert.match(said.join("\n"), /can't be noted/);
  assert.equal(readdirSync(join(reportsDir, second.project)).filter((name) => name.endsWith(".md")).length, 1);
});

test("PRM-D19: an unreadable list of records covered means prepare again (an extra report, never a missed one)", () => {
  const w = world();
  w.record("feat/cart", "a", "pass", "2026-12-08T11:00:00Z");
  prepare(w);
  writeFileSync(join(w.reportsDir, w.project, "prepared.json"), "not json");
  assert.ok(prepare(w, { now: "2026-12-08T13:20:00Z" }).report);
  assert.ok(JSON.parse(readFileSync(join(w.reportsDir, w.project, "prepared.json"), "utf8")).keys.length >= 1, "written whole again");
});
