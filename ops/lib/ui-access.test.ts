// RMT-R4, RMT-R11, RMT-R12: the spec's table of requests, the lock of a login, and what the log says of a request for
// another address. No server, no file but the static ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { classifyRequest, countUnknownDevice, hostForLog, isLocked } from "./ui-access.ts";
import type { Access, LoginLocks, RequestFacts } from "./ui-access.ts";
import type { Device, Rights } from "./ui-pairing.ts";
import { stylesheetAddress } from "./ui-static.ts";
import { authorizeRequest } from "./ui.mjs";

const PORT = 8738;
const ME = "me@example.com";
const OTHER = "Other@github";
const remote = { name: "box.tail1234.ts.net", logins: [ME, OTHER] };
const NOW = Date.parse("2027-01-02T10:00:00.000Z");
const MINUTE = 60_000;
const device = (name: string, login: string, secret: string, rights: Rights = "read"): Device => ({
  id: name, name, login, rights, secretHash: createHash("sha256").update(secret).digest("hex"), created: "2027-01-01T10:00:00.000Z", lastSeen: "2027-01-01T10:00:00.000Z",
});
const phone = device("phone", ME, "phone-secret");
const tablet = device("tablet", ME, "tablet-secret", "actions");
const others = device("other", OTHER, "other-secret");
const PHONE = "__Host-nbs-device=phone-secret";
const TABLET = "__Host-nbs-device=tablet-secret";
const UNKNOWN = "__Host-nbs-device=guessed";
const LAUNCH = `nbs_ui_${PORT}=launch-secret`;
const SAME_ORIGIN = { origin: `https://${remote.name}`, "sec-fetch-site": "same-origin" };
const STYLE = stylesheetAddress();
const PAGES = ["/", "/devices", "/runs/2027-01-02T100000Z_stop_shop.log", "/reports/shop/2027-01-02T100000Z.md"];

type Asked = { headers?: Record<string, unknown>; cookie?: string; login?: string } & Partial<Omit<RequestFacts, "headers">>;
/** What a request on the remote name gets: a GET of the home page under an allowed login, unless said otherwise. */
const ask = ({ headers = {}, cookie, login = ME, ...facts }: Asked = {}): Access =>
  classifyRequest({
    remote, port: PORT, method: "GET", path: "/", peer: "127.0.0.1", devices: [phone, tablet, others], locks: new Map(), now: NOW, ...facts,
    headers: { host: remote.name, "tailscale-user-login": login, cookie, ...headers } as IncomingHttpHeaders,
  });
const REFUSED = { kind: "refuse" };
const COUNTED = { kind: "refuse", unknownDeviceOf: ME };
const LOCKED: LoginLocks = new Map([[ME, { unknownAt: [], lockedUntil: NOW + MINUTE }]]);

test("RMT-R4: a device paired by the request's login reads every page by GET", () => {
  for (const path of PAGES) {
    assert.deepEqual(ask({ path, cookie: PHONE }), { kind: "page", device: phone }, path);
    assert.deepEqual(ask({ path, cookie: `a=b; ${LAUNCH}; ${TABLET}` }), { kind: "page", device: tablet }, path);
  }
  assert.deepEqual(ask({ cookie: "__Host-nbs-device=other-secret", login: OTHER }), { kind: "page", device: others });
  assert.deepEqual(ask({ cookie: PHONE, peer: "127.8.7.38" }), { kind: "page", device: phone }, "any loopback address");
});

test("RMT-R4: a device gets the pages and the static files only, and nothing by another method, whatever its rights", () => {
  for (const cookie of [PHONE, TABLET]) {
    assert.equal(ask({ path: STYLE, cookie }).kind, "static");
    for (const path of ["/run", "/runs", "/reports", "/devices/", "/static/0011/ui.css", "/favicon.ico", null]) assert.deepEqual(ask({ path, cookie }), REFUSED, String(path));
    for (const method of ["HEAD", "PUT", "DELETE", "OPTIONS", undefined]) {
      for (const path of [...PAGES, "/run", STYLE]) assert.deepEqual(ask({ method, path, cookie, headers: SAME_ORIGIN }), REFUSED, `${method} ${path}`);
    }
  }
});

