import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseConfig } from "./config.mjs";
import { parseCommandLine } from "./nbs-plan.mjs";
import { backupUrlFor, parseChecksRecord, progressItems, readiness, reportText } from "./review-report-plan.mjs";

// PRM-S4: checks records (PRM-R5), nbs meeting prepare and push (PRM-R6), the report (PRM-R7); PRM-D17.
const A = "a".repeat(40);
const B = "b".repeat(40);
const record = (fields) => JSON.stringify({ sha: A, result: "pass", kind: "test-host", at: "2026-12-08T10:00:00Z", log: "/home/agent/x.log", ...fields });

test("PRM-R5: a checks record is read only when well formed", () => {
  assert.deepEqual(parseChecksRecord(record({})), { sha: A, result: "pass", kind: "test-host", level: "light", at: "2026-12-08T10:00:00Z", log: "/home/agent/x.log" });
  assert.equal(parseChecksRecord(record({ result: "fail" })).result, "fail");
  for (const bad of ["not json", "[]", record({ sha: "abc" }), record({ result: "maybe" }), record({ sha: `-${"a".repeat(39)}` })]) {
    assert.ok(parseChecksRecord(bad).error, bad);
  }
  assert.ok(parseChecksRecord("x".repeat(70000)).error, "too big");
});

test("PRM-R5, R7, PRM-D10: readiness: pass for the tip last seen is claimed ready; fail, an older tip and no record say why", () => {
  const entries = readiness({
    records: new Map([["feat/a", { sha: A, result: "pass", level: "full" }], ["feat/b", { sha: A, result: "fail", level: "full" }], ["feat/c", { sha: A, result: "pass", level: "full" }], ["feat/d", { sha: A, result: "pass", level: "full" }]]),
    tips: new Map([["feat/a", A], ["feat/b", A], ["feat/c", B], ["feat/e", B]]),
  });
  const by = Object.fromEntries(entries.map((entry) => [entry.name, entry.state]));
  assert.deepEqual(by, { "feat/a": "ready", "feat/b": "failed", "feat/c": "older", "feat/d": "ready", "feat/e": "noRecord" });
});

