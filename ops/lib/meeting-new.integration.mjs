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
import { prepareMeeting } from "./meeting-io.mjs";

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

test("PRM-D19: an unreadable list of records covered means prepare again (an extra report, never a missed one)", () => {
  const w = world();
  w.record("feat/cart", "a", "pass", "2026-12-08T11:00:00Z");
  prepare(w);
  writeFileSync(join(w.reportsDir, w.project, "prepared.json"), "not json");
  assert.ok(prepare(w, { now: "2026-12-08T13:20:00Z" }).report);
  assert.ok(JSON.parse(readFileSync(join(w.reportsDir, w.project, "prepared.json"), "utf8")).keys.length >= 1, "written whole again");
});
