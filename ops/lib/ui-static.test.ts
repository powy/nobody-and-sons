// RMT-R9, RMT-R11: the interface's static files: the fixed list, their addresses, and what every page
// holds: the link to the stylesheet, the viewport line, tables that can become cards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isEngineFile } from "./engine.mjs";
import { busyPage, runPageEnd, runPageStart } from "./ui-actions.mjs";
import { devicesPage } from "./ui-devices-page.ts";
import { staticFileAt, stylesheetAddress } from "./ui-static.ts";
import { refusalPage, renderHome } from "./ui.mjs";

const css = readFileSync(new URL("../static/ui.css", import.meta.url));

test("RMT-R9, RMT-D8: the stylesheet is served as CSS, at an address holding the digest of its content", () => {
  const address = stylesheetAddress();
  const digest = address.match(/^\/static\/([0-9a-f]{16,64})\/ui\.css$/)?.[1];
  assert.ok(digest, address);
  assert.ok(createHash("sha256").update(css).digest("hex").startsWith(digest));
  const file = staticFileAt(address);
  assert.equal(file?.type, "text/css; charset=utf-8");
  assert.deepEqual(file?.content, css);
});

test("RMT-R11: no other path names a static file", () => {
  const address = stylesheetAddress();
  const others = [
    "", "/", "/static", "/static/", "/static/ui.css", "/ui.css", "/static/0000000000000000/ui.css",
    `${address}/`, `${address}x`, `/${address}`, address.toUpperCase(), address.replace("ui.css", "ui%2Ecss"), address.replace("ui.css", ""),
    address.replace("ui.css", "../ui.css"), address.replace("ui.css", "../../lib/ui.mjs"), address.replace("ui.css", "ui.mjs"),
    "/static/../lib/ui.mjs", "/static/%2e%2e/lib/ui.mjs", "/etc/passwd", "constructor", "__proto__", "toString",
  ];
  for (const path of others) assert.equal(staticFileAt(path), null, path);
});

const facts = {
  hostName: "box",
  memAvailableKiB: null,
  factory: { baseImage: true },
  projects: [{ name: "shop", github: "me/shop", memoryGiB: 4, domainState: "running", branches: ["feat/a"] }],
  formToken: "t",
  runs: ["2026-12-04T10-00-00-000Z_start_shop_dry-run.log"],
  now: new Date("2026-12-04T10:30:00Z"),
  disks: { at: "2026-12-04T10:00:00Z", disks: [{ what: "archive", path: "/srv", totalBytes: 100, usedBytes: 99, freeBytes: 1 }] },
  lastPrune: { at: "2026-12-04T10:00:00Z", dryRun: true, failed: true, reason: "refused", targets: [{ target: "runs", bytes: 1, notPruned: 1 }] },
};
const emptyFacts = { ...facts, projects: [], disks: null, lastPrune: null, runs: [] };
const ended = { status: 0, signal: null, fileError: "disk full", pageSkipped: true };
const realOffer = { kind: "real", label: "start shop", formToken: "t", realToken: "r" };
const terminalOffer = { kind: "terminal", nbsLine: "nbs factory update", sudoLines: ["sudo x"] };
const devicesFacts: Parameters<typeof devicesPage>[0] = {
  devices: { ok: true, devices: [{ id: "d1", name: "phone", login: "me@example.com", rights: "read", secretHash: "", created: facts.disks.at, lastSeen: facts.disks.at }] },
  acts: { ok: true, lines: [{ id: "a1", time: facts.disks.at, device: "phone", login: "me@example.com", what: "nbs stop shop", project: "shop", result: "exited with 0" }], unreadable: 1 },
  refusals: { ok: true, lines: [{ time: facts.disks.at, count: 2 }], unreadable: 0 },
  running: undefined,
};
const pages: Record<string, string> = {
  devices: devicesPage(devicesFacts),
  home: renderHome(facts),
  "home without a project": renderHome(emptyFacts),
  busy: busyPage({ label: "nbs start shop", started: "2026-12-04T10:00:00Z" }),
  "run, real offer": runPageStart({ label: "nbs start shop" }) + runPageEnd(ended, realOffer),
  "run, terminal lines": runPageStart({ label: "nbs factory update" }) + runPageEnd(ended, terminalOffer),
  ...Object.fromEntries([400, 401, 403, 404, 405, 409, 413, 421, 500].map((status) => [`refusal ${status}`, refusalPage(status, "why")])),
};

