// The interface's "prepare review" buttons and the reports they link (spec docs/specs/PRV-prepare-review.md, PRV-S3,
// PRV-R7): the actions, the home page's buttons, which report a request may read, and the reports a run wrote. Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { realOffer, runFileName, uiAction } from "./ui-actions.mjs";
import { renderHome } from "./ui.mjs";
import { reportLinksHtml, reportRequest, reportsSince } from "./ui-reports.ts";

const PROJECTS = [{ name: "shop" }, { name: "blog" }];
const context = { projects: PROJECTS, hostName: "box" };

test("PRV-R7, PRV-D10: prepare review, for one project or every one, is a real run at once, and its end offers no other", () => {
  const one = uiAction({ action: "review-prepare", target: "shop" }, context);
  assert.equal(one.ok, true, one.error);
  assert.equal(one.dryRun, false);
  assert.deepEqual(one.command, ["review", "prepare", "shop"]);
  assert.deepEqual(one.args, ["review", "prepare", "shop", "--host", "box"]);
  assert.equal(one.label, "nbs review prepare shop");
  assert.match(runFileName(new Date("2026-12-11T10:00:00Z"), one), /_review-prepare_shop_real\.log$/);
  assert.match(uiAction({ action: "review-prepare", target: "nope" }, context).error, /not a project declared/);
  const all = uiAction({ action: "review-prepare-all" }, context);
  assert.equal(all.ok, true, all.error);
  assert.equal(all.dryRun, false);
  assert.deepEqual(all.command, ["review", "prepare"]);
  assert.deepEqual(all.args, ["review", "prepare", "--host", "box"]);
  assert.equal(all.label, "nbs review prepare");
  assert.match(uiAction({ action: "review-prepare-all", target: "shop" }, context).error, /takes no target/);
  for (const action of [one, all]) assert.equal(realOffer(action, { status: 0 }).kind, "none");
});

test("PRV-D10, UI-R7: every other button still starts with its dry run", () => {
  for (const request of [
    { action: "start", target: "shop" },
    { action: "stop", target: "shop" },
    { action: "project-update", target: "shop" },
    { action: "factory-update" },
    { action: "project-init", target: "me/new-site" },
    { action: "prune" },
  ]) {
    const action = uiAction(request, context);
    assert.equal(action.dryRun, true, request.action);
    assert.ok(action.args.includes("--dry-run"), request.action);
  }
});

test("PRV-D10: the home page says which buttons show a dry run and that prepare review runs at once", () => {
  const page = renderHome({
    hostName: "box",
    memAvailableKiB: 8 * 1024 * 1024,
    factory: { baseImage: true },
    projects: [{ name: "shop", github: "me/shop", memoryGiB: 4, domainState: "running", branches: [] }],
    formToken: "tok",
    runs: [],
  });
  assert.doesNotMatch(page, /<th>Dry run<\/th>/, "the column also holds a button that runs for real");
  assert.doesNotMatch(page, /Each button shows the command's dry run: nothing is changed\./);
  assert.match(page, /prepare review runs at once/i);
  assert.match(page, /other buttons?[^<]*dry run/i);
});

test("PRV-R7: the home page offers prepare review for every project, and on each project's line for that project", () => {
  const page = renderHome({
    hostName: "box",
    memAvailableKiB: 8 * 1024 * 1024,
    factory: { baseImage: true },
    projects: [
      { name: "shop", github: "me/shop", memoryGiB: 4, domainState: "running", branches: [] },
      { name: "blog", github: "me/blog", memoryGiB: 2, domainState: null, branches: [] },
    ],
    formToken: "tok",
    runs: [],
  });
  assert.equal(page.match(/name="action" value="review-prepare-all"/g)?.length, 1);
  for (const name of ["shop", "blog"]) assert.match(page, new RegExp(`name="action" value="review-prepare"><input type="hidden" name="target" value="${name}"><button>prepare review</button>`));
});

test("PRV-R7: a report is read only by its declared project and a report's name; anything else is no report", () => {
  assert.deepEqual(reportRequest("shop/2026-12-11T100000Z.md", PROJECTS), { project: "shop", name: "2026-12-11T100000Z.md" });
  assert.deepEqual(reportRequest("shop/2026-12-11T100000Z-2.md", PROJECTS), { project: "shop", name: "2026-12-11T100000Z-2.md" });
  assert.deepEqual(reportRequest("blog/2026-12-11T100000Z-push.md", PROJECTS), { project: "blog", name: "2026-12-11T100000Z-push.md" });
  for (const path of ["other/2026-12-11T100000Z.md", "shop/../blog/2026-12-11T100000Z.md", "shop/prepared.json", "shop/.prepare.lock", "../2026-12-11T100000Z.md", "shop/2026-12-11T100000Z.md/x", "shop", "shop/%2e%2e", "shop//2026-12-11T100000Z.md"])
    assert.equal(reportRequest(path, PROJECTS), null, path);
});

test("PRV-R7: after a real run, the reports it wrote: prepare reports (not push ones) written since it started, by project then name", () => {
  const since = Date.parse("2026-12-11T10:00:00Z");
  const entries = [
    { project: "shop", name: "2026-12-11T095959Z.md", mtimeMs: since - 1000 },
    { project: "shop", name: "2026-12-11T100001Z.md", mtimeMs: since + 1000 },
    { project: "blog", name: "2026-12-11T100002Z.md", mtimeMs: since + 2000 },
    { project: "blog", name: "2026-12-11T100003Z-push.md", mtimeMs: since + 3000 },
    { project: "blog", name: "prepared.json", mtimeMs: since + 3000 },
  ];
  assert.deepEqual(reportsSince(entries, since), [
    { project: "blog", name: "2026-12-11T100002Z.md" },
    { project: "shop", name: "2026-12-11T100001Z.md" },
  ]);
  // Review of PRV-S3: a second's other reports (-2) are this run's, a push one never; mtime in whole seconds (some
  // filesystems) still finds a report written in the second the run started.
  const more = [
    { project: "shop", name: "2026-12-11T100001Z-2.md", mtimeMs: since + 1500 },
    { project: "shop", name: "2026-12-11T100001Z-push-2.md", mtimeMs: since + 1500 },
    { project: "blog", name: "2026-12-11T100000Z.md", mtimeMs: since },
  ];
  assert.deepEqual(reportsSince(more, since + 600), [
    { project: "blog", name: "2026-12-11T100000Z.md" },
    { project: "shop", name: "2026-12-11T100001Z-2.md" },
  ]);
  assert.deepEqual(reportsSince([{ project: "shop", name: "2026-12-11T095959Z.md", mtimeMs: since - 1 }], since + 600), []);
  const html = reportLinksHtml([{ project: "shop", name: "2026-12-11T100001Z.md" }]);
  assert.match(html, /<a href="\/reports\/shop\/2026-12-11T100001Z\.md">shop: 2026-12-11T100001Z\.md<\/a>/);
  assert.equal(reportLinksHtml([]), "");
});
