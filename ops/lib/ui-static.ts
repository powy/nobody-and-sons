// RMT-R9, RMT-R11, RMT-D8: the interface's static files, from ops/static/: a fixed list, each served at an address that
// holds its content's digest. A request's path is only compared with those addresses, never used to find a file.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export type StaticFile = { address: string; type: string; content: Buffer };

const STYLESHEET = "ui.css";
/** All that is ever served from ops/static/, with each file's type. */
const SERVED = [{ name: STYLESHEET, type: "text/css; charset=utf-8" }];
const DIGEST_LENGTH = 16;

const addressOf = (name: string, content: Buffer): string => `/static/${createHash("sha256").update(content).digest("hex").slice(0, DIGEST_LENGTH)}/${name}`;

const readServed = (): ReadonlyMap<string, StaticFile> =>
  new Map(
    SERVED.map(({ name, type }) => {
      const content = readFileSync(new URL(`../static/${name}`, import.meta.url));
      return [name, { address: addressOf(name, content), type, content }];
    }),
  );

let loaded: ReadonlyMap<string, StaticFile> | undefined;

/**
 * The files by name, read once: an address and its content always match, even when a file changes under a running
 * server. Read at the first call, not at import: the installed engine loads this module and has no ops/static/
 * (HRLY-D4). Throws when a file can't be read: the server calls it before it listens.
 */
export const loadStaticFiles = (): ReadonlyMap<string, StaticFile> => (loaded ??= readServed());

/** RMT-R9: the address of the stylesheet, for the pages' link. */
export const stylesheetAddress = (): string => loadStaticFiles().get(STYLESHEET)!.address;

/** RMT-R11: the static file served at this path, or null when no file of the list has that address. */
export const staticFileAt = (path: string): StaticFile | null => [...loadStaticFiles().values()].find(({ address }) => address === path) ?? null;
