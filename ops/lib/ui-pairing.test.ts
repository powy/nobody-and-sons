// RMT-R5, RMT-R12: the pairing code, the store and the requests of the remote name, without a file or a server.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { IncomingHttpHeaders } from "node:http";
import { parseCommandLine } from "./nbs-plan.mjs";
import {
  afterWrongCode, CODE_LENGTH, codeFrom, countTry, deviceCookie, formatStore, isDeviceName, newDeviceName, normalizeCode, pairPage, parseStore, remoteAnswer, withCode, withDevice,
} from "./ui-pairing.ts";
import type { Device, PairingStore } from "./ui-pairing.ts";

const NOW = new Date("2027-01-02T10:00:00.000Z");
const after = (ms: number): Date => new Date(NOW.getTime() + ms);
const MINUTE = 60_000;
const EMPTY: PairingStore = { code: null, devices: [] };
const asked = { salt: "5a17", hash: "ab".repeat(32), name: "phone", rights: "read" as const };
const device = (name: string): Device => ({ id: "0011223344556677", name, login: "me@example.com", rights: "read", secretHash: "cd".repeat(32), created: NOW.toISOString(), lastSeen: NOW.toISOString() });

test("RMT-R5: a code has at least 40 bits, whatever the bytes, in letters and digits that can't be confused", () => {
  const codes = Array.from({ length: 256 }, (_, byte) => codeFrom(new Uint8Array(CODE_LENGTH).fill(byte)));
  const letters = codes.map((code) => normalizeCode(code)[0].toUpperCase());
  const counts = letters.reduce((seen, letter) => seen.set(letter, (seen.get(letter) ?? 0) + 1), new Map<string, number>());
  // The likeliest code: its most frequent letter at each place.
  const bits = CODE_LENGTH * Math.log2(256 / Math.max(...counts.values()));
  assert.ok(bits >= 40, `${bits}`);
  for (const pair of ["0O", "1I", "1L", "IL", "5S", "2Z", "8B", "UV", "OQ", "6G"]) {
    assert.ok(!(counts.has(pair[0]) && counts.has(pair[1])), pair);
  }
  for (const code of codes) assert.equal(normalizeCode(code).length, CODE_LENGTH);
  const base = normalizeCode(codeFrom(new Uint8Array(CODE_LENGTH)));
  for (let place = 0; place < CODE_LENGTH; place += 1) {
    const changed = normalizeCode(codeFrom(new Uint8Array(CODE_LENGTH).fill(1, place, place + 1)));
    assert.deepEqual([...changed].flatMap((letter, index) => (letter === base[index] ? [] : [index])), [place], "each byte makes the letter of its place");
  }
});

