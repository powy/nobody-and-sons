// RMT-R8: the lines of the log of remote acts, what becomes of a refusal, and the page /devices, without a file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTS_SHOWN, giveOwnLine, latestActs, parseActs, parseRefusals, REFUSALS_SHOWN, routeForLog } from "./ui-audit.ts";
import type { ActLine, OwnLines, RefusalLine } from "./ui-audit.ts";
import { devicesPage } from "./ui-devices-page.ts";
import type { DevicesFacts } from "./ui-devices-page.ts";
import { issueRealToken, uiAction, whatIsAsked } from "./ui-actions.mjs";
import { renderHome } from "./ui.mjs";
import type { Device } from "./ui-pairing.ts";

const UNKNOWN = "result unknown: the server stopped";
const line = (id: string, fields: Partial<ActLine> = {}): ActLine => ({ id, time: "2027-01-02T10:00:00.000Z", device: "phone", login: "me@example.com", what: "nbs stop shop", project: "shop", result: null, ...fields });
const text = (...lines: unknown[]) => lines.map((each) => `${JSON.stringify(each)}\n`).join("");

test("RMT-R8: an act's two lines are one act, with its start and its result; a pairing's one line stands alone", () => {
  const lines = [line("a"), line("p", { what: "pair", project: null, result: "paired, to read" }), line("a", { time: "2027-01-02T10:05:00.000Z", result: "exited with 0" })];
  assert.deepEqual(latestActs(lines, undefined), [lines[1], { ...lines[0], result: "exited with 0" }], "newest first, by their start");
});

test("RMT-R8: an act without its second line is running only when it is the command running", () => {
  const lines = [line("old"), line("now")];
  assert.deepEqual(latestActs(lines, "now").map(({ result }) => result), ["running", UNKNOWN]);
  assert.deepEqual(latestActs(lines, undefined).map(({ result }) => result), [UNKNOWN, UNKNOWN]);
  assert.equal(latestActs([line("now"), line("now", { result: "exited with 1" })], "now")[0].result, "exited with 1");
});

test("RMT-R8: the last 200 acts are kept, not the last 200 lines; an act whose first line was cut off is still one", () => {
  const ids = Array.from({ length: 205 }, (_, index) => `act-${index}`);
  const shown = latestActs(ids.flatMap((id) => [line(id), line(id, { result: "exited with 0" })]), undefined);
  assert.equal(ACTS_SHOWN, 200);
  assert.deepEqual([shown.length, shown[0].id, shown.at(-1)?.id], [200, "act-204", "act-5"]);
  const cut = line("cut", { result: "exited with 0" });
  assert.deepEqual(latestActs([cut], undefined), [cut]);
});

test("RMT-R8: a line that isn't one is counted, and the lines after it are read", () => {
  const good = line("a");
  const other = line("b", { project: null });
  const bad = [{ ...good, id: 3 }, { ...good, time: "yesterday" }, { ...good, device: null }, { ...good, login: undefined }, { ...good, what: 1 }, { ...good, project: 1 }, { ...good, result: false }, [], null];
  assert.deepEqual(parseActs(`${text(good)}{"id":"torn\n${text(...bad, other)}`), { lines: [good, other], unreadable: bad.length + 1 });
  assert.deepEqual(parseActs(""), { lines: [], unreadable: 0 });
  const refused: RefusalLine[] = [{ time: good.time, login: "me@example.com", device: null, route: "/pair" }, { time: good.time, count: 3 }];
  assert.deepEqual(parseRefusals(`${text(...refused)}no\n${text({ time: good.time }, { time: good.time, count: "3" }, { ...refused[0], route: 1 })}`), { lines: refused, unreadable: 4 });
});

test("RMT-R8: a refusal's address is one of a fixed list, or other", () => {
  for (const path of ["/", "/run", "/pair", "/devices"]) assert.equal(routeForLog(path), path);
  for (const path of ["/pair/CDFHJ-KMPQR", "/runs/x.log", "/reports/shop/x.md", "/RUN", "", null]) assert.equal(routeForLog(path), "other", String(path));
});

test("RMT-R8: ten refusals a minute at most get a line of their own, whatever the minute", () => {
  const give = (given: OwnLines, at: number): OwnLines => giveOwnLine(given, at) ?? assert.fail(`no line at ${at}`);
  const none: OwnLines = [];
  const ten = Array.from({ length: 10 }, (_, index) => index * 1000).reduce(give, none);
  assert.equal(giveOwnLine(ten, 9500), null);
  assert.equal(giveOwnLine(ten, 59_999), null);
  const eleventh = give(ten, 60_000);
  assert.equal(giveOwnLine(eleventh, 60_500), null, "only the first of the ten is a minute old");
  assert.ok(giveOwnLine(eleventh, 61_000));
  assert.equal(none.length, 0, "what was given is left as it was");
});

