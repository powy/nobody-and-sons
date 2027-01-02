// RMT-R10: what lets the interface be installed on a phone's home screen: the manifest, its two icons, the links the
// pages of the remote name carry. Which pages get them, over a real server: ui-remote-actions.integration.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { crc32, inflateSync } from "node:zlib";
import { classifyRequest } from "./ui-access.ts";
import { runPageStart } from "./ui-actions.mjs";
import { drawIcon } from "./ui-icon.ts";
import { manifestAddress, staticFileAt, stylesheetAddress } from "./ui-static.ts";
import { page, withHomeScreenLinks } from "./ui.mjs";

const fileAt = (address: string) => {
  const file = staticFileAt(address);
  assert.ok(file, address);
  return file;
};
const manifest = () => JSON.parse(fileAt(manifestAddress()).content.toString("utf8"));
const iconAddresses = (): string[] => manifest().icons.map(({ src }: { src: string }) => src);

/** A PNG's size, color type and pixels (each row: its filter byte, then 3 bytes a pixel), every chunk's checksum checked. */
const readPng = (png: Buffer) => {
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "a PNG's signature");
  const chunks: { type: string; data: Buffer }[] = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    const typed = png.subarray(at + 4, at + 8 + length);
    assert.equal(png.readUInt32BE(at + 8 + length), crc32(typed), "a chunk's checksum");
    chunks.push({ type: typed.toString("latin1", 0, 4), data: typed.subarray(4) });
    at += 12 + length;
  }
  assert.deepEqual([chunks[0].type, chunks.at(-1)?.type], ["IHDR", "IEND"]);
  const header = chunks[0].data;
  const pixels = inflateSync(Buffer.concat(chunks.filter(({ type }) => type === "IDAT").map(({ data }) => data)));
  return { width: header.readUInt32BE(0), height: header.readUInt32BE(4), depth: header[8], colorType: header[9], pixels };
};

test("RMT-R10, RMT-D8: the manifest and its icons are served at addresses holding their digests", () => {
  for (const address of [manifestAddress(), ...iconAddresses()]) {
    const digest = createHash("sha256").update(fileAt(address).content).digest("hex");
    assert.equal(address.split("/")[2], digest.slice(0, 16), address);
  }
});

test("RMT-R10: the manifest describes an app that opens on /pair", () => {
  assert.match(manifestAddress(), /^\/static\/[0-9a-f]{16}\/manifest\.webmanifest$/);
  assert.equal(fileAt(manifestAddress()).type, "application/manifest+json");
  const { name, short_name: shortName, start_url: start, display, id, scope } = manifest();
  assert.equal(name, "Nobody & Sons");
  assert.equal(shortName, "nbs");
  assert.equal(display, "standalone");
  // RMT-Q14: an app without the browser's cookies can then be paired; a paired one is sent to the home page.
  assert.equal(start, "/pair");
  // The app stays the same one when the manifest's address or its start address changes; every page is inside it.
  assert.deepEqual([id, scope], ["/", "/"]);
});

test("RMT-R10: the manifest names two icons, 192 and 512 px, that are served with their real sizes", () => {
  const { icons } = manifest();
  assert.deepEqual(icons.map(({ src: _src, ...rest }: { src: string }) => rest), [
    { sizes: "192x192", type: "image/png", purpose: "any maskable" },
    { sizes: "512x512", type: "image/png", purpose: "any maskable" },
  ]);
  for (const { src, sizes } of icons) {
    assert.match(src, /^\/static\/[0-9a-f]{16}\/icon-(192|512)\.png$/);
    assert.equal(fileAt(src).type, "image/png");
    const { width, height } = readPng(fileAt(src).content);
    assert.equal(`${width}x${height}`, sizes);
  }
});

test("RMT-R10: the icons committed are the ones the script draws, opaque, and a round mask cuts nothing of the drawing", () => {
  for (const size of [192, 512]) {
    const committed = readPng(readFileSync(new URL(`../static/icon-${size}.png`, import.meta.url)));
    const drawn = readPng(drawIcon(size));
    // The pixels, not the bytes: another version of zlib may compress them otherwise.
    assert.ok(committed.pixels.equals(drawn.pixels), `icon-${size}.png is not what ops/draw-icons.mjs draws`);
    for (let y = 0; y < size; y += 1) assert.equal(committed.pixels[y * (1 + size * 3)], 0, "rows are not filtered: pixelAt reads them as they are");
    assert.deepEqual([committed.depth, committed.colorType], [8, 2], "8 bits a channel, no transparency");
    const pixelAt = (x: number, y: number) => {
      const start = y * (1 + size * 3) + 1 + x * 3;
      return committed.pixels.readUIntBE(start, 3);
    };
    const background = pixelAt(0, 0);
    const colors = new Set<number>();
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        // A phone may keep only the middle circle, 80 % of the width.
        if (Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) <= size * 0.4) colors.add(pixelAt(x, y));
        else if (pixelAt(x, y) !== background) assert.fail(`${size} px: drawn outside the circle at ${x},${y}`);
      }
    }
    assert.ok(colors.size > 1, "something is drawn");
  }
});

test("RMT-R10: every page sets the theme color, its background in each setting; the manifest has the light one", () => {
  const css = fileAt(stylesheetAddress()).content.toString("utf8");
  const [, light, dark] = css.match(/--page: light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)/) ?? [];
  assert.ok(light && dark);
  // The run page is streamed: it has its own beginning.
  for (const html of [page("title", ""), runPageStart({ label: "nbs start shop" })]) {
    assert.deepEqual(html.match(/<meta name="theme-color"[^>]*>/g), [
      `<meta name="theme-color" media="(prefers-color-scheme: light)" content="${light}">`,
      `<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${dark}">`,
    ]);
  }
  const { theme_color: theme, background_color: background } = manifest();
  assert.deepEqual([theme, background], [light, light]);
});

test("RMT-R10: a page gets its links to the manifest and to an icon in its head, once, and only when asked", () => {
  const plain = page("a </head> title", "<p>a </head> body</p>");
  assert.doesNotMatch(plain, /rel="(manifest|icon)"/);
  const linked = withHomeScreenLinks(plain);
  for (const link of [`<link rel="manifest" href="${manifestAddress()}">`, `<link rel="icon" href="${iconAddresses()[0]}">`]) {
    assert.equal(linked.split(link).length, 2, linked);
    assert.ok(linked.indexOf(link) < linked.indexOf("</head>"), link);
  }
  assert.equal(linked.replace(/<link rel="(manifest|icon)"[^>]*>\n/g, ""), plain, "nothing else changes");
});

test("RMT-R10, RMT-Q12: an allowed login gets the manifest and its icons without a device cookie, as a browser asks for them", () => {
  const remote = { name: "box.tail1234.ts.net", logins: ["me@example.com"] };
  const ask = (path: string, login: string) =>
    classifyRequest({ remote, port: 8738, headers: { host: remote.name, "tailscale-user-login": login }, method: "GET", path, peer: "127.0.0.1", devices: [], locks: new Map(), now: 0 }).kind;
  for (const path of [manifestAddress(), ...iconAddresses()]) {
    assert.equal(ask(path, "me@example.com"), "static", path);
    assert.equal(ask(path, "other@example.com"), "refuse", path);
  }
});
