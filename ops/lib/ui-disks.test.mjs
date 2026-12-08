// PRN-S6 (PRN-R9): the interface shows the disks' use and the last prune, and runs prune like its other commands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { issueRealToken, realLabel, realOffer, redeemRealToken, RUN_FILE, runFileName, runPageEnd, uiAction } from "./ui-actions.mjs";
import { parseDisksRecord, parseLastPrune, renderHome } from "./ui.mjs";

const GIB = 2 ** 30;
const NOW = new Date("2026-12-08T14:00:00Z");
const context = { projects: [{ name: "shop", owner: "me", repo: "shop" }], hostName: "box" };
const home = (extra) => renderHome({ hostName: "box", memAvailableKiB: 1024 * 1024, factory: { baseImage: true }, projects: [], formToken: "tok", runs: [], now: NOW, ...extra });

const RECORD = {
  at: "2026-12-08T12:00:00.000Z",
  disks: [
    { what: "root", path: "/srv/nbs", totalBytes: 100 * GIB, usedBytes: 40 * GIB, freeBytes: 55 * GIB },
    { what: "archive", path: "/srv/nbs/archive", error: "ENOENT: no such file or directory" },
    { what: "pool default", pool: "default", totalBytes: 50 * GIB, usedBytes: 20 * GIB, freeBytes: 30 * GIB },
  ],
};

test("PRN-R9: prune is an action of its own script, a dry run first, with no target", () => {
  const action = uiAction({ action: "prune" }, context);
  assert.equal(action.ok, true);
  assert.equal(action.script, "prune");
  assert.deepEqual(action.args, ["--dry-run", "--host", "box"]);
  assert.equal(action.label, "prune --dry-run");
  assert.equal(action.fileTarget, null);
  assert.equal(uiAction({ action: "prune", target: "shop" }, context).ok, false);
  assert.equal(uiAction({ action: "start", target: "shop" }, context).script, "nbs", "the other actions still run nbs");
});

test("PRN-R9, UI-R7: a clean prune dry run offers its real run from the page (no root step), by a one-time token", () => {
  const dry = uiAction({ action: "prune" }, context);
  assert.equal(realOffer(dry, { status: 0 }).kind, "real");
  assert.equal(realOffer(dry, { status: 1 }).kind, "none");
  const { pending, token } = issueRealToken(new Map(), dry, { now: 0, token: "t1" });
  const real = redeemRealToken(pending, token, { now: 1000, hostName: "box" });
  assert.equal(real.ok, true);
  assert.equal(real.action.script, "prune");
  assert.deepEqual(real.action.args, ["--host", "box"]);
  assert.equal(real.action.label, "prune");
  assert.equal(real.action.dryRun, false);
});

test("PRN-R9, UI-R10: a prune run's file is named like the others", () => {
  const name = runFileName(new Date("2026-12-08T14:00:00.123Z"), uiAction({ action: "prune" }, context));
  assert.match(name, RUN_FILE);
  assert.match(name, /_prune_dry-run\.log$/);
});

test("PRN-R9: disks.json is parsed; what isn't the hourly service's record is an error, never a guess", () => {
  assert.deepEqual(parseDisksRecord(JSON.stringify(RECORD)), RECORD);
  assert.match(parseDisksRecord("{not json").error, /not JSON/);
  assert.match(parseDisksRecord(JSON.stringify({ disks: [] })).error, /not a disks record/);
  assert.match(parseDisksRecord(JSON.stringify({ at: "yesterday", disks: [] })).error, /not a disks record/);
  // A malformed entry is shown as such; the others stay.
  const odd = parseDisksRecord(JSON.stringify({ at: RECORD.at, disks: [RECORD.disks[0], { what: "x", totalBytes: "a lot" }] }));
  assert.deepEqual(odd.disks[0], RECORD.disks[0]);
  assert.match(odd.disks[1].error, /malformed/);
});

