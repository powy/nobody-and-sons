// RMT-R5, RMT-R12: pairing a device with the interface, the pure part: the one-time code, what the store
// (<state>/ui/devices.json) holds, what a try does to it, which requests of the remote name are answered, and the pair
// page. The store is read and written by ops/lib/ui-pairing-io.ts.
import type { IncomingHttpHeaders } from "node:http";
import { isObject } from "./review-plan.ts";
import { page } from "./ui.mjs";

export type Rights = "read" | "actions";
export type Device = { id: string; name: string; login: string; rights: Rights; secretHash: string; created: string; lastSeen: string };
/** The code waiting, never the code itself: `salt` in hex, `hash` the 32-byte scrypt of the normalized code in hex (RMT-D7). `tries` counts the tries made, the right one included. */
export type WaitingCode = { salt: string; hash: string; ends: string; tries: number; name: string; rights: Rights };
export type PairingStore = { code: WaitingCode | null; devices: Device[] };
export type Remote = { name: string; logins: string[] };

/** RMT-D21: no letter or digit that looks like another one of the list, and no vowel, so no word. */
const CODE_LETTERS = "CDFHJKMPQRTVWXY2346789";
/** RMT-D21: 44 bits at least: of a byte's 256 values, no letter takes more than 12. */
export const CODE_LENGTH = 10;
export const CODE_MINUTES = 10;
const CODE_TRIES = 5;

/** A code from CODE_LENGTH random bytes, as printed. */
export const codeFrom = (bytes: Uint8Array): string => {
  const letters = Array.from(bytes, (byte) => CODE_LETTERS[byte % CODE_LETTERS.length]).join("");
  return `${letters.slice(0, CODE_LENGTH / 2)}-${letters.slice(CODE_LENGTH / 2)}`;
};

/** What is hashed of a code as typed: case, spaces and dashes don't count. */
export const normalizeCode = (typed: string): string => typed.toUpperCase().replace(/[\s-]/g, "");

/** RMT-D21: what --name takes, in words. */
export const DEVICE_NAME_RULE = "1 to 40 letters, digits, spaces and . _ ' -, starting and ending with a letter or a digit";
const DEVICE_NAME = /^[\p{L}\p{N}](?:[\p{L}\p{N} ._'-]{0,38}[\p{L}\p{N}])?$/u;
/** Whether a name, already in composed form (NFC), can be a device's. */
export const isDeviceName = (name: string): boolean => DEVICE_NAME.test(name);
/** RMT-D21: --name's value in composed form, so that one name typed on two keyboards is one; undefined when it can't be a name. */
export const parseDeviceName = (text: string): string | undefined => {
  const name = text.normalize("NFC");
  return isDeviceName(name) ? name : undefined;
};

/** The name of the next device: the one asked, unless a device has it, or the first free device-<n>. */
export const newDeviceName = (devices: Device[], asked: string | null): { ok: true; name: string } | { ok: false; why: string } => {
  const used = new Set(devices.map(({ name }) => name));
  if (asked !== null) return used.has(asked) ? { ok: false, why: `a device is already named "${asked}": give another --name` } : { ok: true, name: asked };
  // One more number than there are devices: one of them is free.
  const free = Array.from({ length: devices.length + 1 }, (_, index) => `device-${index + 1}`).find((name) => !used.has(name));
  return { ok: true, name: free! };
};

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isDate = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));
const isHex = (value: unknown): value is string => isText(value) && /^(?:[0-9a-f]{2})+$/.test(value);
const isHash = (value: unknown): value is string => isHex(value) && value.length === 64;
const isRights = (value: unknown): value is Rights => value === "read" || value === "actions";

const parseWaitingCode = (value: unknown): WaitingCode | null => {
  if (!isObject(value)) return null;
  const { salt, hash, ends, tries, name, rights } = value;
  const valid = isHex(salt) && isHash(hash) && isDate(ends) && typeof tries === "number" && Number.isInteger(tries) && tries >= 0 && isText(name) && isRights(rights);
  return valid ? { salt, hash, ends, tries, name, rights } : null;
};