const context = { projects: [{ name: "shop", owner: "me", repo: "shop" }], hostName: "box" };
test("RMT-R8: what a form asks is named as its run is, with its project, even when it can't start", () => {
  const dry = uiAction({ action: "stop", target: "shop" }, context);
  const { pending } = issueRealToken(new Map(), dry, { now: 0, token: "t" });
  const asked: [object, object][] = [
    [{ action: "stop", target: "shop" }, { what: "nbs stop shop --dry-run", project: "shop" }],
    [{ action: "review-prepare-all" }, { what: "nbs review prepare", project: null }],
    [{ action: "prune" }, { what: "prune --dry-run", project: null }],
    [{ real: "t" }, { what: "nbs stop shop", project: "shop" }],
    [{ real: "used" }, { what: "a real run", project: null }],
    [{ action: "project-init", target: "me/new-site" }, { what: "nbs project init me/new-site --dry-run", project: "new-site" }],
    [{ action: "project-init", target: "<b>not an address</b>" }, { what: "project-init", project: null }],
  ];
  for (const [fields, expected] of asked) assert.deepEqual(whatIsAsked(pending, fields, context), expected, JSON.stringify(fields));
});

const device: Device = { id: "1", name: "phone", login: "me@example.com", rights: "actions", secretHash: "ab".repeat(32), created: "2027-01-01T09:30:10.000Z", lastSeen: "2027-01-02T08:15:20.000Z" };
const facts: DevicesFacts = {
  devices: { ok: true, devices: [device] },
  acts: { ok: true, lines: [line("a"), line("a", { result: "exited with 0" }), line("b", { what: "nbs start", device: "watch", login: "you@example.com", project: "blog" })], unreadable: 0 },
  refusals: { ok: true, lines: [{ time: "2027-01-02T09:00:01.000Z", login: "me@example.com", device: "tablet", route: "/run" }, { time: "2027-01-02T09:01:02.000Z", count: 12 }], unreadable: 0 },
  running: "b",
};
const empty: DevicesFacts = { devices: { ok: true, devices: [] }, acts: { ok: true, lines: [], unreadable: 0 }, refusals: { ok: true, lines: [], unreadable: 0 }, running: undefined };

test("RMT-R8: /devices shows the devices, then the acts, then the refusals, and no form nor anything of a secret", () => {
  const page = devicesPage(facts);
  const order = ["phone", "2027-01-01 09:30", "2027-01-02 08:15", "nbs start", "running", "nbs stop shop", "exited with 0", "2027-01-02 09:01:02", "12", "2027-01-02 09:00:01", "tablet", "/run"];
  // Each looked for after the one before: what is missing, or out of order, is at -1.
  order.reduce((from, each) => {
    const at = page.indexOf(each, from);
    assert.ok(at >= 0, `${each}, after ${from} in ${page}`);
    return at + each.length;
  }, 0);
  const [devices, acts] = page.split("nbs start");
  for (const said of ["phone", "me@example.com", "actions"]) assert.ok(devices.includes(said), said);
  const first = acts.split("</tr>")[0];
  for (const said of ["watch", "you@example.com", "blog", "2027-01-02 10:00"]) assert.ok(first.includes(said), `${said} in ${first}`);
  assert.match(page, /href="\/"/);
  assert.match(page, /data-label="Result"/, "a card on a phone (RMT-R9)");
  assert.doesNotMatch(page, /<form|<button|style=/);
  assert.ok(!page.includes(device.secretHash));
});

test("RMT-R8: /devices says when there is nothing, when a file can't be read, and how many lines can't be", () => {
  const nothing = devicesPage(empty);
  for (const said of [/No device is paired/, /No act yet/, /No refusal/]) assert.match(nothing, said);
  const broken = devicesPage({ devices: { ok: false, why: "store <broken>" }, acts: { ok: false, why: "acts broken" }, refusals: { ok: false, why: "refusals broken" }, running: undefined });
  for (const said of ["store &lt;broken&gt;", "acts broken", "refusals broken"]) assert.ok(broken.includes(said), said);
  assert.doesNotMatch(broken, /No device is paired|No act yet|No refusal/);
  assert.match(devicesPage({ ...empty, acts: { ok: true, lines: [], unreadable: 3 } }), /class="problem">[^<]*\b3\b/);
});

test("RMT-R8: /devices shows the 50 newest refusals, and everything it shows is escaped", () => {
  const many: RefusalLine[] = Array.from({ length: 51 }, (_, index) => ({ time: "2027-01-02T09:00:00.000Z", login: `<i>no${index}@x`, device: "<d>", route: "other" }));
  const page = devicesPage({
    devices: { ok: true, devices: [{ ...device, name: "<u>", login: "<l>" }] },
    acts: { ok: true, lines: [line("x", { what: "<b>", device: "<u>", login: "<l>", project: "<p2>", result: "<r>" })], unreadable: 0 },
    refusals: { ok: true, lines: many, unreadable: 0 },
    running: undefined,
  });
  assert.equal(REFUSALS_SHOWN, 50);
  assert.ok(page.includes("no50@x") && page.includes("no1@x") && !page.includes("no0@x"), page);
  assert.doesNotMatch(page, /<(b|u|l|r|i|d|p2)>/);
});

test("RMT-R8: the home page links /devices when remote access is on, for every browser", () => {
  const home = { hostName: "box", memAvailableKiB: 1, factory: { baseImage: true }, projects: [], disks: null, lastPrune: null };
  for (const formToken of ["t", null]) {
    assert.match(renderHome({ ...home, formToken, remoteAccess: true }), /href="\/devices"/);
    assert.doesNotMatch(renderHome({ ...home, formToken, remoteAccess: false }), /\/devices/);
  }
});