test("PRN-R9: last.json is parsed: when, dry or real, failed, and per target what was (or would be) freed", () => {
  const report = { at: "2026-12-08T13:00:00.000Z", dryRun: false, failed: false, targets: { "base-images": { freedBytes: 6 * GIB, plannedBytes: 6 * GIB, notPruned: [] }, "ui-runs": { freedBytes: 0, plannedBytes: 0, notPruned: [] } }, freedBytes: 6 * GIB };
  assert.deepEqual(parseLastPrune(JSON.stringify(report)), {
    at: "2026-12-08T13:00:00.000Z",
    dryRun: false,
    failed: false,
    reason: null,
    targets: [
      { target: "base-images", bytes: 6 * GIB, notPruned: 0 },
      { target: "ui-runs", bytes: 0, notPruned: 0 },
    ],
  });
  const dry = parseLastPrune(JSON.stringify({ ...report, dryRun: true, failed: true, targets: { "base-images": { freedBytes: 0, plannedBytes: 2 * GIB, notPruned: ["libvirt can't be read"] } } }));
  assert.deepEqual(dry.targets, [{ target: "base-images", bytes: 2 * GIB, notPruned: 1 }], "a dry run: what it would free");
  // A real run refused before any target (the pool's lock held: refusedReport), or failed while removing (applyError).
  const refused = parseLastPrune(JSON.stringify({ at: report.at, dryRun: false, failed: true, applyError: null, refused: "the pool is locked by build-base-image (pid 42)", targets: {}, plannedBytes: 0, freedBytes: 0, disks: [] }));
  assert.equal(refused.failed, true);
  assert.equal(refused.reason, "the pool is locked by build-base-image (pid 42)");
  assert.deepEqual(refused.targets, []);
  assert.equal(parseLastPrune(JSON.stringify({ ...report, failed: true, applyError: "EACCES: permission denied, unlink" })).reason, "EACCES: permission denied, unlink");
  assert.match(parseLastPrune("[]").error, /not a prune report/);
  assert.match(parseLastPrune("{").error, /not JSON/);
});

