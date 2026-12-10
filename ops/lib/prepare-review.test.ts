// Prepare review on demand (spec docs/specs/PRV-prepare-review.md, PRV-S1): the command line, whether the hourly pass is
// started first, what is said when the copy isn't refreshed, and the summary line. Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine as parseTyped } from "./nbs-plan.mjs";
import { PREPARE_BUSY, afterPass, copyPlan, copyStep, dryRunCopyLine, prepareExitCode, preparingMessage, reportCounts, summaryLine } from "./prepare-review.ts";

const NOW = "2026-12-11T10:00:00Z";
// The parser is JSDoc-typed without its refusal or every flag: read as a plain record here.
const parseCommandLine = (args: string[]) => parseTyped(args) as Record<string, any>;

test("PRV-R1: nbs review prepare <project> takes --no-copy (also under the old name nbs meeting); nbs review push and the timer's --new don't", () => {
  const parsed = parseCommandLine(["review", "prepare", "shop", "--no-copy", "--dry-run"]);
  assert.equal(parsed.ok, true, parsed.error);
  assert.deepEqual([parsed.action, parsed.target, parsed.noCopy, parsed.dryRun], ["prepare", "shop", true, true]);
  assert.equal(parseCommandLine(["review", "prepare", "shop"]).noCopy, false);
  assert.equal(parseCommandLine(["meeting", "prepare", "shop", "--no-copy"]).noCopy, true);
  assert.match(parseCommandLine(["review", "push", "shop", "--no-copy"]).error, /--no-copy is only for nbs review prepare/);
  // PRV-D4: the timer's run never starts the pass: --no-copy with it says nothing more.
  assert.match(parseCommandLine(["review", "prepare", "--new", "--no-copy"]).error, /--no-copy.*--new/);
  assert.match(parseCommandLine(["stop", "shop", "--no-copy"]).error, /--no-copy is only for nbs review prepare/);
});

test("PRV-R2, PRV-D2, PRV-D4: the hourly pass is started first, unless --no-copy, a refusal, or the timer's --new run", () => {
  assert.deepEqual(copyStep({ noCopy: false, onlyNew: false, refusal: null }), { start: true, why: null });
  assert.deepEqual(copyStep({ noCopy: true, onlyNew: false, refusal: null }), { start: false, why: "--no-copy" });
  const refusal = "shop isn't declared in the installed engine's config, so the hourly pass would skip it: run nbs factory update, then again";
  assert.deepEqual(copyStep({ noCopy: false, onlyNew: false, refusal }), { start: false, why: refusal });
  // --no-copy wins over a refusal: the user asked for no copy, so the refusal isn't news.
  assert.deepEqual(copyStep({ noCopy: true, onlyNew: false, refusal }), { start: false, why: "--no-copy" });
  // PRV-D4: the timer fires after a pass; its run says nothing about the copy.
  assert.deepEqual(copyStep({ noCopy: false, onlyNew: true, refusal: null }), { start: false, why: null });
});

test("PRV-R8: the dry run says whether the pass would be started (the command the real run would run, sudo -n without a terminal), and why not", () => {
  assert.match(dryRunCopyLine({ start: true, why: null }, { interactive: true }) ?? "", /would start the hourly pass and wait for it \(sudo systemctl start nbs-hourly\.service\)/);
  assert.match(dryRunCopyLine({ start: true, why: null }, { interactive: false }) ?? "", /\(sudo -n systemctl start nbs-hourly\.service\)/);
  const not = dryRunCopyLine({ start: false, why: "--no-copy" }, { interactive: true });
  assert.match(not ?? "", /would not start the hourly pass \(--no-copy\)/);
  assert.match(not ?? "", /last copy/);
  assert.match(dryRunCopyLine({ start: false, why: "the hourly timer is held" }, { interactive: true }) ?? "", /would not start the hourly pass \(the hourly timer is held\)/);
  assert.equal(dryRunCopyLine({ start: false, why: null }, { interactive: true }), null);
});

test("PRV-R6, PRV-Q3: one line per project: the report, the copy's age (and why it wasn't refreshed), the counts", () => {
  const counts = { ready: 2, notReady: 1, toSettle: 3 };
  const fresh = summaryLine({ project: "shop", report: "/r/shop/2026-12-11T1000Z.md", copyAt: "2026-12-11T09:58:00Z", now: NOW, counts, notRefreshed: null });
  assert.equal(fresh, "shop: /r/shop/2026-12-11T1000Z.md; copy 2 minutes old; 2 ready, 1 not ready, 3 waiting for your answer");
  const old = summaryLine({ project: "shop", report: "/r/shop/x.md", copyAt: "2026-12-11T07:30:00Z", now: NOW, counts, notRefreshed: "sudo -n systemctl start nbs-hourly.service ended with 1" });
  assert.match(old, /^shop: \/r\/shop\/x\.md; copy 2 hours 30 minutes old, not refreshed \(sudo -n systemctl start nbs-hourly\.service ended with 1\); 2 ready/);
  // Text from the VM never reaches this line; a reason with a line break stays one line.
  assert.doesNotMatch(summaryLine({ project: "shop", report: "/r/x.md", copyAt: null, now: NOW, counts, notRefreshed: "a\nb" }), /\n/);
  assert.match(summaryLine({ project: "shop", report: "/r/x.md", copyAt: null, now: NOW, counts, notRefreshed: null }), /copy age unknown/);
  assert.match(summaryLine({ project: "shop", report: "/r/x.md", copyAt: null, now: NOW, counts, notRefreshed: "--no-copy" }), /copy age unknown, not refreshed \(--no-copy\);/);
});

