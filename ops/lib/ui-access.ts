// RMT-R4, RMT-R11, RMT-R12: who a request comes from and what it may get: the local address, whose own rules then apply
// (UI-R2, UI-R11), or the name of ui.remote, where a paired device reads the pages, and acts if paired to (RMT-R7).
// Pure but for the list of static files, read once (RMT-D18); ops/lib/ui-server.mjs applies what these functions return.
import { timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { isIPv4 } from "node:net";
import { DEVICE_COOKIE, hashOfSecret } from "./ui-pairing.ts";
import type { Device, Remote } from "./ui-pairing.ts";
import { staticFileAt } from "./ui-static.ts";
import type { StaticFile } from "./ui-static.ts";
import { cookieValue, hostAllowed, isPagePath } from "./ui.mjs";

/** RMT-R12: by login, when its latest unknown device cookies came, and until when it is locked (milliseconds). */
export type LoginLocks = ReadonlyMap<string, { unknownAt: number[]; lockedUntil: number }>;

/**
 * What a request gets. "local": the local address's own rules; "misdirected": 421; "refuse": the bare 403, counted
 * against the login (countUnknownDevice) when it says whose unknown device it was; "already-paired": the way home;
 * "action": what its form asks, once the form's token is checked (isDeviceForm).
 */
export type Access =
  | { kind: "local" }
  | { kind: "misdirected" }
  | { kind: "refuse"; unknownDeviceOf?: string }
  | { kind: "pair-page" }
  | { kind: "pair" }
  | { kind: "static"; file: StaticFile }
  | { kind: "already-paired"; device: Device }
  | { kind: "page"; device: Device }
  | { kind: "action"; device: Device };

export type RequestFacts = {
  remote: Remote | undefined;
  port: number;
  headers: IncomingHttpHeaders;
  method: string | undefined;
  path: string | null;
  /** The address the connection comes from. */
  peer: string | undefined;
  /** The devices paired, or null when their store can't be read. */
  devices: Device[] | null;
  locks: LoginLocks;
  /** For the locks: any clock in milliseconds that never goes back, the same as countUnknownDevice's. */
  now: number;
};

const UNKNOWN_COOKIES_BEFORE_LOCK = 10;
const UNKNOWN_WINDOW_MS = 60_000;
const LOCK_MS = 10 * 60_000;

/** RMT-R12: whether a login's requests without a paired device's cookie are refused now. */
export const isLocked = (locks: LoginLocks, login: string, now: number): boolean => now < (locks.get(login)?.lockedUntil ?? 0);

/** RMT-R12: the locks after one more unknown device cookie under a login that isn't locked: the tenth within a minute locks it. */
export const countUnknownDevice = (locks: LoginLocks, login: string, now: number): LoginLocks => {
  const unknownAt = [...(locks.get(login)?.unknownAt ?? []).filter((at) => now - at < UNKNOWN_WINDOW_MS), now];
  return new Map([...locks, [login, unknownAt.length >= UNKNOWN_COOKIES_BEFORE_LOCK ? { unknownAt: [], lockedUntil: now + LOCK_MS } : { unknownAt, lockedUntil: 0 }]]);
};

/** RMT-R4: the device whose cookie this is, among those this very login paired. */
const pairedDevice = (devices: Device[], login: string, secret: string): Device | undefined => {
  const hash = Buffer.from(hashOfSecret(secret), "hex");
  return devices.find((device) => device.login === login && timingSafeEqual(Buffer.from(device.secretHash, "hex"), hash));
};

/** RMT-R4: whether a request names the address of ui.remote; never without that key. */
export const isRemoteHost = (host: string | undefined, remote: Remote | undefined): remote is Remote => remote !== undefined && host === remote.name;

const isLoopback = (address: string | undefined): boolean => address !== undefined && isIPv4(address) && address.startsWith("127.");

/** RMT-R4, RMT-R8: who sent a request for the remote name: its login, when it is allowed, and the device that login paired. */
export type Caller = { login?: string; device?: Device };
export const callerOf = ({ remote, headers, peer, devices }: Pick<RequestFacts, "headers" | "peer" | "devices"> & { remote: Remote }): Caller => {
  const login = headers["tailscale-user-login"];
  if (!isLoopback(peer) || typeof login !== "string" || !remote.logins.includes(login)) return {};
  const secret = cookieValue(headers.cookie, DEVICE_COOKIE);
  return { login, device: devices && secret !== undefined ? pairedDevice(devices, login, secret) : undefined };
};

const REFUSED: Access = { kind: "refuse" };

/** RMT-R4: the spec's table of requests. */
export const classifyRequest = ({ remote, port, headers, method, path, peer, devices, locks, now }: RequestFacts): Access => {
  if (hostAllowed(headers.host, port)) return { kind: "local" };
  if (!isRemoteHost(headers.host, remote)) return { kind: "misdirected" };
  const { login, device } = callerOf({ remote, headers, peer, devices });
  if (login === undefined) return REFUSED;
  if (!device && isLocked(locks, login, now)) return REFUSED;
  // RMT-D5: both headers are required: another machine of the tailnet is the same site, never the same origin.
  const fromOwnPage = headers["sec-fetch-site"] === "same-origin" && headers.origin === `https://${remote.name}`;
  if (path === "/pair") {
    if (method === "GET") return device ? { kind: "already-paired", device } : { kind: "pair-page" };
    return method === "POST" && fromOwnPage ? { kind: "pair" } : REFUSED;
  }
  const file = method === "GET" && path !== null ? staticFileAt(path) : null;
  if (file) return { kind: "static", file };
  if (device && method === "GET" && path !== null && isPagePath(path)) return { kind: "page", device };
  if (device) return method === "POST" && path === "/run" && fromOwnPage && device.rights === "actions" ? { kind: "action", device } : REFUSED;
  // RMT-D22: while the store can't be read, nothing says that a device is unknown.
  return devices && cookieValue(headers.cookie, DEVICE_COOKIE) !== undefined ? { kind: "refuse", unknownDeviceOf: login } : REFUSED;
};

const LOGGED_HOST_LENGTH = 100;

/** RMT-R4: a request's Host for the log: cut, quoted, in printable ASCII only. */
export const hostForLog = (host: string | undefined): string =>
  host === undefined
    ? "none"
    : JSON.stringify(host.slice(0, LOGGED_HOST_LENGTH)).replace(/[^\x20-\x7e]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