test("RMT-R5: a code may be typed in lowercase, with or without its dash, with spaces", () => {
  const code = codeFrom(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
  for (const typed of [code, code.toLowerCase(), code.replaceAll("-", ""), ` ${code.replaceAll("-", " ")} `]) assert.equal(normalizeCode(typed), normalizeCode(code), typed);
});

test("RMT-R5: a device gets the name asked, or the first free device-<n>; a name already used is refused", () => {
  assert.deepEqual(newDeviceName([], "phone"), { ok: true, name: "phone" });
  assert.deepEqual(newDeviceName([], null), { ok: true, name: "device-1" });
  assert.deepEqual(newDeviceName([device("device-1"), device("device-3")], null), { ok: true, name: "device-2" });
  const used = newDeviceName([device("phone")], "phone");
  assert.equal(used.ok, false);
  assert.match(used.ok ? "" : used.why, /phone/);
});

test("RMT-R5: a device's name is short, readable text that no command line takes for an option", () => {
  for (const name of ["phone", "My phone 2", "téléphone", "a", "x".repeat(40), "me's tablet"]) assert.equal(isDeviceName(name), true, name);
  for (const name of ["", " ", " phone", "phone ", "-phone", "--actions", "x".repeat(41), "a\nb", "a\u001b[31m", "a\u202eb", "<b>"]) assert.equal(isDeviceName(name), false, JSON.stringify(name));
});

test("RMT-R5, RMT-R12: a code can be tried for ten minutes, five times, and a wrong fifth try ends it", () => {
  const waiting = withCode(EMPTY, asked, NOW);
  assert.equal(countTry(waiting, after(10 * MINUTE - 1)).ok, true);
  assert.equal(countTry(waiting, after(10 * MINUTE)).ok, false);
  assert.equal(countTry(waiting, after(-MINUTE)).ok, true, "a clock set back a little");
  let store = waiting;
  for (let index = 1; index <= 5; index += 1) {
    const counted = countTry(store, NOW);
    assert.ok(counted.ok, `try ${index}`);
    assert.equal(counted.store.code?.tries, index, "counted before the code is checked");
    store = afterWrongCode(counted.store);
    assert.equal(store.code === null, index === 5, `after wrong try ${index}`);
  }
  assert.equal(countTry(store, NOW).ok, false);
  assert.equal(countTry({ ...waiting, code: { ...waiting.code!, tries: 5 } }, NOW).ok, false, "a fifth try cut off before its check");
  assert.deepEqual(waiting, withCode(EMPTY, asked, NOW), "the store given is left as it was");
});

test("RMT-R5: a new code ends the one before", () => {
  const first = withCode({ code: null, devices: [device("tablet")] }, asked, NOW);
  const tried = countTry(first, NOW);
  assert.ok(tried.ok);
  const second = withCode(tried.store, { ...asked, hash: "ef".repeat(32), name: "laptop" }, after(MINUTE));
  assert.deepEqual(second.code, { salt: "5a17", hash: "ef".repeat(32), ends: after(11 * MINUTE).toISOString(), tries: 0, name: "laptop", rights: "read" });
  assert.deepEqual(second.devices, first.devices);
});

test("RMT-R5: the right code makes one device with the code's name and rights, and is used up", () => {
  for (const rights of ["read", "actions"] as const) {
    const waiting = withCode({ code: null, devices: [device("tablet")] }, { ...asked, rights }, NOW);
    const paired = withDevice(waiting, waiting.code!, { id: "8899aabbccddeeff", login: "me@example.com", secretHash: "12".repeat(32) }, after(MINUTE));
    const at = after(MINUTE).toISOString();
    assert.deepEqual(paired, { code: null, devices: [device("tablet"), { id: "8899aabbccddeeff", name: "phone", login: "me@example.com", rights, secretHash: "12".repeat(32), created: at, lastSeen: at }] });
  }
});

test("RMT-R5: the store reads back what it wrote; no file yet is an empty one; anything else can't be used", () => {
  const full = withCode({ code: null, devices: [device("phone"), device("tablet")] }, asked, NOW);
  for (const store of [EMPTY, full]) assert.deepEqual(parseStore(formatStore(store)), { ok: true, store });
  assert.deepEqual(parseStore(null), { ok: true, store: EMPTY });
  const [one] = full.devices;
  const wrong = [
    "", "{", "null", "[]", "{}", '{"code":null}', '{"devices":[]}',
    ...[
      { ...full, devices: {} }, { ...full, devices: [null] }, { ...full, code: {} }, { ...full, code: { ...full.code, tries: -1 } }, { ...full, code: { ...full.code, tries: "0" } },
      { ...full, code: { ...full.code, ends: "soon" } }, { ...full, code: { ...full.code, rights: "all" } }, { ...full, code: { ...full.code, hash: "xyz" } }, { ...full, code: { ...full.code, salt: "" } },
      { ...full, devices: [{ ...one, rights: "admin" }] }, { ...full, devices: [{ ...one, secretHash: "" }] }, { ...full, devices: [{ ...one, name: "" }] },
      { ...full, devices: [{ ...one, login: 1 }] }, { ...full, devices: [{ ...one, lastSeen: null }] }, { ...full, devices: [{ ...one, created: "x" }] }, { ...full, devices: [{ ...one, id: "" }] },
    ].map((store) => JSON.stringify(store)),
  ];
  for (const text of wrong) {
    const parsed = parseStore(text);
    assert.equal(parsed.ok, false, text);
    assert.match(parsed.ok ? "" : parsed.why, /\S/);
  }
});

test("RMT-R5: the device's cookie is for this name only, over HTTPS, out of a script's reach, for 90 days", () => {
  const [pair, ...attributes] = deviceCookie("s3cret").split("; ");
  assert.equal(pair, "__Host-nbs-device=s3cret");
  assert.deepEqual(attributes.sort(), ["HttpOnly", `Max-Age=${90 * 24 * 60 * 60}`, "Path=/", "SameSite=Strict", "Secure"]);
});

const remote = { name: "box.tail1234.ts.net", logins: ["me@example.com", "Other@github"] };
const LOGIN = { host: remote.name, "tailscale-user-login": "me@example.com" };
const SAME_ORIGIN = { ...LOGIN, origin: `https://${remote.name}`, "sec-fetch-site": "same-origin" };

test("RMT-R4, RMT-R5: on the remote name an allowed login gets the pair page and the static files, and nothing else", () => {
  const answer = (headers: object, method = "GET", path: string | null = "/pair") => remoteAnswer({ remote, headers: headers as IncomingHttpHeaders, method, path });
  assert.equal(answer(LOGIN), "page");
  assert.equal(answer({ ...LOGIN, "tailscale-user-login": "Other@github" }), "page");
  assert.equal(answer({ ...LOGIN, cookie: "__Host-nbs-device=unknown; nbs_ui_8738=x" }), "page", "no cookie is asked, none gets in the way");
  assert.equal(answer(SAME_ORIGIN, "POST"), "pair");
  assert.equal(answer(LOGIN, "GET", "/static/0011/ui.css"), "static");
  for (const login of [undefined, "", "you@example.com", "ME@example.com", "me@example.com ", "me@example.com, Other@github", ["me@example.com"]]) {
    const headers = { ...SAME_ORIGIN, "tailscale-user-login": login };
    for (const [method, path] of [["GET", "/pair"], ["POST", "/pair"], ["GET", "/static/0011/ui.css"], ["GET", "/"]]) assert.equal(answer(headers, method, path), "refuse", `${login} ${method} ${path}`);
  }
  for (const [method, path] of [["GET", "/"], ["GET", "/pair/"], ["GET", "/pairs"], ["GET", "/runs/x"], ["POST", "/run"], ["HEAD", "/pair"], ["PUT", "/pair"], ["DELETE", "/pair"], ["POST", "/static/0011/ui.css"], ["GET", null]] as const) {
    assert.equal(answer(SAME_ORIGIN, method, path), "refuse", `${method} ${path}`);
  }
});

test("RMT-R5: a code is taken only from the pair page itself: same origin, both headers there and exact", () => {
  const wrong = [
    { "sec-fetch-site": undefined }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "none" }, { "sec-fetch-site": "cross-site" },
    { origin: undefined }, { origin: "null" }, { origin: `http://${remote.name}` }, { origin: `https://${remote.name}:443` }, { origin: "https://other.tail1234.ts.net" }, { origin: `https://${remote.name}.evil.example` },
  ];
  for (const headers of wrong) assert.equal(remoteAnswer({ remote, headers: { ...SAME_ORIGIN, ...headers }, method: "POST", path: "/pair" }), "refuse", JSON.stringify(headers));
});

