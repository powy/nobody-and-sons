import { test } from "node:test";
import assert from "node:assert/strict";
import { RUNS_SHOWN, RUN_TIMEOUT_MINUTES, admitRun, busyPage, checkPost, latestRuns, parseForm, runFileName, runPageChunk, runPageEnd, runPageStart, runOutcome, runsDir, uiAction } from "./ui-actions.mjs";
import { renderHome } from "./ui.mjs";

const projects = [{ name: "shop" }, { name: "blog" }];
const context = { projects, hostName: "box" };

test("UI-R4: start, stop and project update run nbs on a declared project, always with --dry-run in this slice", () => {
  assert.deepEqual(uiAction({ action: "start", target: "shop" }, context).args, ["start", "shop", "--dry-run", "--host", "box"]);
  assert.deepEqual(uiAction({ action: "stop", target: "blog" }, context).args, ["stop", "blog", "--dry-run", "--host", "box"]);
  assert.deepEqual(uiAction({ action: "project-update", target: "shop" }, context).args, ["project", "update", "shop", "--dry-run", "--host", "box"]);
  assert.match(uiAction({ action: "start", target: "shop" }, context).label, /^nbs start shop --dry-run/);
});

test("UI-R4: factory update takes no target", () => {
  assert.deepEqual(uiAction({ action: "factory-update" }, context).args, ["factory", "update", "--dry-run", "--host", "box"]);
  assert.equal(uiAction({ action: "factory-update", target: "shop" }, context).ok, false);
});

test("UI-R4: project init takes a GitHub address checked by nbs's own parser, passed on as owner/repo", () => {
  for (const address of ["me/new-site", "https://github.com/me/new-site.git", "git@github.com:me/new-site"]) {
    const action = uiAction({ action: "project-init", target: address }, context);
    assert.equal(action.ok, true, address);
    assert.deepEqual(action.args, ["project", "init", "me/new-site", "--dry-run", "--host", "box"]);
  }
});

test("UI-R4: an unknown action, an undeclared project, or a target that isn't a name or an address is refused", () => {
  for (const request of [
    { action: "destroy", target: "shop" },
    { action: "start", target: "unknown" },
    { action: "start" },
    { action: "start", target: "shop; rm -rf ~" },
    { action: "start", target: "--host" },
    { action: "project-init", target: "not an address" },
    { action: "project-init", target: "me/x --dry-run" },
    { action: "__proto__", target: "shop" },
  ]) {
    const action = uiAction(request, context);
    assert.equal(action.ok, false, JSON.stringify(request));
    assert.match(action.error, /\S/);
  }
});

const formToken = "form-token-0123456789";
const post = (headers, token = formToken) => checkPost({ headers, token, formToken, port: 8738 });

test("UI-R6: a POST needs the form token", () => {
  assert.equal(post({}), null);
  // null, not undefined: undefined would take the parameter's default, the right token.
  for (const token of [null, "", "wrong", `${formToken}x`]) assert.match(post({}, token), /\S/);
});

test("UI-R6: a form posted by a browser from the page itself is accepted", () => {
  // What Chrome and Firefox send for a form on this server's page, under Referrer-Policy: same-origin.
  assert.equal(post({ origin: "http://127.8.7.38:8738", "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate" }), null);
});

test("UI-R6: a POST from another origin, or a browser saying it isn't same-origin, is refused", () => {
  assert.equal(post({ origin: "http://127.8.7.38:8738", "sec-fetch-site": "same-origin" }), null);
  for (const headers of [{ origin: "http://evil.example" }, { origin: "http://127.8.7.38:9000" }, { origin: "null" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "none" }]) {
    assert.match(post(headers), /\S/, JSON.stringify(headers));
  }
});

test("UI-R6: form bodies are read as URL-encoded fields, and a body too long is refused", () => {
  assert.deepEqual(parseForm("action=start&target=shop&token=t"), { action: "start", target: "shop", token: "t" });
  assert.equal(parseForm("x=".padEnd(10000, "a")), null);
  assert.notEqual(parseForm("x=".padEnd(4096, "a")), null);
  assert.equal(parseForm("x=".padEnd(4097, "a")), null);
});

test("UI-R5: the run page starts with the command line, escaped, and keeps the output in a <pre>", () => {
  const start = runPageStart({ label: "nbs start <shop> --dry-run" });
  assert.match(start, /^<!DOCTYPE html>/);
  assert.match(start, /nbs start &lt;shop&gt; --dry-run/);
  assert.match(start, /<pre>$/);
});

test("UI-R5: the run page ends with the exit status, and offers no real run in this slice", () => {
  const ok = runPageEnd({ status: 0 });
  assert.match(ok, /^<\/pre>/);
  assert.match(ok, /exit 0|exited with 0/);
  assert.match(runPageEnd({ status: 1 }), /1/);
  assert.match(runPageEnd({ status: null, signal: "SIGTERM" }), /SIGTERM/);
  assert.doesNotMatch(ok, /<form|<button/);
  assert.match(ok, /href="\/"/);
});

test("UI-R5: the command's output is escaped as it is streamed into the page", () => {
  assert.equal(runPageChunk("<script>&\n"), "&lt;script&gt;&amp;\n");
});

