// RMT-R5, RMT-R12: pairing a device with the interface, the pure part: the one-time code, what the store
// (<state>/ui/devices.json) holds, what a try does to it, which requests of the remote name are answered, and the pair
// page. The store is read and written by ops/lib/ui-pairing-io.ts.
import type { IncomingHttpHeaders } from "node:http";

export type Rights = "read" | "actions";
export type Device = { id: string; name: string; login: string; rights: Rights; secretHash: string; created: string; lastSeen: string };
/** The code waiting, never the code itself: `salt` in hex, `hash` the 32-byte scrypt of the normalized code in hex (RMT-D7). `tries` counts the tries made, the right one included. */
export type WaitingCode = { salt: string; hash: string; ends: string; tries: number; name: string; rights: Rights };
export type PairingStore = { code: WaitingCode | null; devices: Device[] };
export type Remote = { name: string; logins: string[] };

export const CODE_LENGTH = 10;
export const CODE_MINUTES = 10;
export const CODE_TRIES = 5;
export const DEVICE_NAME_RULE = "";

const notBuilt = (): never => {
  throw new Error("not built yet");
};

/** A code from CODE_LENGTH random bytes, as printed. */
export const codeFrom = (_bytes: Uint8Array): string => notBuilt();
/** What is hashed of a code as typed: case, spaces and dashes don't count. */
export const normalizeCode = (_typed: string): string => notBuilt();
export const isDeviceName = (_name: string): boolean => notBuilt();
/** The name of the next device: the one asked, unless a device has it, or the first free device-<n>. */
export const newDeviceName = (_devices: Device[], _asked: string | null): { ok: true; name: string } | { ok: false; why: string } => notBuilt();
/** The store from its file's text (null: no file yet), or why it can't be used. */
export const parseStore = (_text: string | null): { ok: true; store: PairingStore } | { ok: false; why: string } => notBuilt();
export const formatStore = (_store: PairingStore): string => notBuilt();
/** The store with a new code waiting, in place of any other. */
export const withCode = (_store: PairingStore, _code: { salt: string; hash: string; name: string; rights: Rights }, _now: Date): PairingStore => notBuilt();
/** One more try counted, before the code typed is looked at; or why no code can be tried. */
export const countTry = (_store: PairingStore, _now: Date): { ok: true; store: PairingStore; code: WaitingCode } | { ok: false; why: string } => notBuilt();
/** After a wrong code: the last try allowed ends the code. */
export const afterWrongCode = (_store: PairingStore): PairingStore => notBuilt();
/** After the right code: it is used up, and the device has its name and rights. */
export const withDevice = (_store: PairingStore, _code: WaitingCode, _device: { id: string; login: string; secretHash: string }, _now: Date): PairingStore => notBuilt();
/** The cookie that gives a device its secret. */
export const deviceCookie = (_secret: string): string => notBuilt();
/** What a request gets when it names the remote name; null when it doesn't (or there is none): the local rules decide. "static": the file of the list, or "refuse" when the list has none there. */
export const remoteAnswer = (_request: { remote: Remote | undefined; headers: IncomingHttpHeaders; method: string | undefined; path: string | null }): "page" | "pair" | "static" | "refuse" | null => notBuilt();
/** The page where a code is typed. It names neither the factory nor a project. */
export const pairPage = (): string => notBuilt();
