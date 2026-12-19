// Integration test of the review job after each hourly copy (PRM-S5: PRM-R6, PRM-D19), on a scratch workspace: the
// director's state as the hourly copy leaves it (checks records), the user's reports folder. Prerequisites: none beyond
// Node. Changes nothing outside the scratch folder.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workspacePaths } from "./layout.mjs";
import { prepareReview, prepareReviews } from "./review-io.mjs";
import { checksRecord, checksRecordPath, checksRecordText } from "../../skills/director/lib/checks-record.mjs";

let scratch;
let config;
let count = 0;
const NOW = "2026-12-08T12:20:00Z";

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-meeting-new-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 8 }, (_, i) => ({ name: `m${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A project whose last hourly copy holds the director's state; its reports folder, empty. */
const world = () => {
  const project = `m${count++}`;
  const paths = workspacePaths(config, project);
  mkdirSync(join(paths.state, "checks", "feat"), { recursive: true });
  const reportsDir = join(scratch, `reports-${project}`);
  const record = (branch, sha, result, at) => writeFileSync(join(paths.state, "checks", `${branch}.json`), JSON.stringify({ sha: sha.repeat(40), result, kind: "checks", level: "full", at, log: "logs/x" }));
  const reports = () => (existsSync(join(reportsDir, project)) ? readdirSync(join(reportsDir, project)).filter((name) => name.endsWith(".md")) : []);
  return { project, paths, reportsDir, record, reports };
};
const prepare = (w, options = {}) => {
  const said = [];
  const result = prepareReview(config, w.project, { dryRun: false, now: NOW, reportsDir: w.reportsDir, say: (line) => said.push(line), onlyNew: true, ...options });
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
  writeFileSync(join(w.paths.state, checksRecordPath("feat/checked")), checksRecordText(checksRecord({ sha: "c".repeat(40), checkCommand: "npm test", at, log: "/home/agent/x.check.log", level: "full" })));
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

/** REV-S2: the loop director's files in the copy: tasks, review documents, suggestions, status. */
const loopFiles = (w) => {
  const state = w.paths.state;
  for (const dir of ["tasks", "reviews"]) mkdirSync(join(state, dir), { recursive: true });
  const task = (id, fields) => writeFileSync(join(state, "tasks", `${id}.json`), JSON.stringify({ id, branch: `feat/${id}`, attempts: [], ...fields }));
  const pushed = (at) => [{ startedAt: "2026-12-08T08:00:00Z", endedAt: at, result: "done" }];
  const review = (id, decisions, time) => writeFileSync(join(state, "reviews", `${id}.md`), `# ${id}\n## What and why\nx\n## Decisions to confirm\n${decisions}\n## How to check\nx\n## Test results\nx\n## Review time\n${time}\n`);
  task("base", { state: "done", tip: "b".repeat(40), base: "main", attempts: pushed("2026-12-08T10:00:00Z") });
  review("base", "- Sessions last 8 hours.\n- <b>bold</b> [see](http://evil.example) \u202e", "about 20 minutes");
  task("stacked", { state: "done", tip: "c".repeat(40), base: "feat/base", attempts: pushed("2026-12-08T09:00:00Z") });
  review("stacked", "none", "about 5 minutes");
  task("older", { state: "done", tip: "d".repeat(40), base: "main", attempts: pushed("2026-12-08T07:00:00Z") });
  review("older", "- never read", "x".repeat(70 * 1024));
  task("pay", { state: "blocked", question: "Which provider? Recommended: the test one. <script>x</script>" });
  w.record("feat/base", "b", "pass", "2026-12-08T10:00:00Z");
  writeFileSync(join(state, "suggestions.md"), "- Dark mode\n- Cache the catalogue\n- [Try](http://evil.example) <u>this</u>\n");
  writeFileSync(join(state, "status.json"), JSON.stringify({ state: "waiting-for-quota", gate: { go: false, holds: [{ limit: "week", usedPercent: 81, limitPercent: 80, freesAt: "2026-12-09T00:00:00Z" }] } }));
  mkdirSync(w.paths.logs, { recursive: true });
  writeFileSync(join(w.paths.logs, "usage.json"), "{}");
  const copied = new Date("2026-12-08T11:50:00Z");
  utimesSync(join(w.paths.logs, "usage.json"), copied, copied);
};
const lastReport = (w) => readFileSync(join(w.reportsDir, w.project, w.reports().sort().at(-1)), "utf8");

test("REV-R4, R7, R8: by hand, the report lists the loop's pushed branches in review order and what waits for the user; the run says the copy's age", () => {
  const w = world();
  loopFiles(w);
  const run = prepare(w, { onlyNew: false });
  assert.equal(run.ok, true, run.error);
  assert.match(run.said.join("\n"), /copy.*30 minutes/);
  const text = lastReport(w);
  const waiting = text.slice(text.indexOf("## Waiting for review (3)"));
  assert.ok(text.includes("## Waiting for review (3)"), text);
  const order = waiting.split("\n").slice(1, 4);
  assert.match(order[0], /feat\/older/);
  assert.match(order[1], /feat\/base: .*reviews\/base\.md.*about 20 minutes.*base main.*claimed ready/);
  assert.match(order[2], /feat\/stacked: .*reviews\/stacked\.md.*about 5 minutes.*base feat\/base.*no checks record/);
  // REV-R8: a document over 64 KiB is named, not read.
  assert.match(order[0], /reviews\/older\.md.*not read: over 64 KiB/);
  // REV-R8: hostile text in the files read (a decision, a question, a suggestion) shown harmless, still readable.
  assert.doesNotMatch(text, /<b>|<script>|<u>|\]\(http|\u202e/);
  assert.match(text, /feat\/base: .*bold.*evil\.example/);
  assert.match(text, /Try.*evil\.example.*this/);
  const settle = text.slice(text.indexOf("## To settle"));
  assert.match(settle, /feat\/pay.*Which provider\?.*answer in roadmap\.md/);
  assert.match(settle, /feat\/base.*Sessions last 8 hours.*answer in goals\.md/);
  assert.match(settle, /Dark mode.*answer in roadmap\.md/);
  assert.match(settle, /week.*81.*answer in settings\.json/);
  assert.ok(settle.indexOf("Which provider") < settle.indexOf("Sessions last") && settle.indexOf("Sessions last") < settle.indexOf("Dark mode") && settle.indexOf("Dark mode") < settle.indexOf("week"));
});

test("REV-R7: a suggestion listed in an earlier report is not listed again; a new one is", () => {
  const w = world();
  loopFiles(w);
  assert.equal(prepare(w, { onlyNew: false }).ok, true);
  writeFileSync(join(w.paths.state, "suggestions.md"), "- Dark mode\n- Cache the catalogue\n- Sign in with a passkey\n");
  assert.equal(prepare(w, { onlyNew: false, now: "2026-12-08T13:20:00Z" }).ok, true);
  const settle = lastReport(w).slice(lastReport(w).indexOf("## To settle"));
  assert.match(settle, /Sign in with a passkey/);
  assert.doesNotMatch(settle, /Dark mode|Cache the catalogue/);
  // PRM-D19 still holds with the suggestions remembered: the timer's run finds nothing new.
  assert.equal(prepare(w, { now: "2026-12-08T14:20:00Z" }).nothingNew, true);
  // A dry run remembers nothing.
  const prepared = readFileSync(join(w.reportsDir, w.project, "prepared.json"), "utf8");
  writeFileSync(join(w.paths.state, "suggestions.md"), "- Dark mode\n- Something else\n");
  assert.equal(prepare(w, { onlyNew: false, dryRun: true }).ok, true);
  assert.equal(readFileSync(join(w.reportsDir, w.project, "prepared.json"), "utf8"), prepared);
});

test("FLW-R12, R6, D20: a correction ended is listed by one report only; a branch that can't follow is listed at each one", () => {
  const w = world();
  loopFiles(w);
  const tasks = join(w.paths.state, "tasks");
  const correction = { file: "20261208T110000Z-base.md", receivedAt: "2026-12-08T11:00:00Z", startedAt: "2026-12-08T11:01:00Z", endedAt: "2026-12-08T11:20:00Z", result: "done", summary: "renamed the button", tip: "e".repeat(40) };
  const running = { file: "20261208T113000Z-base.md", receivedAt: "2026-12-08T11:30:00Z", startedAt: "2026-12-08T11:31:00Z" };
  writeFileSync(join(tasks, "base.json"), JSON.stringify({ id: "base", branch: "feat/base", state: "done", tip: "b".repeat(40), base: "main", attempts: [], corrections: [correction, running] }));
  writeFileSync(join(tasks, "stacked.json"), JSON.stringify({ id: "stacked", branch: "feat/stacked", state: "done", tip: "c".repeat(40), base: "feat/base", attempts: [], notFollowing: { base: "feat/base", reason: "conflict in app.txt", question: "Keep the new label?" } }));
  assert.equal(prepare(w, { onlyNew: false }).ok, true);
  const first = lastReport(w);
  assert.match(first, /## Corrections since the last report \(1\)\n- base: 20261208T110000Z-base\.md done: renamed the button \(tip eeeeeeeeeeee\)\n/);
  assert.doesNotMatch(first, /20261208T113000Z/, "a correction still running waits for its result");
  assert.match(first, /## Not following their base \(1\)\n- stacked \(feat\/stacked\): can't follow feat\/base: conflict in app\.txt; Keep the new label\?/);
  assert.deepEqual(JSON.parse(readFileSync(join(w.reportsDir, w.project, "prepared.json"), "utf8")).corrections, ["base 20261208T110000Z-base.md"]);
  // Once ended, the second one is listed, alone; the branch that can't follow is said again.
  writeFileSync(join(tasks, "base.json"), JSON.stringify({ id: "base", branch: "feat/base", state: "done", tip: "b".repeat(40), base: "main", attempts: [], corrections: [correction, { ...running, endedAt: "2026-12-08T12:00:00Z", result: "blocked", summary: "which label?" }] }));
  assert.equal(prepare(w, { onlyNew: false, now: "2026-12-08T13:20:00Z" }).ok, true);
  const second = lastReport(w);
  assert.match(second, /## Corrections since the last report \(1\)\n- base: 20261208T113000Z-base\.md blocked: which label\?\n/);
  assert.match(second, /## Not following their base \(1\)/);
  assert.equal(prepare(w, { onlyNew: false, now: "2026-12-08T14:20:00Z" }).ok, true);
  assert.doesNotMatch(lastReport(w), /Corrections since/);
});

test("REV-R7, R8: past 20 entries the list is cut, the rest counted and the files named; a suggestion cut is listed by the next report", () => {
  const w = world();
  mkdirSync(w.paths.state, { recursive: true });
  writeFileSync(join(w.paths.state, "suggestions.md"), Array.from({ length: 23 }, (_, i) => `- idea ${String(i).padStart(2, "0")}\n`).join(""));
  assert.equal(prepare(w, { onlyNew: false }).ok, true);
  const first = lastReport(w).slice(lastReport(w).indexOf("## To settle"));
  assert.match(first, /idea 19/);
  assert.doesNotMatch(first, /idea 20/);
  assert.match(first, /\+3 more.*suggestions\.md/);
  assert.equal(prepare(w, { onlyNew: false, now: "2026-12-08T13:20:00Z" }).ok, true);
  const second = lastReport(w).slice(lastReport(w).indexOf("## To settle"));
  assert.match(second, /## To settle \(3\)/);
  assert.match(second, /idea 20/);
  assert.match(second, /idea 22/);
});

test("REV-R8: files of the copy that are links, too big, or name another task are not read, and the report says so", () => {
  const w = world();
  loopFiles(w);
  const state = w.paths.state;
  const outside = join(scratch, `outside-${w.project}`);
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.md"), "## Review time\nLEAKED review time\n## Decisions to confirm\n- LEAKED decision\n");
  writeFileSync(join(outside, "task.json"), JSON.stringify({ id: "linked", branch: "feat/linked", state: "blocked", question: "LEAKED question" }));
  writeFileSync(join(outside, "suggestions.md"), "- LEAKED suggestion\n");
  rmSync(join(state, "reviews", "base.md"));
  symlinkSync(join(outside, "secret.md"), join(state, "reviews", "base.md"));
  symlinkSync(join(outside, "task.json"), join(state, "tasks", "linked.json"));
  rmSync(join(state, "suggestions.md"));
  symlinkSync(join(outside, "suggestions.md"), join(state, "suggestions.md"));
  // A task file whose id is not its name: its review document is never looked for.
  writeFileSync(join(state, "tasks", "renamed.json"), JSON.stringify({ id: "base", branch: "feat/renamed", state: "done", tip: "e".repeat(40), base: "main", attempts: [] }));
  writeFileSync(join(state, "tasks", "huge.json"), JSON.stringify({ id: "huge", branch: "feat/huge", state: "blocked", question: "q".repeat(70 * 1024) }));
  const run = prepare(w, { onlyNew: false });
  assert.equal(run.ok, true, run.error);
  const text = lastReport(w);
  assert.doesNotMatch(text, /LEAKED/);
  assert.match(text, /reviews\/base\.md.*not read: a link/);
  assert.match(text, /tasks\/linked\.json.*not read: a link/);
  assert.match(text, /suggestions\.md.*not read: a link/);
  assert.match(text, /tasks\/renamed\.json.*not read/);
  assert.doesNotMatch(text, /feat\/renamed/);
  assert.match(text, /tasks\/huge\.json.*not read: over 64 KiB/);
});

test("REV-R8 (review): a file name, a record's fields and progress.md's items from the VM are escaped too; an unreadable status.json is said", () => {
  const w = world();
  loopFiles(w);
  const state = w.paths.state;
  writeFileSync(join(state, "tasks", "[Approve](https:x).json"), "{}");
  writeFileSync(join(state, "checks", "feat", "base.json"), JSON.stringify({ sha: "b".repeat(40), result: "pass", kind: "<img src=x>[ok](http://evil.example)", at: "t", log: "l" }));
  writeFileSync(join(state, "progress.md"), "# P\n## Blocked\n- <script>x</script> [go](http://evil.example)\n");
  writeFileSync(join(state, "status.json"), "{not json");
  assert.equal(prepare(w, { onlyNew: false }).ok, true);
  const text = lastReport(w);
  assert.doesNotMatch(text, /\]\(http|<img|<script>/);
  assert.match(text, /Approve/);
  assert.match(text, /status\.json not read: not JSON/);
});

test("REV-R8 (review): past 500 task files the newest are read, and those not read are named", () => {
  const w = world();
  loopFiles(w);
  const tasks = join(w.paths.state, "tasks");
  const old = new Date("2026-01-01T00:00:00Z");
  for (let i = 0; i < 500; i += 1) {
    const id = `a${String(i).padStart(3, "0")}`;
    writeFileSync(join(tasks, `${id}.json`), JSON.stringify({ id, branch: `feat/${id}`, state: "done", attempts: [] }));
    const at = new Date(old.getTime() + i * 1000);
    utimesSync(join(tasks, `${id}.json`), at, at);
  }
  // Sorts last by name, written last: kept.
  writeFileSync(join(tasks, "zz-new.json"), JSON.stringify({ id: "zz-new", branch: "feat/zz-new", state: "blocked", question: "The newest question" }));
  assert.equal(prepare(w, { onlyNew: false }).ok, true);
  const text = lastReport(w);
  assert.match(text, /The newest question/);
  assert.match(text, /Which provider/, "a recent task kept too");
  assert.match(text, /not read.*tasks\/a000\.json/);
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
  const run = prepareReviews(config, [broken.project, fine.project], { dryRun: false, now: NOW, reportsDir, say: (line) => said.push(line) });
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
  const run = prepareReviews(config, [first.project, second.project], { dryRun: false, now: NOW, reportsDir, say: (line) => said.push(line) });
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