test("PRV-R6: the counts: ready branches, the others, and what waits for the user's answer (REV-R7's list)", () => {
  const entries = [{ state: "ready" }, { state: "older" }, { state: "ready" }, { state: "noChecks" }];
  assert.deepEqual(reportCounts(entries, [{ text: "a" }]), { ready: 2, notReady: 2, toSettle: 1 });
  assert.deepEqual(reportCounts([], []), { ready: 0, notReady: 0, toSettle: 0 });
});

test("PRV-R6, PRV-Q5: exit 0 when every report was written, even from an old copy; 1 when one wasn't", () => {
  const fromOldCopy = { ok: true, notRefreshed: "the timer is held" };
  assert.equal(prepareExitCode([fromOldCopy]), 0);
  assert.equal(prepareExitCode([{ ok: true }, { ok: false }]), 1);
});

// ---- PRV-S2: every project, one pass for all; one prepare at a time ----

test("PRV-R3: nbs review prepare takes no project (every declared one), with --no-copy or --dry-run too; nbs review push still needs one", () => {
  for (const rest of [[], ["--no-copy"], ["--dry-run"]]) {
    const parsed = parseCommandLine(["review", "prepare", ...rest]);
    assert.equal(parsed.ok, true, `${rest.join(" ")}: ${parsed.error}`);
    assert.equal(parsed.target, undefined);
    assert.equal(parsed.onlyNew, false);
  }
  assert.match(parseCommandLine(["review", "push"]).error, /nbs review push expects a project name/);
});

test("PRV-R2, R3: one pass for every project; a project the installed engine doesn't declare gets its own reason, the others are fresh", () => {
  const notDeclared = "blog isn't declared in the installed engine's config, so the hourly pass would skip it: run nbs factory update, then again";
  assert.deepEqual(copyPlan(["shop", "blog"], { noCopy: false, onlyNew: false, refusals: { shop: null, blog: notDeclared } }), { start: true, why: { shop: null, blog: notDeclared } });
  // Every project refused (the timer held): no pass at all, each with its reason.
  const held = "the hourly timer is held (nbs-hourly.timer disabled: a migration half done?): the installed engine must not run now";
  assert.deepEqual(copyPlan(["shop", "blog"], { noCopy: false, onlyNew: false, refusals: { shop: held, blog: held } }), { start: false, why: { shop: held, blog: held } });
  assert.deepEqual(copyPlan(["shop", "blog"], { noCopy: true, onlyNew: false, refusals: { shop: null, blog: null } }), { start: false, why: { shop: "--no-copy", blog: "--no-copy" } });
  assert.deepEqual(copyPlan(["shop"], { noCopy: false, onlyNew: true, refusals: { shop: null } }), { start: false, why: { shop: null } });
  assert.deepEqual(copyPlan([], { noCopy: false, onlyNew: false, refusals: {} }), { start: false, why: {} });
});

test("PRV-R2: a pass that fails leaves every project it would have refreshed not refreshed, with the pass's reason; a project refused before keeps its own", () => {
  const plan = { start: true, why: { shop: null, blog: "blog isn't declared" } };
  assert.deepEqual(afterPass(plan, "sudo -n systemctl start nbs-hourly.service ended with 1"), { shop: "sudo -n systemctl start nbs-hourly.service ended with 1", blog: "blog isn't declared" });
  assert.deepEqual(afterPass(plan, null), { shop: null, blog: "blog isn't declared" });
  // No pass started: the reasons stay as they were.
  assert.deepEqual(afterPass({ start: false, why: { shop: "--no-copy" } }, null), { shop: "--no-copy" });
});

test("PRV-R5, PRV-Q4: a second prepare is refused at once, exit 75, naming the running one and when it started", () => {
  assert.equal(PREPARE_BUSY, 75);
  const message = preparingMessage({ pid: 4242, what: "nbs review prepare", started: "2026-12-11T09:58:00Z" });
  assert.match(message, /another review is being prepared \(nbs review prepare, PID 4242, since 2026-12-11T09:58:00Z\): run again when it is done/);
});
