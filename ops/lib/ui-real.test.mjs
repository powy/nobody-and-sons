import { test } from "node:test";
import assert from "node:assert/strict";
import { REAL_TOKEN_MINUTES, issueRealToken, realOffer, redeemRealToken, runFileName, runPageEnd, runningFromMarker, startReal, terminalLines, uiAction } from "./ui-actions.mjs";

const projects = [{ name: "shop", owner: "me", repo: "shop-site" }];
const context = { projects, hostName: "box" };
const dry = (request) => uiAction(request, context);
const NOW = Date.parse("2026-12-04T13:00:00Z");
const MINUTE = 60 * 1000;

test("UI-R7: after a dry run of start or stop that ended with exit 0, a real run is offered", () => {
  for (const action of ["start", "stop"]) assert.equal(realOffer(dry({ action, target: "shop" }), { status: 0 }).kind, "real", action);
});

test("UI-R7: a dry run that didn't end with exit 0 offers nothing", () => {
  for (const result of [{ status: 1 }, { status: null, signal: "SIGTERM" }, { status: null, timedOut: true }, { error: "ENOENT" }]) {
    assert.equal(realOffer(dry({ action: "start", target: "shop" }), result).kind, "none", JSON.stringify(result));
    assert.equal(realOffer(dry({ action: "factory-update" }), result).kind, "none", JSON.stringify(result));
  }
});

test("UI-R8: a command with a root step is never offered as a real run: its terminal lines are shown instead", () => {
  for (const request of [{ action: "factory-update" }, { action: "project-update", target: "shop" }, { action: "project-init", target: "me/shop-site" }]) {
    assert.equal(realOffer(dry(request), { status: 0 }).kind, "terminal", JSON.stringify(request));
  }
});

test("UI-R7: the real-run token is tied to the command, target and host, and valid 10 minutes", () => {
  assert.equal(REAL_TOKEN_MINUTES, 10);
  const { pending, token } = issueRealToken(new Map(), dry({ action: "stop", target: "shop" }), { now: NOW, token: "real-token-1" });
  assert.equal(token, "real-token-1");
  const redeemed = redeemRealToken(pending, "real-token-1", { now: NOW + 9 * MINUTE, hostName: "box" });
  assert.equal(redeemed.ok, true);
  assert.deepEqual(redeemed.action.args, ["stop", "shop", "--host", "box"]);
  assert.equal(redeemed.action.label, "nbs stop shop");
  assert.equal(redeemed.action.dryRun, false);
});

test("UI-R7: the token is used up when the real run starts: a second use is refused", () => {
  const { pending } = issueRealToken(new Map(), dry({ action: "start", target: "shop" }), { now: NOW, token: "t1" });
  const first = redeemRealToken(pending, "t1", { now: NOW, hostName: "box" });
  assert.equal(first.ok, true);
  assert.equal(first.pending.has("t1"), false);
  assert.equal(redeemRealToken(first.pending, "t1", { now: NOW, hostName: "box" }).ok, false);
});

test("UI-R7: an unknown, expired or other host's token runs nothing", () => {
  const { pending } = issueRealToken(new Map(), dry({ action: "start", target: "shop" }), { now: NOW, token: "t1" });
  for (const [token, now, hostName] of [["nope", NOW, "box"], ["t1", NOW + 11 * MINUTE, "box"], ["t1", NOW, "other"], [undefined, NOW, "box"]]) {
    const redeemed = redeemRealToken(pending, token, { now, hostName });
    assert.equal(redeemed.ok, false, JSON.stringify([token, now - NOW, hostName]));
    assert.match(redeemed.error, /\S/);
  }
});

test("UI-R7: issuing a token drops the expired ones, and never changes the map it was given", () => {
  const first = issueRealToken(new Map(), dry({ action: "start", target: "shop" }), { now: NOW, token: "old" });
  const second = issueRealToken(first.pending, dry({ action: "stop", target: "shop" }), { now: NOW + 11 * MINUTE, token: "new" });
  assert.deepEqual([...second.pending.keys()], ["new"]);
  assert.deepEqual([...first.pending.keys()], ["old"]);
});

test("UI-R7: a token can't be issued for a dry run that offers no real run", () => {
  assert.throws(() => issueRealToken(new Map(), dry({ action: "factory-update" }), { now: NOW, token: "x" }));
});