/** What a form sent to /run by a device paired to act gets, unless said otherwise. */
const act = (asked: Asked = {}): Access => ask({ method: "POST", path: "/run", cookie: TABLET, ...asked, headers: { ...SAME_ORIGIN, ...asked.headers } });

test("RMT-R7: a form sent to /run by a device paired to act is taken, its login locked or not", () => {
  for (const locks of [new Map(), LOCKED]) assert.deepEqual(act({ locks }), { kind: "action", device: tablet });
});

test("RMT-R7: a form from a device that only reads, or sent anywhere else, is refused and not counted", () => {
  for (const path of [...PAGES, STYLE, "/run/", "/runs", null]) {
    for (const cookie of [PHONE, TABLET]) assert.deepEqual(act({ path, cookie }), REFUSED, `${path} ${cookie}`);
  }
  assert.deepEqual(act({ cookie: PHONE }), REFUSED);
});

test("RMT-R7: a form for /run needs all that a page needs: a loopback peer, an allowed login, a device of that very login", () => {
  for (const asked of [{ peer: "192.168.1.5" }, { headers: { "tailscale-user-login": "you@example.com" } }, { cookie: undefined }, { cookie: LAUNCH }, { devices: null }]) assert.deepEqual(act(asked), REFUSED, JSON.stringify(asked));
  assert.deepEqual(act({ cookie: UNKNOWN }), COUNTED);
  assert.deepEqual(act({ login: OTHER }), { kind: "refuse", unknownDeviceOf: OTHER });
});

test("RMT-R4: a peer that isn't loopback, or a login that isn't allowed, is refused whatever it asks and holds", () => {
  const wrong: [string, Asked][] = [
    ...["192.168.1.5", "100.64.0.1", "10.0.0.1", "127.evil", "", undefined].map((peer): [string, Asked] => [`peer ${peer}`, { peer }]),
    ...[undefined, "", "you@example.com", "ME@example.com", `${ME} `, `${ME}, ${OTHER}`, [ME]].map((login): [string, Asked] => [`login ${login}`, { headers: { "tailscale-user-login": login } }]),
  ];
  for (const [what, asked] of wrong) {
    for (const path of ["/", "/pair", STYLE]) {
      for (const cookie of [PHONE, UNKNOWN, undefined]) assert.deepEqual(ask({ ...asked, path, cookie }), REFUSED, `${what} ${path} ${cookie}`);
      assert.deepEqual(ask({ ...asked, path, method: "POST", headers: { ...SAME_ORIGIN, ...asked.headers } }), REFUSED, `${what} POST ${path}`);
    }
  }
});

test("RMT-R4, RMT-R11: an allowed login alone, as a local process can forge it, or with the launch cookie, gets no page", () => {
  for (const path of [...PAGES, "/run", "/nowhere", null]) {
    for (const cookie of [undefined, "", LAUNCH, "nbs-device=phone-secret"]) assert.deepEqual(ask({ path, cookie }), REFUSED, `${path} ${cookie}`);
  }
  for (const path of ["/", "/run", STYLE]) {
    for (const cookie of [undefined, LAUNCH]) assert.deepEqual(ask({ method: "POST", path, cookie, headers: SAME_ORIGIN }), REFUSED, `POST ${path} ${cookie}`);
  }
});

test("RMT-R4, RMT-R12: an unknown device cookie is refused and counted, another login's device included", () => {
  for (const path of [...PAGES, "/run", "/nowhere", "/static/0011/ui.css", null]) {
    for (const cookie of [UNKNOWN, "__Host-nbs-device=", `__Host-nbs-device=${phone.secretHash}`, "__Host-nbs-device=other-secret"]) assert.deepEqual(ask({ path, cookie }), COUNTED, `${path} ${cookie}`);
  }
  assert.deepEqual(ask({ cookie: UNKNOWN, method: "POST" }), COUNTED);
  assert.deepEqual(ask({ cookie: PHONE, login: OTHER }), { kind: "refuse", unknownDeviceOf: OTHER });
  assert.deepEqual(ask({ cookie: PHONE, devices: [] }), COUNTED, "a device removed");
});