test("CHK-R6: a light pass for the tip (a refresh) is not ready, said so; a record without a level reads as light", () => {
  const entries = readiness({
    records: new Map([["feat/a", { sha: A, result: "pass", level: "light", kind: "npm run lint" }], ["feat/b", { sha: A, result: "pass" }], ["feat/c", { sha: A, result: "pass", level: "full" }]]),
    tips: new Map([["feat/a", A], ["feat/b", A], ["feat/c", A]]),
  });
  assert.deepEqual(entries.map((entry) => [entry.name, entry.state]), [["feat/a", "light"], ["feat/b", "light"], ["feat/c", "ready"]]);
  const text = reportText({ project: "shop", now: "2026-12-09T11:00:00Z", copyAt: "2026-12-09T10:05:00Z", usage: null, entries, progress: { blocked: [], toConfirm: [] }, pushes: [], notes: [], waiting: [], settle: [] });
  assert.match(text, /## Ready \(1\)/);
  assert.match(text, /feat\/a.*light check only.*not ready until the full check passes/);
});

test("CHK-D13: a branch of documents only is ready at its tip, and the report says that it needed no full check", () => {
  const record = { sha: A, result: "pass", level: "documents", kind: "npm run lint", at: "", log: "" };
  const entries = readiness({ records: new Map([["feat/a", record], ["feat/b", record]]), tips: new Map([["feat/a", A], ["feat/b", B]]) });
  assert.deepEqual(entries.map((entry) => entry.state), ["ready", "older"]);
  const text = reportText({ project: "shop", now: "2026-12-09T11:00:00Z", copyAt: "2026-12-09T10:05:00Z", usage: null, entries, progress: { blocked: [], toConfirm: [] }, pushes: [], notes: [], waiting: [], settle: [] });
  assert.match(text, /feat\/a.*claimed ready, unverified \(documents only, no full check needed; npm run lint passed on/);
});

test("REV-R3: a pass recorded with kind none (no check command) is \"no checks run\": never ready, said so in the report", () => {
  const entries = readiness({ records: new Map([["feat/n", { sha: A, result: "pass", kind: "none", at: "", log: "" }]]), tips: new Map([["feat/n", A]]) });
  assert.equal(entries[0].state, "noChecks");
  const text = reportText({ project: "shop", now: "2026-12-08T11:00:00Z", copyAt: "2026-12-08T10:05:00Z", entries, progress: { blocked: [], toConfirm: [] }, usage: null });
  assert.match(text, /## Ready \(0\)/);
  assert.match(text, /feat\/n.*no checks run/);
  assert.doesNotMatch(text, /feat\/n.*claimed ready/);
});

test("REV-R4, R7: the report lists the branches waiting for review in their order, each with its document, review time, base and checks; then what waits for the user", () => {
  const base = { project: "shop", now: "2026-12-09T11:00:00Z", copyAt: "2026-12-09T10:05:00Z", entries: [], progress: { blocked: [], toConfirm: [] }, usage: null };
  const text = reportText({
    ...base,
    waiting: [
      { branch: "feat/b", document: "reviews/b.md", reviewTime: "about 20 minutes", base: "main", checks: { name: "feat/b", state: "ready", record: { sha: A, kind: "npm test", at: "2026-12-09T09:00:00Z" } } },
      { branch: "feat/c", document: "reviews/c.md", reviewTime: null, base: "feat/b", checks: { name: "feat/c", state: "noChecks", record: { sha: A, kind: "none" } } },
    ],
    settle: [
      { kind: "blocked", text: "feat/pay: Which provider?", answerIn: "roadmap.md" },
      { kind: "suggestion", text: "Dark mode", answerIn: "roadmap.md" },
    ],
  });
  const waiting = text.indexOf("## Waiting for review (2)");
  assert.ok(waiting >= 0, text);
  const lines = text.slice(waiting).split("\n");
  assert.match(lines[1], /^- 1\. feat\/b: .*reviews\/b\.md.*about 20 minutes.*base main.*claimed ready/);
  assert.match(lines[2], /^- 2\. feat\/c: .*reviews\/c\.md.*review time not given.*base feat\/b.*no checks run/);
  assert.match(text, /## To settle \(2\)\n- feat\/pay: Which provider\? \(answer in roadmap\.md\)\n- Dark mode \(answer in roadmap\.md\)/);
  const many = reportText({ ...base, waiting: Array.from({ length: 25 }, (_, i) => ({ branch: `feat/x${i}`, document: `reviews/x${i}.md`, reviewTime: null, base: "main", checks: undefined })), settle: [] });
  assert.match(many, /## Waiting for review \(25\)/);
  assert.match(many, /\+5 more/);
  assert.match(many, /feat\/x0: .*no checks record/);
  assert.match(many, /## To settle \(0\)/);
  const settle = reportText({ ...base, waiting: [], settle: Array.from({ length: 25 }, (_, i) => ({ kind: "suggestion", text: `idea ${i}`, answerIn: "roadmap.md" })) });
  assert.match(settle, /## To settle \(25\)/);
  assert.match(settle, /idea 19/);
  assert.doesNotMatch(settle, /idea 20/);
  assert.match(settle, /\+5 more.*suggestions\.md/);
  // REV-R8: the VM's text in the waiting list made harmless.
  const hostile = reportText({ ...base, waiting: [{ branch: "feat/<i>x</i>", document: "reviews/x.md", reviewTime: "[click](http://evil.example)\n<img src=x>", base: "main", checks: undefined }], settle: [] });
  assert.doesNotMatch(hostile, /<i>|<img|\]\(http/);
  assert.match(hostile, /evil\.example/);
});

test("REV-R4, DIR-D23 (review): a document that can't be read is said beside the review time the task's state holds; a cut review time names its file", () => {
  const base = { project: "shop", now: "2026-12-09T11:00:00Z", copyAt: "2026-12-09T10:05:00Z", entries: [], progress: { blocked: [], toConfirm: [] }, usage: null, settle: [] };
  const unread = reportText({ ...base, waiting: [{ branch: "feat/b", document: "reviews/b.md", documentProblem: "not read: too big", reviewTime: "about 20 minutes", base: "main", checks: undefined }] });
  assert.match(unread, /feat\/b: review reviews\/b\.md \(not read: too big\) \(about 20 minutes\)/);
  const long = reportText({ ...base, waiting: [{ branch: "feat/b", document: "reviews/b.md", reviewTime: "x".repeat(400), reviewTimeWhere: "tasks/b.json", base: "main", checks: undefined }] });
  assert.match(long, /\(cut: the whole in tasks\/b\.json\)/);
});

test("PRM-R7: the director's Blocked and To confirm items are taken from progress.md", () => {
  const text = "# Progress\n## Done\n- x\n## To confirm\n- choice one\n- choice two\n## Blocked\n- need a key\n## Other\n- y\n";
  assert.deepEqual(progressItems(text), { toConfirm: ["choice one", "choice two"], blocked: ["need a key"] });
  assert.deepEqual(progressItems(""), { toConfirm: [], blocked: [] });
});

test("PRM-R7: the report: claimed ready, unverified; why others aren't; the pushes and the command; the director's items; short", () => {
  const text = reportText({
    project: "shop",
    now: "2026-12-08T11:00:00Z",
    copyAt: "2026-12-08T10:05:00Z",
    entries: [
      { name: "feat/a", state: "ready", record: { sha: A, kind: "test-host", at: "2026-12-08T10:00:00Z" } },
      { name: "feat/b", state: "failed", record: { sha: A } },
      { name: "feat/c", state: "older", record: { sha: A } },
      { name: "feat/e", state: "noRecord" },
    ],
    progress: { blocked: ["need a key"], toConfirm: Array.from({ length: 40 }, (_, i) => `choice ${i}`) },
    usage: { daily: [{ date: "2026-12-07", totalTokens: 10 }, { date: "2026-12-08", totalTokens: 1234, totalCost: 5.5 }] },
  });
  assert.match(text, /feat\/a.*claimed ready, unverified/);
  assert.match(text, /feat\/b.*failed/);
  assert.match(text, /feat\/c.*older tip/);
  assert.match(text, /feat\/e.*no checks record/);
  assert.match(text, /nbs review push shop/);
  assert.match(text, /backup/);
  assert.match(text, /need a key/);
  assert.match(text, /copy.*10:05/);
  assert.match(text, /nbs pr shop --sync/);
  assert.match(text, /2026-12-08.*1234 tokens/);
  const bare = reportText({ project: "shop", now: "2026-12-08T11:00:00Z", copyAt: null, entries: [], progress: { blocked: [], toConfirm: [] } });
  assert.match(bare, /copy time unknown/);
  assert.match(bare, /quota: not known/);
  assert.ok(text.split("\n").length <= 60, "one screen");
  assert.match(text, /and \d+ more/);
});

test("PRM-D17: the backup repo's URL: the host file's backupUrl, else origin's form with <project>-nbs-backup", () => {
  const shop = { name: "shop", owner: "me", repo: "shop" };
  assert.equal(backupUrlFor({ ...shop, backupUrl: "/srv/shop-nbs-backup.git" }, "git@github.com:me/shop.git"), "/srv/shop-nbs-backup.git");
  assert.equal(backupUrlFor(shop, "git@github.com:me/shop.git"), "git@github.com:me/shop-nbs-backup.git");
  assert.equal(backupUrlFor(shop, "https://github.com/me/shop"), "https://github.com/me/shop-nbs-backup.git");
  assert.equal(backupUrlFor(shop, "ssh://git@github.com/me/shop.git"), "ssh://git@github.com/me/shop-nbs-backup.git");
  assert.equal(backupUrlFor(shop, "/somewhere/else.git"), null);
  // Review: never another owner's or another repo's backup (a fork, a stray origin).
  assert.equal(backupUrlFor(shop, "git@github.com:other/shop.git"), null);
  assert.equal(backupUrlFor(shop, "git@github.com:me/notshop.git"), null);
});

test("PRM-D17: projects.<name>.backupUrl is an optional host-file key, checked", () => {
  const files = { defaults: "config/defaults.json", host: "config/hosts/box.json" };
  const defaults = JSON.parse(readFileSync(new URL("../../config/defaults.json", import.meta.url), "utf8"));
  const parse = (backupUrl) => parseConfig({ defaults, host: { projects: { shop: { github: "me/shop", backupUrl } } }, hostName: "box", files });
  assert.equal(parse("git@github.com:me/shop-nbs-backup.git").config.projects[0].backupUrl, "git@github.com:me/shop-nbs-backup.git");
  assert.equal(parse("/srv/backups/shop-nbs-backup.git").ok, true);
  // Review: any form names the backup repo (an alias of github.com could be the project repo); no password anywhere.
  for (const bad of ["/srv/backups/shop.git", "git@gh-alias:me/shop.git", "ssh://gh-alias/me/shop", "ssh://me:pw@host/me/shop-nbs-backup.git"]) {
    assert.equal(parse(bad).ok, false, bad);
  }
  for (const bad of ["-oProxyCommand=x", "ext::sh -c x", "has space", 3, "git@github.com:me/other.git", "https://me:tok@github.com/me/shop-nbs-backup.git", "https://github.com/other/shop-nbs-backup.git"]) {
    assert.equal(parse(bad).ok, false, String(bad));
  }
  assert.equal(parse("https://github.com/me/shop-nbs-backup.git").ok, true);
  assert.equal(parse("git@my-alias:me/shop-nbs-backup.git").ok, true);
  assert.equal(parse(undefined).config.projects[0].backupUrl, undefined);
});

test("PRM-R6: nbs meeting prepare|push <project> [--dry-run]", () => {
  const prepare = parseCommandLine(["meeting", "prepare", "shop", "--dry-run"]);
  assert.equal(prepare.ok, true);
  assert.equal(prepare.action, "prepare");
  assert.equal(prepare.target, "shop");
  assert.equal(prepare.dryRun, true);
  assert.equal(parseCommandLine(["meeting", "push", "shop"]).action, "push");
  assert.equal(parseCommandLine(["meeting", "shop"]).ok, false);
  assert.equal(parseCommandLine(["meeting", "push"]).ok, false);
});

test("PRM-R5: the director skill tells the director to write a checks record after the full checks, in the form the host reads", () => {
  const skill = readFileSync(new URL("../../skills/director/SKILL.md", import.meta.url), "utf8");
  assert.match(skill, /~\/director\/<repo>\/checks\/<branch>\.json/);
  for (const field of ['"sha"', '"result"', '"pass"', '"fail"', '"kind"', '"at"', '"log"']) assert.ok(skill.includes(field), field);
  assert.match(skill, /tip/);
  assert.match(skill, /checks\/feat\/cart\.json/);
});

test("review: what an agent writes reaches the report as one line each: no forged headings or lines", () => {
  const forged = parseChecksRecord(record({ kind: "x\n\n## Ready (3)\n- feat/fake: verified", at: "a\\x0ab", log: "l\tm" }));
  for (const field of ["kind", "at", "log"]) assert.doesNotMatch(forged[field], /[\r\n\t]/, field);
  const text = reportText({
    project: "shop",
    now: "2026-12-08T11:00:00Z",
    copyAt: null,
    entries: [{ name: "feat/a", state: "ready", record: forged }],
    progress: { blocked: ["one\n## Ready (9)"], toConfirm: [] },
    notes: ["a record whose name isn't a branch was not read: \"x\\ny\""],
  });
  assert.equal(text.split("\n").filter((line) => line.startsWith("## Ready")).length, 1);
  assert.doesNotMatch(text, /^- feat\/fake/m);
});

// PRV-S4 (REV-D7, by: user, 2026-12-11): the report's heading says Review, never Meeting.
test("PRV-R9: the report's first line is # Review: <project>, <time>", () => {
  const text = reportText({ project: "shop", now: "2026-12-08T11:00:00Z", copyAt: null, entries: [], progress: { blocked: [], toConfirm: [] } });
  assert.equal(text.split("\n")[0], "# Review: shop, 2026-12-08T11:00:00Z");
  assert.doesNotMatch(text, /Meeting/);
});

// PRV-D5 (confirmed by the user, 2026-12-11): a report opened later shows that its data may be stale.
test("PRV-D5: a copy not refreshed: the report's first line says why and the copy's age, the rest is the report as it is", () => {
  const facts = { project: "shop", now: "2026-12-11T10:00:00Z", copyAt: "2026-12-11T07:30:00Z", entries: [], progress: { blocked: [], toConfirm: [] } };
  const plain = reportText(facts);
  assert.equal(reportText({ ...facts, notRefreshed: "--no-copy" }), `Copy not refreshed: --no-copy, 2 hours 30 minutes old.\n\n${plain}`);
  // A copy whose time isn't known.
  assert.equal(reportText({ ...facts, copyAt: null, notRefreshed: "the hourly timer is held" }).split("\n")[0], "Copy not refreshed: the hourly timer is held, age unknown.");
  // A reason with line breaks stays on the first line.
  assert.equal(reportText({ ...facts, notRefreshed: "a\nb" }).split("\n")[0], "Copy not refreshed: a b, 2 hours 30 minutes old.");
});

test("PRV-D5: a refreshed copy leaves the report as it was, its heading first", () => {
  const facts = { project: "shop", now: "2026-12-11T10:00:00Z", copyAt: "2026-12-11T09:58:00Z", entries: [], progress: { blocked: [], toConfirm: [] } };
  const text = reportText({ ...facts, notRefreshed: null });
  assert.equal(text, reportText(facts));
  assert.equal(text.split("\n")[0], "# Review: shop, 2026-12-11T10:00:00Z");
  assert.doesNotMatch(text, /not refreshed/);
});

// HRLY-D12: the report is read later, without the lines the terminal printed.
test("HRLY-D12: each disk warning opens the report on a line of its own, after the stale copy's; the rest is the report as it is", () => {
  const facts = { project: "shop", now: "2026-12-11T10:00:00Z", copyAt: "2026-12-11T07:30:00Z", entries: [], progress: { blocked: [], toConfirm: [] } };
  const plain = reportText(facts);
  assert.equal(reportText({ ...facts, diskWarnings: ["low disk space: state", "low disk space: pool"] }), `Warning: low disk space: state\n\nWarning: low disk space: pool\n\n${plain}`);
  assert.equal(reportText({ ...facts, notRefreshed: "--no-copy", diskWarnings: ["low disk space: state"] }), `Copy not refreshed: --no-copy, 2 hours 30 minutes old.\n\nWarning: low disk space: state\n\n${plain}`);
  // A warning with a line break stays on its line.
  assert.equal(reportText({ ...facts, diskWarnings: ["a\nb"] }), `Warning: a\\nb\n\n${plain}`);
  assert.equal(reportText({ ...facts, diskWarnings: [] }), plain, "no warning, no change");
});