test("PRN-R9: the home page shows each disk entry, its use and free space, and why one can't be read; entries are never added up", () => {
  const page = home({ disks: RECORD });
  assert.match(page, /<h2>Disks<\/h2>/);
  assert.match(page, /root.*\/srv\/nbs.*40\.0 GiB used of 100\.0 GiB.*55\.0 GiB free/s);
  assert.match(page, /archive.*class="problem">[^<]*ENOENT/s);
  assert.match(page, /pool default.*20\.0 GiB used of 50\.0 GiB.*30\.0 GiB free/s);
  assert.match(page, /libvirt's figure as of its last pool refresh/, "PRN-D14: the pool's figure is not live");
  assert.doesNotMatch(page, /\b(60|85|150)\.0 GiB/, "no sum over entries that may share a filesystem");
  // PRN-D14's label sits on the pool's row, and only there.
  assert.match(page, /<tr><td>pool default<\/td>(?:(?!<\/tr>).)*libvirt's figure as of its last pool refresh/s);
  assert.doesNotMatch(home({ disks: { ...RECORD, disks: RECORD.disks.slice(0, 1) } }), /last pool refresh/);
});

test("PRN-R9: the record's age is shown; an old record says the hourly service may not be running", () => {
  assert.match(home({ disks: RECORD }), /recorded 2 hours ago/);
  assert.doesNotMatch(home({ disks: RECORD }), /nbs-hourly\.timer/, "a record 2 hours old is not flagged");
  const old = home({ disks: { ...RECORD, at: "2026-12-08T09:30:00.000Z" } });
  assert.match(old, /class="problem">[^<]*recorded 4 hours ago[^<]*nbs-hourly\.timer/);
  const fresh = home({ disks: { ...RECORD, at: "2026-12-08T13:59:00.000Z" } });
  assert.match(fresh, /recorded 1 minute ago|recorded under an hour ago/);
  assert.doesNotMatch(fresh, /nbs-hourly\.timer/);
});

test("PRN-R9: no record yet, or one that can't be read, is said", () => {
  assert.match(home({ disks: null }), /not recorded yet: the hourly service writes it/);
  assert.match(home({}), /not recorded yet/, "a page built without the facts still renders");
  assert.match(home({ disks: { error: "not JSON" } }), /class="problem">[^<]*not JSON/);
});

test("PRN-R9: the last prune: when, dry or real, freed per target, and a failed one flagged", () => {
  const real = home({ lastPrune: { at: "2026-12-08T13:00:00.000Z", dryRun: false, failed: false, targets: [{ target: "base-images", bytes: 6 * GIB, notPruned: 0 }] } });
  assert.match(real, /Last prune: 2026-12-08T13:00:00\.000Z \(1 hour ago\), real/);
  assert.match(real, /base-images: 6\.0 GiB freed/);
  const dry = home({ lastPrune: { at: "2026-12-08T13:00:00.000Z", dryRun: true, failed: true, targets: [{ target: "base-images", bytes: 2 * GIB, notPruned: 1 }] } });
  assert.match(dry, /dry run/);
  assert.match(dry, /base-images: would free 2\.0 GiB/);
  assert.match(dry, /class="problem">[^<]*not pruned/);
  const refusedPage = home({ lastPrune: { at: "2026-12-08T13:00:00.000Z", dryRun: false, failed: true, reason: "the pool is locked by build-base-image (pid 42)", targets: [] } });
  assert.match(refusedPage, /class="problem">[^<]*the pool is locked by build-base-image \(pid 42\)/);
  const failedPage = home({ lastPrune: { at: "2026-12-08T13:00:00.000Z", dryRun: false, failed: true, reason: null, targets: [{ target: "ui-runs", bytes: 0, notPruned: 0 }] } });
  assert.match(failedPage, /class="problem">[^<]*fail/);
  assert.match(home({ lastPrune: null }), /No prune yet/);
  assert.match(home({ lastPrune: { error: "not JSON" } }), /class="problem">[^<]*not JSON/);
});

test("PRN-R9, UI-R7: the page offers prune as a dry run, its form carrying only the token and the action", () => {
  const page = home({ disks: RECORD });
  const form = page.match(/<form[^>]*>(?:(?!<\/form>).)*name="action" value="prune"(?:(?!<\/form>).)*<\/form>/s)?.[0];
  assert.ok(form, "a prune form");
  assert.deepEqual([...form.matchAll(/name="([^"]+)"/g)].map((match) => match[1]).sort(), ["action", "token"]);
  assert.match(form, /prune \(dry run\)/);
});

test("PRN-R9: every value from the records is escaped", () => {
  const page = home({
    disks: { at: RECORD.at, disks: [{ what: "<b>root</b>", path: "/srv/<i>", error: "<script>x</script>" }] },
    lastPrune: { at: "<at>", dryRun: false, failed: false, targets: [{ target: "<t>", bytes: 0, notPruned: 0 }] },
  });
  assert.doesNotMatch(page, /<b>root|<i>|<script>x|<at>|<t>/);
  assert.match(page, /&lt;b&gt;root/);
});

test("PRN-D15 (S6 review): prune's real-run button and page are named prune, never nbs", () => {
  const dry = uiAction({ action: "prune" }, context);
  assert.equal(realLabel(dry), "prune");
  assert.equal(realLabel(uiAction({ action: "start", target: "shop" }, context)), "nbs start shop");
  const end = runPageEnd({ status: 0 }, { ...realOffer(dry, { status: 0 }), label: realLabel(dry), realToken: "r", formToken: "f" }, "prune");
  assert.match(end, /Run for real: prune</);
  assert.match(end, /prune exited with 0/);
});

test("PRN-D15 (S6 review): prune's real run works out its plan again: the page never promises the dry run's plan", () => {
  const dry = uiAction({ action: "prune" }, context);
  const end = runPageEnd({ status: 0 }, { ...realOffer(dry, { status: 0 }), label: "prune", realToken: "r", formToken: "f" }, "prune");
  assert.match(end, /works out its plan again under the pool's lock/);
  assert.doesNotMatch(end, /The plan above is what a real run does now/);
  const start = uiAction({ action: "start", target: "shop" }, context);
  assert.match(runPageEnd({ status: 0 }, { ...realOffer(start, { status: 0 }), label: "nbs start shop", realToken: "r", formToken: "f" }), /The plan above is what a real run does now/);
});

test("PRN-R9 (S6 review): a disks record dated ahead of the clock is a problem, never a fresh one", () => {
  const page = home({ disks: { ...RECORD, at: "2026-12-09T14:00:00.000Z" } });
  assert.match(page, /class="problem">[^<]*recorded in the future[^<]*check the clock/);
  assert.doesNotMatch(home({ disks: { ...RECORD, at: "2026-12-08T14:02:00.000Z" } }), /in the future/, "a little clock drift is not flagged");
});
