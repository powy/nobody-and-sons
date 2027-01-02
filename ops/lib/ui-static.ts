// RMT-R9, RMT-R10, RMT-R11, RMT-D8: the interface's static files: a fixed list, from ops/static/ but for the manifest,
// made here; each is served at an address that holds its content's digest. A request's path is only compared with
// those addresses, never used to find a file.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ICON_SIZES, iconName } from "./ui-icon.ts";

export type StaticFile = { address: string; type: string; content: Buffer };

const STYLESHEET = "ui.css";
const MANIFEST = "manifest.webmanifest";
const ICON_TYPE = "image/png";
/** All that is ever served from ops/static/, with each file's type. */
const SERVED = [{ name: STYLESHEET, type: "text/css; charset=utf-8" }, ...ICON_SIZES.map((size) => ({ name: iconName(size), type: ICON_TYPE }))];
const DIGEST_LENGTH = 16;

/** RMT-R10: the color a browser gives to what surrounds a page: the stylesheet's --page, light and dark. */
export const THEME_COLORS = { light: "#ffffff", dark: "#161616" };

const staticFile = (name: string, type: string, content: Buffer): StaticFile => ({
  address: `/static/${createHash("sha256").update(content).digest("hex").slice(0, DIGEST_LENGTH)}/${name}`,
  type,
  content,
});

/**
 * RMT-R10: what the phone's home screen needs to know. Made here because it names the icons by their addresses. The
 * same in every installation: it is served before any pairing (RMT-Q12).
 */
const manifestText = (addressOfIcon: (size: number) => string): string =>
  JSON.stringify({
    // Apart from start_url, which would otherwise be what tells an installed app from another.
    id: "/",
    name: "Nobody & Sons",
    short_name: "nbs",
    // RMT-Q14: a device already paired is sent to the home page from there.
    start_url: "/pair",
    scope: "/",
    display: "standalone",
    theme_color: THEME_COLORS.light,
    background_color: THEME_COLORS.light,
    icons: ICON_SIZES.map((size) => ({ src: addressOfIcon(size), sizes: `${size}x${size}`, type: ICON_TYPE, purpose: "any maskable" })),
  });

const readServed = (): ReadonlyMap<string, StaticFile> => {
  const read = new Map(SERVED.map(({ name, type }) => [name, staticFile(name, type, readFileSync(new URL(`../static/${name}`, import.meta.url)))]));
  const manifest = manifestText((size) => read.get(iconName(size))!.address);
  return new Map([...read, [MANIFEST, staticFile(MANIFEST, "application/manifest+json", Buffer.from(manifest))]]);
};

let loaded: ReadonlyMap<string, StaticFile> | undefined;

/**
 * The files by name, read once: an address and its content always match, even when a file changes under a running
 * server. Read at the first call, not at import: the installed engine loads this module and has no ops/static/
 * (HRLY-D4). Throws when a file can't be read: the server calls it before it listens.
 */
export const loadStaticFiles = (): ReadonlyMap<string, StaticFile> => (loaded ??= readServed());

const addressOf = (name: string): string => loadStaticFiles().get(name)!.address;
/** RMT-R9: the address of the stylesheet, for the pages' link. */
export const stylesheetAddress = (): string => addressOf(STYLESHEET);
/** RMT-R10: the address of the web app manifest, for the link of the remote name's pages. */
export const manifestAddress = (): string => addressOf(MANIFEST);
/** RMT-R10: the address of the small icon, for the same pages. */
export const iconAddress = (): string => addressOf(iconName(ICON_SIZES[0]));

/** RMT-R11: the static file served at this path, or null when no file of the list has that address. */
export const staticFileAt = (path: string): StaticFile | null => [...loadStaticFiles().values()].find(({ address }) => address === path) ?? null;