test("RMT-R4: any other Host, or no ui.remote, is left to the local rules", () => {
  for (const host of ["127.8.7.38:8738", "evil.example", `${remote.name}:443`, `${remote.name}.`, `x.${remote.name}`, "BOX.tail1234.ts.net", "", undefined]) {
    assert.equal(remoteAnswer({ remote, headers: { ...SAME_ORIGIN, host }, method: "GET", path: "/pair" }), null, String(host));
  }
  assert.equal(remoteAnswer({ remote: undefined, headers: SAME_ORIGIN, method: "GET", path: "/pair" }), null);
});

test("RMT-R5, RMT-R9: the pair page is one form with one field, readable on a phone, and names nothing of the host", () => {
  const html = pairPage();
  assert.match(html, /<form method="post" action="\/pair">/);
  assert.deepEqual([...html.matchAll(/<input\b[^>]*\bname="([^"]+)"/g)].map((match) => match[1]), ["code"]);
  assert.match(html, /<button>/);
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(html, /<link rel="stylesheet" href="\/static\//);
  assert.doesNotMatch(html, /\sstyle\s*=|<style|<script/i);
});

test("RMT-R5: the command line of nbs ui pair", () => {
  const parse = (args: string[]): Record<string, unknown> => parseCommandLine(args);
  const plain = parse(["ui", "pair"]);
  assert.deepEqual([plain.ok, plain.command, plain.action, plain.actions, plain.deviceName], [true, "ui", "pair", false, null]);
  const full = parse(["ui", "pair", "--actions", "--name", "my phone", "--host", "box"]);
  assert.deepEqual([full.ok, full.actions, full.deviceName, full.host], [true, true, "my phone", "box"]);
  assert.equal(parse(["ui", "pair", "--name", "te\u0301le\u0301phone"]).deviceName, "t\u00e9l\u00e9phone", "one name, however the keyboard composes it");
  assert.equal(parse(["ui"]).action, undefined, "nbs ui alone is unchanged");
  const refused: [string[], RegExp][] = [
    [["ui", "pair", "phone"], /^unexpected argument: phone$/],
    [["ui", "--actions"], /^--actions is only for nbs ui pair$/],
    [["ui", "--name", "x"], /^--name is only for nbs ui pair$/],
    [["start", "shop", "--name", "x"], /^--name is only for nbs ui pair$/],
    [["start", "shop", "--actions"], /^--actions is only for nbs ui pair$/],
    [["ui", "pair", "--name", ""], /^--name expects /],
    [["ui", "pair", "--name", "a\nb"], /^--name expects /],
    [["ui", "pair", "--foreground"], /^nbs ui pair has no --foreground$/],
    [["ui", "pair", "--port", "9000"], /^nbs ui pair has no --port$/],
    [["ui", "pair", "--dry-run"], /^nbs ui pair has no --dry-run$/],
  ];
  for (const [args, error] of refused) {
    const parsed = parse(args);
    assert.equal(parsed.ok, false, args.join(" "));
    assert.match(String(parsed.error), error);
  }
});