test("UI-R9: an action is admitted when nothing runs, refused with 409 naming the running one otherwise", () => {
  assert.deepEqual(admitRun(null), { ok: true });
  const busy = admitRun({ label: "nbs stop shop --dry-run", started: "2026-12-04T13:00:00Z" });
  assert.equal(busy.ok, false);
  assert.equal(busy.status, 409);
  assert.match(busy.page, /nbs stop shop --dry-run/);
});

test("UI-R4, UI-R7: extra form fields can't turn a dry run into a real one", () => {
  const action = uiAction({ action: "start", target: "shop", real: "1", dryRun: "false", mode: "real" }, context);
  assert.deepEqual(action.args.slice(-3), ["--dry-run", "--host", "box"]);
});

test("UI-R9: while a command runs, the refusal page names it", () => {
  const page = busyPage({ label: "nbs stop shop --dry-run", started: "2026-12-04T13:00:00Z" });
  assert.match(page, /nbs stop shop --dry-run/);
  assert.match(page, /2026-12-04T13:00:00Z/);
});

test("UI-R10: runs are kept in $XDG_STATE_HOME/nbs/ui-runs, or ~/.local/state/nbs/ui-runs", () => {
  assert.equal(runsDir({ XDG_STATE_HOME: "/x/state" }, "/home/me"), "/x/state/nbs/ui-runs");
  assert.equal(runsDir({}, "/home/me"), "/home/me/.local/state/nbs/ui-runs");
  assert.equal(runsDir({ XDG_STATE_HOME: "relative" }, "/home/me"), "/home/me/.local/state/nbs/ui-runs");
});

test("UI-R10: a run file is named by date (to the millisecond: two quick runs never collide), command and target, never from the raw text typed", () => {
  const date = new Date("2026-12-04T13:05:09.123Z");
  assert.equal(runFileName(date, uiAction({ action: "start", target: "shop" }, context)), "2026-12-04T13-05-09-123Z_start_shop_dry-run.log");
  const init = runFileName(date, uiAction({ action: "project-init", target: "https://github.com/me/new-site.git" }, context));
  assert.equal(init, "2026-12-04T13-05-09-123Z_project-init_me-new-site_dry-run.log");
  assert.equal(runFileName(date, uiAction({ action: "factory-update" }, context)), "2026-12-04T13-05-09-123Z_factory-update_dry-run.log");
});

test("UI-R10: the home page links the last 20 runs, newest first, ignoring other files", () => {
  const names = Array.from({ length: 25 }, (_, i) => `2026-12-04T13-${String(i).padStart(2, "0")}-00-000Z_start_shop_dry-run.log`);
  const latest = latestRuns([...names, "notes.txt", "../x.log"]);
  assert.equal(RUNS_SHOWN, 20);
  assert.equal(latest.length, 20);
  assert.equal(latest[0], names[24]);
  assert.ok(!latest.includes("notes.txt"));
  assert.deepEqual(latestRuns(["../x.log", "notes.txt", names[0]]), [names[0]]);
});

const facts = {
  hostName: "box",
  memAvailableKiB: 8 * 1024 * 1024,
  factory: { baseImage: true },
  projects: [{ name: "shop", github: "me/shop", memoryGiB: 4, domainState: "running", branches: [] }],
  formToken,
  runs: ["2026-12-04T13-05-09-123Z_start_shop_dry-run.log"],
};

test("UI-R4, UI-R6: the home page has a POST form per action, each carrying the form token", () => {
  const page = renderHome(facts);
  const forms = page.match(/<form[^>]*>[\s\S]*?<\/form>/g) ?? [];
  assert.ok(forms.length >= 5, String(forms.length));
  for (const form of forms) {
    assert.match(form, /method="post"/);
    assert.match(form, /action="\/run"/);
    assert.match(form, new RegExp(`name="token" value="${formToken}"`));
  }
  for (const action of ["start", "stop", "project-update", "factory-update", "project-init"]) assert.match(page, new RegExp(`value="${action}"`));
});

test("UI-R10: the home page links the runs kept", () => {
  assert.match(renderHome(facts), /href="\/runs\/2026-12-04T13-05-09-123Z_start_shop_dry-run\.log"/);
});

test("UI-R5, UI-R10: the page and the run file say the same thing about how a run ended", () => {
  assert.equal(runOutcome({ status: 0 }), "exited with 0");
  assert.equal(runOutcome({ status: null, signal: "SIGTERM" }), "stopped by SIGTERM");
  assert.equal(runOutcome({ status: null, signal: null, timedOut: true }), `stopped after ${RUN_TIMEOUT_MINUTES} min (time limit)`);
  assert.match(runOutcome({ status: null, signal: null, error: "spawn ENOENT" }), /could not run: spawn ENOENT/);
  assert.match(runPageEnd({ status: null, signal: null, error: "spawn ENOENT" }), /could not run: spawn ENOENT/);
});

test("UI-R5, UI-R10: the page says when the output could not be kept, or was cut short for a slow browser", () => {
  assert.match(runPageEnd({ status: 0, fileError: "ENOSPC" }), /not kept.*ENOSPC/);
  assert.match(runPageEnd({ status: 0, pageSkipped: true }), /run file/);
  assert.doesNotMatch(runPageEnd({ status: 0 }), /not kept|run file/);
});

test("UI-D9: a run stops after its time limit, generous for nbs start and stop", () => {
  assert.equal(RUN_TIMEOUT_MINUTES, 60);
});
