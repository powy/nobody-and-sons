// RMT-R6: the list of paired devices, the one removed by name and the ones forgotten after 90 days, without a file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine } from "./nbs-plan.mjs";
import { deviceLines, withoutDevice, withoutUnseen } from "./ui-devices.ts";
import type { Device, PairingStore } from "./ui-pairing.ts";

const NOW = new Date("2027-01-02T10:00:00.000Z");
const DAY = 24 * 60 * 60_000;
const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();
const device = (name: string, fields: Partial<Device> = {}): Device => ({
  id: `id-${name}`, name, login: "me@example.com", rights: "read", secretHash: "cd".repeat(32), created: ago(100 * DAY), lastSeen: ago(DAY), ...fields,
});
const code = { salt: "5a17", hash: "ab".repeat(32), ends: ago(-60_000), tries: 2, name: "laptop", rights: "read" as const };

test("RMT-R6: a device not seen for 90 days is gone, to the millisecond; the others and the waiting code stay", () => {
  const now = device("now", { lastSeen: ago(0) });
  const almost = device("almost", { lastSeen: ago(90 * DAY - 1) });
  const ahead = device("ahead", { lastSeen: ago(-5 * DAY) });
  const store: PairingStore = { code, devices: [now, device("just", { lastSeen: ago(90 * DAY) }), almost, device("long", { lastSeen: ago(400 * DAY) }), ahead] };
  const before = structuredClone(store);
  assert.deepEqual(withoutUnseen(store, NOW), { code, devices: [now, almost, ahead] });
  assert.deepEqual(store, before, "the store given is left as it was");
  assert.deepEqual(withoutUnseen({ code: null, devices: [] }, NOW), { code: null, devices: [] });
});

test("RMT-R6: a device is removed by its exact name, and only it", () => {
  const store: PairingStore = { code, devices: [device("phone"), device("Phone"), device("my tablet")] };
  const [phone, capital, tablet] = store.devices;
  const before = structuredClone(store);
  assert.deepEqual(withoutDevice(store, "phone"), { ok: true, store: { code, devices: [capital, tablet] } });
  assert.deepEqual(withoutDevice(store, "my tablet"), { ok: true, store: { code, devices: [phone, capital] } });
  assert.deepEqual(store, before, "the store given is left as it was");
});

test("RMT-R6: a name is found however the keyboard composes it", () => {
  const store: PairingStore = { code: null, devices: [device("t\u00e9l\u00e9phone")] };
  assert.deepEqual(withoutDevice(store, "te\u0301le\u0301phone"), { ok: true, store: { code: null, devices: [] } });
});

test("RMT-R6: an unknown name is a refusal that lists the names, or says that there is none", () => {
  const store: PairingStore = { code, devices: [device("phone"), device("my tablet")] };
  for (const name of ["PHONE", "phon", "laptop", "my", "a\u001b[31m"]) {
    const removed = withoutDevice(store, name);
    assert.equal(removed.ok, false, name);
    const why = removed.ok ? "" : removed.why;
    for (const known of ['"phone"', '"my tablet"']) assert.ok(why.includes(known), why);
    assert.doesNotMatch(why, /\u001b/, "what was typed is never printed raw");
  }
  const none = withoutDevice({ code: null, devices: [] }, "phone");
  assert.equal(none.ok, false);
  assert.match(none.ok ? "" : none.why, /no device is paired/i);
});

test("RMT-R6: the list gives each device's name, login, rights, paired on and last seen, aligned, and nothing of its secret", () => {
  const devices = [
    device("phone", { created: "2026-12-01T08:05:59.999Z", lastSeen: "2027-01-02T09:58:12.345Z" }),
    device("my old tablet", { login: "Other.Person@github", rights: "actions", created: "2026-11-30T23:59:00.000Z", lastSeen: "2026-12-31T00:00:00.000Z" }),
  ];
  const lines = deviceLines(devices);
  assert.deepEqual(lines.map((line) => line.split(/ {2,}/)), [
    ["Name", "Login", "Rights", "Paired on (UTC)", "Last seen (UTC)"],
    ["phone", "me@example.com", "read", "2026-12-01 08:05", "2027-01-02 09:58"],
    ["my old tablet", "Other.Person@github", "actions", "2026-11-30 23:59", "2026-12-31 00:00"],
  ]);
  assert.equal(new Set(lines.map((line) => line.search(/Login|me@|Other/))).size, 1, "the columns are aligned");
  for (const { secretHash, id } of devices) for (const hidden of [secretHash, id]) assert.ok(!lines.join("\n").includes(hidden));
});

test("RMT-R6: with no device paired, the list says so", () => {
  const lines = deviceLines([]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /no device is paired/i);
});

test("RMT-R6: the command lines of nbs ui devices and nbs ui unpair", () => {
  const parse = (args: string[]): Record<string, unknown> => parseCommandLine(args);
  const list = parse(["ui", "devices", "--host", "box"]);
  assert.deepEqual([list.ok, list.command, list.action, list.target, list.host], [true, "ui", "devices", undefined, "box"]);
  const removal = parse(["ui", "unpair", "my phone"]);
  assert.deepEqual([removal.ok, removal.command, removal.action, removal.target], [true, "ui", "unpair", "my phone"]);
  const refused: [string[], RegExp][] = [
    [["ui", "devices", "phone"], /^unexpected argument: phone$/],
    [["ui", "pair", "phone"], /^unexpected argument: phone$/],
    [["ui", "phone"], /^unexpected argument: phone$/],
    [["ui", "unpair"], /^nbs ui unpair expects a device's name$/],
    [["ui", "unpair", ""], /^nbs ui unpair expects a device's name$/],
    [["ui", "unpair", "my", "phone"], /^unexpected argument: phone$/],
    [["ui", "unpair", "phone", "--name", "phone"], /^--name is only for nbs ui pair$/],
    [["ui", "devices", "--actions"], /^--actions is only for nbs ui pair$/],
    [["ui", "devices", "--foreground"], /^nbs ui devices has no --foreground$/],
    [["ui", "unpair", "phone", "--port", "9000"], /^nbs ui unpair has no --port$/],
    [["ui", "devices", "--dry-run"], /^nbs ui devices has no --dry-run$/],
    [["ui", "unpair", "phone", "--dry-run"], /^nbs ui unpair has no --dry-run$/],
  ];
  for (const [args, error] of refused) {
    const parsed = parse(args);
    assert.equal(parsed.ok, false, args.join(" "));
    assert.match(String(parsed.error), error);
  }
});