test("UI-R10: a real run's file says real", () => {
  const { pending } = issueRealToken(new Map(), dry({ action: "start", target: "shop" }), { now: NOW, token: "t1" });
  const { action } = redeemRealToken(pending, "t1", { now: NOW, hostName: "box" });
  assert.equal(runFileName(new Date(NOW), action), "2026-12-04T13-00-00-000Z_start_shop_real.log");
});

const where = { repoDir: "/r", userNode: "/usr/bin/node", factoryNode: "/opt/nbs/node/bin/node" };

test("UI-R8: the terminal lines: first the one nbs line that runs every step in order, then the sudo lines of the root steps", () => {
  const lines = terminalLines(dry({ action: "project-update", target: "shop" }), { ...where, hostName: "box" });
  assert.equal(lines.nbsLine, "node /r/ops/nbs.mjs project update shop --host box");
  assert.deepEqual(lines.sudoLines, [
    "sudo /opt/nbs/node/bin/node /r/ops/install-host.mjs --host box",
    "sudo /opt/nbs/node/bin/node /r/ops/add-project.mjs shop --host box",
    "sudo /opt/nbs/node/bin/node /r/ops/authorize-vm.mjs shop --host box",
    "sudo /opt/nbs/node/bin/node /r/ops/vm-log-key.mjs shop --host box",
  ]);
});

test("UI-R8: factory update's root steps, the firewall without --host as the script takes none", () => {
  const lines = terminalLines(dry({ action: "factory-update" }), { ...where, hostName: "box" });
  assert.equal(lines.nbsLine, "node /r/ops/nbs.mjs factory update --host box");
  assert.deepEqual(lines.sudoLines, ["sudo /opt/nbs/node/bin/node /r/ops/install-host.mjs --host box", "sudo /opt/nbs/node/bin/node /r/ops/vm-firewall.mjs"]);
});

test("UI-R8: project init names the declared project matching the address; before install-host, sudo uses your node", () => {
  const lines = terminalLines(dry({ action: "project-init", target: "https://github.com/me/shop-site.git" }), { ...where, factoryNode: null, hostName: "box" });
  assert.equal(lines.nbsLine, "node /r/ops/nbs.mjs project init me/shop-site --host box");
  assert.equal(lines.sudoLines[1], "sudo /usr/bin/node /r/ops/add-project.mjs shop --host box");
});

test("UI-R7: the end of a dry run offering a real run has one POST form with both tokens, and says what it will run", () => {
  const end = runPageEnd({ status: 0 }, { kind: "real", label: "nbs stop shop", realToken: "rt", formToken: "ft" });
  const forms = end.match(/<form[^>]*>[\s\S]*?<\/form>/g) ?? [];
  assert.equal(forms.length, 1);
  assert.match(forms[0], /method="post"/);
  assert.match(forms[0], /name="token" value="ft"/);
  assert.match(forms[0], /name="real" value="rt"/);
  assert.match(end, /nbs stop shop/);
});

test("UI-R8: the end of a root command's dry run shows its lines to copy, escaped, the nbs line first, and no form", () => {
  const end = runPageEnd({ status: 0 }, { kind: "terminal", nbsLine: "node /r/ops/nbs.mjs factory update --host b<x>", sudoLines: ["sudo /n /r/ops/install-host.mjs"] });
  assert.doesNotMatch(end, /<form/);
  assert.match(end, /b&lt;x&gt;/);
  assert.ok(end.indexOf("nbs.mjs factory update") < end.indexOf("install-host.mjs"));
  assert.match(end, /sudo/);
});

test("UI-R5, UI-R7: a real run's end offers nothing more", () => {
  assert.doesNotMatch(runPageEnd({ status: 0 }, { kind: "none" }), /<form/);
});

test("UI-R7: a real run offers no further real run, even when it ends with exit 0", () => {
  const { pending } = issueRealToken(new Map(), dry({ action: "start", target: "shop" }), { now: NOW, token: "t1" });
  const { action } = redeemRealToken(pending, "t1", { now: NOW, hostName: "box" });
  assert.equal(realOffer(action, { status: 0 }).kind, "none");
});