test("RMT-R9: every page links the stylesheet, once, in its head", () => {
  for (const [name, html] of Object.entries(pages)) {
    assert.deepEqual(html.match(/<link\b[^>]*>/g), [`<link rel="stylesheet" href="${stylesheetAddress()}">`], name);
    assert.ok(html.indexOf("<link") < html.indexOf("</head>"), name);
  }
});

test("RMT-R9: no page holds a style element or attribute", () => {
  for (const [name, html] of Object.entries(pages)) assert.doesNotMatch(html, /<style\b|<[^>]*\sstyle\s*=/i, name);
});

test("RMT-R9: every page has the viewport line, once, in its head, and lets the reader zoom", () => {
  for (const [name, html] of Object.entries(pages)) {
    assert.deepEqual(html.match(/<meta name="viewport"[^>]*>/g), ['<meta name="viewport" content="width=device-width, initial-scale=1">'], name);
    assert.ok(html.indexOf('name="viewport"') < html.indexOf("</head>"), name);
  }
});

test("RMT-R9: no table is wider than a card: its headings are apart, and each cell but a row's first, the card's name, carries its own", () => {
  const tables = Object.values(pages).flatMap((html) => html.match(/<table>.*?<\/table>/gs) ?? []);
  assert.equal(tables.length, Object.values(pages).join("").split("<table").length - 1, "a table with attributes is not read here");
  assert.ok(tables.some((table) => table.includes("me/shop")) && tables.some((table) => table.includes("archive")), "the projects and the disks");
  assert.ok(tables.some((table) => table.includes("Last seen")) && tables.some((table) => table.includes("nbs stop shop")), "the devices and their acts");
  for (const table of tables) {
    const [, head, body] = table.match(/^<table><thead><tr>(.*?)<\/tr><\/thead><tbody>(.*)<\/tbody><\/table>$/s) ?? [];
    assert.ok(head && body, table);
    const headings = [...head.matchAll(/<th>(.*?)<\/th>/g)].map((match) => match[1]);
    const rows = body.match(/<tr>.*?<\/tr>/gs) ?? [];
    assert.ok(rows.length > 0, table);
    for (const row of rows) {
      const labels = [...row.matchAll(/<td(?: data-label="([^"]*)")?>/g)].map((match) => match[1]);
      assert.deepEqual(labels, [undefined, ...headings.slice(1)], row);
    }
  }
});

// The timers' scripts (prune, the review) load the interface's modules from the installed engine, which has no ops/static/.
test("RMT-D18, HRLY-D4: the interface's modules load from the installed engine, which holds no stylesheet; a server there never listens", async () => {
  const checkout = fileURLToPath(new URL("../..", import.meta.url));
  const engine = mkdtempSync(join(tmpdir(), "nbs-engine-"));
  try {
    const files = globSync(["ops/**/*.*", "package.json"], { cwd: checkout }).filter(isEngineFile);
    assert.ok(files.includes("ops/lib/ui-server.mjs") && !files.includes("ops/static/ui.css"));
    for (const file of files) cpSync(join(checkout, file), join(engine, file));
    const { serveUi } = await import(pathToFileURL(join(engine, "ops/lib/ui-server.mjs")).href);
    // RMT-D18: only a server needs the files, and it says so before it listens.
    const started = new Promise((resolve, reject) => {
      const onReady = (server: { close: () => void }) => {
        server.close();
        resolve("listening");
      };
      serveUi({ hostName: "box", projects: [] }, { port: 0, say: () => {}, complain: () => {}, runs: engine, reports: engine, handleSignals: false, onReady }).then(resolve, reject);
    });
    await assert.rejects(started, { code: "ENOENT" });
  } finally {
    rmSync(engine, { recursive: true, force: true });
  }
});

test("RMT-R9: the stylesheet styles what the pages mark, and loads nothing else", () => {
  const text = css.toString("utf8");
  assert.match(text, /\.problem\s*\{/);
  assert.doesNotMatch(text, /@import|url\(/i);
});
