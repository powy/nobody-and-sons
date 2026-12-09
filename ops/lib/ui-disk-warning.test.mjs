// HRLY-D12: the interface's home page shows the disk warnings at its top, before the projects.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderHome } from "./ui.mjs";

const GIB = 2 ** 30;
const NOW = new Date("2026-12-09T14:00:00Z");
const home = (disks) => renderHome({ hostName: "box", memAvailableKiB: 1024 * 1024, factory: { baseImage: true }, projects: [], formToken: "tok", runs: [], now: NOW, disks });
const fresh = (freeGiB, what = "root") => ({ at: "2026-12-09T13:30:00.000Z", disks: [{ what, path: "/srv/nbs", totalBytes: 100 * GIB, usedBytes: (100 - freeGiB) * GIB, freeBytes: freeGiB * GIB }] });

test("HRLY-D12: a low disk is a warning at the top of the home page, before the projects", () => {
  const page = home(fresh(3));
  const warning = page.search(/class="problem">[^<]*low disk space[^<]*root/);
  assert.ok(warning > 0, "the warning is shown as a problem");
  assert.ok(warning < page.indexOf("<h2>Projects</h2>"), "above the projects, seen without scrolling");
});

test("HRLY-D12: room everywhere, no warning; the Disks section is unchanged", () => {
  const page = home(fresh(50));
  assert.doesNotMatch(page, /low disk space|Disk warning/);
  assert.match(page, /<h2>Disks<\/h2>/);
});

test("HRLY-D12: no record is a warning at the top too", () => {
  const page = home(null);
  assert.ok(page.search(/class="problem">[^<]*not recorded yet/) < page.indexOf("<h2>Projects</h2>"));
  assert.ok(page.search(/class="problem">[^<]*not recorded yet/) > 0);
});

test("HRLY-D12: the warning's text is escaped", () => {
  const page = home(fresh(3, "<b>root</b>"));
  assert.doesNotMatch(page, /<b>root<\/b>/);
  assert.match(page, /&lt;b&gt;root&lt;\/b&gt;/);
});