const parseDevice = (value: unknown): Device | null => {
  if (!isObject(value)) return null;
  const { id, name, login, rights, secretHash, created, lastSeen } = value;
  const valid = isText(id) && isText(name) && isText(login) && isRights(rights) && isHash(secretHash) && isDate(created) && isDate(lastSeen);
  return valid ? { id, name, login, rights, secretHash, created, lastSeen } : null;
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** The store from its file's text (null: no file yet), or why it can't be used: nothing in it is then trusted (RMT-R5). */
export const parseStore = (text: string | null): { ok: true; store: PairingStore } | { ok: false; why: string } => {
  if (text === null) return { ok: true, store: { code: null, devices: [] } };
  const value = parseJson(text);
  if (!isObject(value) || !Array.isArray(value.devices) || value.code === undefined) return { ok: false, why: "it is not a store of paired devices" };
  const code = value.code === null ? null : parseWaitingCode(value.code);
  if (value.code !== null && !code) return { ok: false, why: "its waiting code is malformed" };
  const devices = value.devices.map(parseDevice);
  return devices.every((device) => device !== null) ? { ok: true, store: { code, devices } } : { ok: false, why: "one of its devices is malformed" };
};

/** The store as its file's text, which parseStore reads back. */
export const formatStore = (store: PairingStore): string => `${JSON.stringify(store, null, 2)}\n`;

/** The store with a new code waiting, in place of any other (RMT-Q10). */
export const withCode = (store: PairingStore, code: { salt: string; hash: string; name: string; rights: Rights }, now: Date): PairingStore => ({
  ...store,
  code: { ...code, tries: 0, ends: new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString() },
});

/** One more try counted, before the code typed is looked at; or why no code can be tried. */
export const countTry = (store: PairingStore, now: Date): { ok: true; store: PairingStore; code: WaitingCode } | { ok: false; why: string } => {
  const { code } = store;
  if (!code) return { ok: false, why: "no code is waiting: run nbs ui pair for one" };
  if (now.getTime() >= Date.parse(code.ends)) return { ok: false, why: "the code is over its ten minutes: run nbs ui pair for another" };
  // Only after a try cut off between its count and its check: a wrong fifth try removes the code.
  if (code.tries >= CODE_TRIES) return { ok: false, why: "the code had its five tries: run nbs ui pair for another" };
  const counted = { ...code, tries: code.tries + 1 };
  return { ok: true, store: { ...store, code: counted }, code: counted };
};

/** After a wrong code: the last try allowed ends the code. */
export const afterWrongCode = (store: PairingStore): PairingStore => (store.code && store.code.tries >= CODE_TRIES ? { ...store, code: null } : store);

/** After the right code: it is used up, and the device has its name and rights. */
export const withDevice = (store: PairingStore, { name, rights }: WaitingCode, { id, login, secretHash }: { id: string; login: string; secretHash: string }, now: Date): PairingStore => ({
  code: null,
  devices: [...store.devices, { id, name, login, rights, secretHash, created: now.toISOString(), lastSeen: now.toISOString() }],
});

const SEEN_EVERY_MS = 60_000;

/** RMT-R6: whether a device's last-seen time is to be written again: a minute after the last, or when it is ahead of the clock. */
export const isSeenDue = ({ lastSeen }: Device, now: Date): boolean => {
  const age = now.getTime() - Date.parse(lastSeen);
  return age < 0 || age >= SEEN_EVERY_MS;
};

/** RMT-R6: the store with this device seen now; unchanged when the device is no longer there. */
export const withLastSeen = (store: PairingStore, id: string, now: Date): PairingStore => ({
  ...store,
  devices: store.devices.map((device) => (device.id === id ? { ...device, lastSeen: now.toISOString() } : device)),
});

/** RMT-D6: the device's cookie, on the remote name only. */
export const DEVICE_COOKIE = "__Host-nbs-device";
const DEVICE_COOKIE_SECONDS = 90 * 24 * 60 * 60;
/** The cookie that gives a device its secret. */
export const deviceCookie = (secret: string): string => `${DEVICE_COOKIE}=${secret}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DEVICE_COOKIE_SECONDS}`;

/** What a request gets when it names the remote name; null when it doesn't (or there is none): the local rules decide. "static": the file of the list, or "refuse" when the list has none there. */
export const remoteAnswer = ({ remote, headers, method, path }: { remote: Remote | undefined; headers: IncomingHttpHeaders; method: string | undefined; path: string | null }): "page" | "pair" | "static" | "refuse" | null => {
  if (!remote || headers.host !== remote.name) return null;
  const login = headers["tailscale-user-login"];
  if (typeof login !== "string" || !remote.logins.includes(login)) return "refuse";
  if (method === "GET" && path === "/pair") return "page";
  if (method === "GET" && path?.startsWith("/static/")) return "static";
  // RMT-D5: both headers are required: another machine of the tailnet is the same site, never the same origin.
  const fromPairPage = headers["sec-fetch-site"] === "same-origin" && headers.origin === `https://${remote.name}`;
  return method === "POST" && path === "/pair" && fromPairPage ? "pair" : "refuse";
};

/** The page where a code is typed. It names neither the factory nor a project (RMT-R14). */
export const pairPage = (): string =>
  page(
    "nbs: pair this device",
    [
      "<h1>Pair this device</h1>",
      `<p>Type the code that <code>nbs ui pair</code> printed on the host. It works once, for ${CODE_MINUTES} minutes.</p>`,
      '<form method="post" action="/pair">',
      '<label>Code <input name="code" required autocomplete="off" autocapitalize="characters" spellcheck="false"></label> ',
      "<button>Pair</button>",
      "</form>",
    ].join("\n"),
  );
