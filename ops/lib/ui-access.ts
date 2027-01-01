// RMT-R4, RMT-R11, RMT-R12: who a request comes from and what it may get: the local address, whose own rules then apply
// (UI-R2, UI-R11), or the name of ui.remote, where a paired device reads the pages. Pure but for the list of static
// files, read once (RMT-D18); ops/lib/ui-server.mjs applies what these functions return.
import type { IncomingHttpHeaders } from "node:http";
import type { Device, Remote } from "./ui-pairing.ts";
import type { StaticFile } from "./ui-static.ts";

/** RMT-R12: by login, when its latest unknown device cookies came, and until when it is locked (milliseconds). */
export type LoginLocks = ReadonlyMap<string, { unknownAt: number[]; lockedUntil: number }>;

export type Access =
  | { kind: "local" }
  | { kind: "misdirected" }
  | { kind: "refuse"; unknownDeviceOf?: string }
  | { kind: "pair-page" }
  | { kind: "pair" }
  | { kind: "static"; file: StaticFile }
  | { kind: "already-paired"; device: Device }
  | { kind: "page"; device: Device };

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
  now: number;
};

export const classifyRequest = (_facts: RequestFacts): Access => {
  throw new Error("not built");
};

export const countUnknownDevice = (_locks: LoginLocks, _login: string, _now: number): LoginLocks => {
  throw new Error("not built");
};

export const isLocked = (_locks: LoginLocks, _login: string, _now: number): boolean => {
  throw new Error("not built");
};

export const hostForLog = (_host: string | undefined): string => {
  throw new Error("not built");
};