test("RMT-R5: a store that can't be read refuses every device, and counts none as unknown", () => {
  for (const cookie of [PHONE, UNKNOWN]) assert.deepEqual(ask({ cookie, devices: null }), REFUSED);
  assert.deepEqual(ask({ path: "/pair", cookie: PHONE, devices: null }), { kind: "pair-page" });
});

test("RMT-R4, RMT-R12: the pair page and the static files need no device cookie, and never count", () => {
  for (const method of ["HEAD", "PUT", "DELETE"]) assert.deepEqual(ask({ path: "/pair", method, cookie: PHONE, headers: SAME_ORIGIN }), REFUSED, method);
  for (const cookie of [undefined, UNKNOWN, LAUNCH]) {
    assert.deepEqual(ask({ path: "/pair", cookie }), { kind: "pair-page" }, cookie);
    assert.deepEqual(ask({ path: "/pair", method: "POST", cookie, headers: SAME_ORIGIN }), { kind: "pair" }, cookie);
    for (const method of ["HEAD", "PUT", "DELETE"]) assert.deepEqual(ask({ path: "/pair", method, cookie, headers: SAME_ORIGIN }), REFUSED, method);
    const answer = ask({ path: STYLE, cookie });
    assert.equal(answer.kind === "static" && answer.file.address, STYLE, cookie);
    for (const path of ["/pair/", "/pairs"]) assert.equal(ask({ path, cookie }).kind, "refuse", path);
  }
  assert.deepEqual(ask({ path: "/pair", cookie: PHONE }), { kind: "already-paired", device: phone });
  assert.deepEqual(ask({ path: "/pair", cookie: PHONE, method: "POST", headers: SAME_ORIGIN }), { kind: "pair" });
  assert.deepEqual(ask({ path: "/static/0011/ui.css" }), REFUSED, "not a file of the list");
});

test("RMT-R5, RMT-R7: a code or an action is taken only from the interface's own page: same origin, both headers there and exact", () => {
  const wrong = [
    { "sec-fetch-site": undefined }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "none" }, { "sec-fetch-site": "cross-site" },
    { origin: undefined }, { origin: "null" }, { origin: `http://${remote.name}` }, { origin: `https://${remote.name}:443` }, { origin: "https://other.tail1234.ts.net" }, { origin: `https://${remote.name}.evil.example` },
  ];
  for (const headers of wrong) {
    for (const cookie of [PHONE, UNKNOWN, undefined]) assert.deepEqual(ask({ method: "POST", path: "/pair", cookie, headers: { ...SAME_ORIGIN, ...headers } }), REFUSED, `${JSON.stringify(headers)} ${cookie}`);
    assert.deepEqual(act({ headers }), REFUSED, `/run ${JSON.stringify(headers)}`);
  }
});

test("RMT-R4: the loopback address and port is local, with or without ui.remote, whatever else the request holds", () => {
  for (const cookie of [undefined, PHONE, LAUNCH]) {
    for (const given of [remote, undefined]) assert.deepEqual(ask({ headers: { host: `127.8.7.38:${PORT}` }, cookie, remote: given, locks: LOCKED }), { kind: "local" });
  }
});

test("RMT-R4: the Host alone tells a local or a misdirected request", () => {
  for (const [host, kind] of [[`127.8.7.38:${PORT}`, "local"], ["evil.example", "misdirected"]]) {
    for (const asked of [{ peer: "192.168.1.5" }, { login: "" }, { method: "POST" }, { path: null }, { devices: null }]) assert.deepEqual(ask({ ...asked, headers: { host } }), { kind }, JSON.stringify(asked));
  }
});

test("RMT-R4: any other Host is misdirected, and so is the remote name without ui.remote", () => {
  for (const host of ["evil.example", `${remote.name}:443`, `${remote.name}.`, `x.${remote.name}`, "BOX.tail1234.ts.net", "127.8.7.38", "127.8.7.38:9000", "127.0.0.1:8738", "", undefined]) {
    for (const given of [remote, undefined]) assert.deepEqual(ask({ headers: { host }, cookie: PHONE, path: "/pair", remote: given }), { kind: "misdirected" }, String(host));
  }
  assert.deepEqual(ask({ remote: undefined, cookie: PHONE }), { kind: "misdirected" });
});