test("UI-R7, UI-R9: a real run refused because another command runs keeps its token; one admitted uses it up", () => {
  const { pending } = issueRealToken(new Map(), dry({ action: "stop", target: "shop" }), { now: NOW, token: "t1" });
  const busy = startReal(pending, { label: "nbs start shop", started: "x" }, "t1", { now: NOW, hostName: "box" });
  assert.equal(busy.ok, false);
  assert.equal(busy.status, 409);
  assert.equal(busy.pending, pending);
  assert.equal(busy.pending.has("t1"), true);
  const started = startReal(pending, null, "t1", { now: NOW, hostName: "box" });
  assert.equal(started.ok, true);
  assert.equal(started.pending.has("t1"), false);
  assert.equal(started.action.label, "nbs stop shop");
  const unknown = startReal(pending, null, "nope", { now: NOW, hostName: "box" });
  assert.equal(unknown.status, 403);
});

const BOOT = "boot-1";
const marker = (fields) =>
  JSON.stringify({ bootId: BOOT, holder: { pid: 100, start: "s100" }, pgid: 4242, pgidStart: "s4242", label: "nbs stop shop", started: "2026-12-04T13:00:00Z", ...fields });
const probe = (alive, now = NOW) => ({ bootId: BOOT, startTimeOf: (pid) => alive[pid] ?? null, now, markerPath: "/s/nbs/ui-runs/running.json" });

test("UI-D10: a command left by a killed server counts as running while its group leader lives, the same process as recorded", () => {
  const running = runningFromMarker(marker(), probe({ 4242: "s4242" }));
  assert.equal(running.label, "nbs stop shop");
  assert.equal(running.pgid, 4242);
  assert.equal(running.overdue, false);
  // Left by an earlier server: the page names the marker, to remove by hand if ever needed.
  assert.match(running.started, /running\.json/);
});

test("UI-D10: a marker from before a reboot, or naming a process ID reused by another process, is stale", () => {
  assert.equal(runningFromMarker(marker({ bootId: "boot-0" }), probe({ 4242: "s4242" })), null);
  assert.equal(runningFromMarker(marker(), probe({ 4242: "other-start" })), null);
  assert.equal(runningFromMarker(marker(), probe({})), null);
});

test("UI-D10: while the server that wrote it lives, the marker holds even before the command's group is known", () => {
  const starting = marker({ pgid: null, pgidStart: null, label: "nbs start shop" });
  const running = runningFromMarker(starting, probe({ 100: "s100" }));
  assert.equal(running.label, "nbs start shop");
  assert.equal(running.pgid, null);
});

test("UI-D9, UI-D10: a left-behind command past its time limit is reported overdue, to be stopped like any other", () => {
  const late = NOW + 61 * MINUTE;
  const running = runningFromMarker(marker({ started: new Date(NOW).toISOString() }), probe({ 4242: "s4242" }, late));
  assert.equal(running.overdue, true);
});

test("UI-D10: a marker that isn't one is ignored", () => {
  for (const text of [null, "", "not json", JSON.stringify({ label: "x" }), marker({ pgid: "1; rm" }), marker({ pgid: 0 }), marker({ pgid: -1 }), marker({ pgid: 1.5 }), marker({ pgid: 1 }), marker({ label: 3 }), marker({ pgidStart: null }), marker({ holder: { pid: 100, start: null } })]) {
    assert.equal(runningFromMarker(text, probe({ 4242: "s4242", 100: "s100", 1: "s1" })), null, String(text));
  }
});

test("UI-R7: a real run admitted ends every other offer: the plans they showed may no longer hold", () => {
  const first = issueRealToken(new Map(), dry({ action: "stop", target: "shop" }), { now: NOW, token: "t1" });
  const second = issueRealToken(first.pending, dry({ action: "start", target: "shop" }), { now: NOW, token: "t2" });
  const started = startReal(second.pending, null, "t1", { now: NOW, hostName: "box" });
  assert.equal(started.ok, true);
  assert.equal(started.pending.size, 0);
});

test("UI-R8: project init finds the declared project the way nbs does, whatever the address's case", () => {
  const lines = terminalLines(dry({ action: "project-init", target: "Me/Shop-Site" }), { ...where, hostName: "box" });
  assert.equal(lines.sudoLines[1], "sudo /opt/nbs/node/bin/node /r/ops/add-project.mjs shop --host box");
});
