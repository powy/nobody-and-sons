// Prepare review on demand (spec docs/specs/PRV-prepare-review.md, PRV-S1): the command line, whether the hourly pass is
// started first, what is said when the copy isn't refreshed, and the summary line. Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine as parseTyped } from "./nbs-plan.mjs";
import { copyStep, dryRunCopyLine, prepareExitCode, reportCounts, summaryLine } from "./prepare-review.ts";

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