test("RMT-R11: a device's cookie, or its secret as the launch cookie, opens nothing on the local address", () => {
  for (const cookie of [PHONE, `nbs_ui_${PORT}=phone-secret`]) assert.deepEqual(authorizeRequest({ url: "/", cookie, secret: "launch-secret", port: PORT }), { kind: "refuse", status: 401 });
});

test("RMT-R12: a locked login gets nothing without a device's cookie, the pair page included; its devices still read", () => {
  for (const cookie of [undefined, UNKNOWN, LAUNCH]) {
    for (const path of ["/", "/pair", STYLE]) assert.deepEqual(ask({ path, cookie, locks: LOCKED }), REFUSED, `${path} ${cookie}`);
    assert.deepEqual(ask({ path: "/pair", method: "POST", cookie, headers: SAME_ORIGIN, locks: LOCKED }), REFUSED);
  }
  assert.deepEqual(ask({ cookie: PHONE, locks: LOCKED }), { kind: "page", device: phone });
  assert.deepEqual(ask({ cookie: PHONE, path: "/pair", locks: LOCKED }), { kind: "already-paired", device: phone });
  assert.equal(ask({ cookie: PHONE, path: STYLE, locks: LOCKED }).kind, "static");
  assert.deepEqual(ask({ path: "/pair", login: OTHER, locks: LOCKED }), { kind: "pair-page" }, "the other login isn't locked");
  assert.deepEqual(ask({ path: "/pair", locks: LOCKED, now: NOW + MINUTE }), { kind: "pair-page" }, "the lock is over");
});

test("RMT-R12: ten unknown device cookies within a minute lock their login for ten minutes, and no longer", () => {
  const countAll = (times: number[]): LoginLocks => times.reduce<LoginLocks>((locks, at) => countUnknownDevice(locks, ME, at), new Map());
  const every = (ms: number, times: number): number[] => Array.from({ length: times }, (_, index) => NOW + index * ms);
  assert.equal(isLocked(new Map(), ME, NOW), false);
  const nine = countAll(every(1000, 9));
  const tenth = NOW + 9000;
  assert.equal(isLocked(nine, ME, tenth), false);
  const ten = countUnknownDevice(nine, ME, tenth);
  assert.equal(isLocked(ten, ME, tenth), true);
  assert.equal(isLocked(ten, OTHER, tenth), false);
  assert.equal(isLocked(ten, ME, tenth + 10 * MINUTE - 1), true);
  assert.equal(isLocked(ten, ME, tenth + 10 * MINUTE), false);
  assert.equal(isLocked(countUnknownDevice(ten, ME, tenth + 10 * MINUTE), ME, tenth + 10 * MINUTE), false, "the count starts again after a lock");
  assert.equal(isLocked(countAll(every(6600, 10)), ME, NOW + 9 * 6600), true, "ten spread over most of a minute");
  assert.equal(isLocked(countAll(every(7000, 40)), ME, NOW + 39 * 7000), false, "never ten within one minute");
  const withOther = countUnknownDevice(nine, OTHER, tenth);
  for (const login of [ME, OTHER]) assert.equal(isLocked(withOther, login, tenth), false, "each login has its own count");
});

test("RMT-R4: the log shows the Host of a misdirected request escaped and cut, or says there was none", () => {
  assert.equal(hostForLog("evil.example:80"), '"evil.example:80"');
  assert.equal(hostForLog('a"b'), '"a\\"b"');
  assert.match(hostForLog(undefined), /none/);
  for (const host of ["a\u001b[31mb", "a\nb", "a\u009bb", "\u00e9".repeat(5000), "x".repeat(5000)]) {
    const shown = hostForLog(host);
    assert.match(shown, /^[\x20-\x7e]+$/, JSON.stringify(shown));
    assert.ok(shown.length <= 700, `${shown.length}`);
  }
  assert.ok(hostForLog("x".repeat(5000)).length < 150);
});
