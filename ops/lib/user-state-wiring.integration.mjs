// Integration test of the writers of the user's state with the split layout before install-host made the instance
// folder (spec docs/specs/LAY-layout.md, LAY-R6, LAY-R4; review of slice LAY-S4): the real nbs meeting and prune
// scripts, run from a copy of ops/ in a scratch folder whose config/hosts/scratch.json sets layout "split" and a scratch
// root, and nbs ui's server in this process with a stub in place of ops/nbs.mjs. Prerequisite: node on the PATH.
// Changes nothing outside the scratch folder; virsh and git reads fail harmlessly.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serveUi } from "./ui-server.mjs";

const OPS = fileURLToPath(new URL("..", import.meta.url));
const DEFAULTS = fileURLToPath(new URL("../../config/defaults.json", import.meta.url));
const ADDRESS = "127.8.7.38";
let scratch;
let engine;
let root;
let home;

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-user-state-wiring-"));
  engine = join(scratch, "engine");
  root = join(scratch, "root");
  home = join(scratch, "home");
  // The scripts read config/ next to their ops/: a copy, so the scratch host file never enters the repo.
  cpSync(OPS, join(engine, "ops"), { recursive: true });
  mkdirSync(join(engine, "config", "hosts"), { recursive: true });
  cpSync(DEFAULTS, join(engine, "config", "defaults.json"));
  const host = { layout: "split", paths: { root }, libvirt: { pool: "nbs-wiring-none" }, projects: { shop: { github: "me/shop" } } };
  writeFileSync(join(engine, "config", "hosts", "scratch.json"), `${JSON.stringify(host, null, 2)}\n`);
  mkdirSync(root);
  mkdirSync(home);
});
after(() => rmSync(scratch, { recursive: true, force: true }));

const script = (name, ...args) =>
  spawnSync(process.execPath, [join(engine, "ops", name), ...args, "--host", "scratch"], {
    encoding: "utf8",
    env: { ...process.env, HOME: home, XDG_STATE_HOME: join(scratch, "xdg") },
  });
// Nothing written in the old places either, nor the instance folder made.
const assertNothingWritten = () => {
  assert.equal(existsSync(join(root, "nbs-instance")), false, "the instance folder is install-host's");
  assert.equal(existsSync(join(home, ".local")), false);
  assert.equal(existsSync(join(scratch, "xdg")), false);
};

test("LAY-R6, LAY-R4: a real nbs meeting prepare is refused before install-host made the instance folder", () => {
  const result = script("nbs.mjs", "meeting", "prepare", "shop");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /Cannot continue: .*is missing: run install-host/);
  const all = script("nbs.mjs", "meeting", "prepare", "--new");
  assert.equal(all.status, 1, all.stdout + all.stderr);
  assert.match(all.stderr, /run install-host/);
  assertNothingWritten();
});

test("LAY-R6: nbs meeting prepare --dry-run writes nothing, so it isn't refused", () => {
  const result = script("nbs.mjs", "meeting", "prepare", "shop", "--dry-run");
  assert.doesNotMatch(result.stderr, /run install-host/);
  assert.match(result.stdout, /dry run/);
  assertNothingWritten();
});

test("LAY-R6, PRN-R7: prune can't write its report before install-host made the instance folder, dry run included", () => {
  for (const args of [[], ["--dry-run"]]) {
    const result = script("prune.mjs", "--only", "ui-runs", ...args);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /cannot write the report: .*is missing: run install-host/);
  }
  assertNothingWritten();
});

test("LAY-R6, UI-R10: nbs ui refuses an action, whose run file it can't write, before install-host made the instance folder", { timeout: 15000 }, async () => {
  const stub = join(scratch, "nbs-stub.mjs");
  const marker = join(scratch, "stub-ran");
  writeFileSync(stub, `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "");\n`);
  const port = await new Promise((resolve) => {
    const probe = createServer().listen(0, ADDRESS, () => {
      const { port: free } = probe.address();
      probe.close(() => resolve(free));
    });
  });
  const config = { hostName: "box", root, layout: "split", libvirtPool: "none", projects: [{ name: "shop", owner: "me", repo: "shop", vm: { memoryGiB: 1 } }] };
  const runs = join(root, "nbs-instance", "state", "ui-runs");
  const lines = [];
  let server;
  serveUi(config, { port, say: (line) => lines.push(line), complain: (line) => lines.push(line), nbsScript: stub, runs, handleSignals: false, onReady: (listening) => (server = listening) });
  try {
    const until = Date.now() + 10000;
    while (!lines.some((line) => line.includes("?key="))) {
      if (Date.now() > until) throw new Error(`nbs ui did not start: ${lines.join("\n")}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    let cookie;
    const call = ({ method = "GET", path = "/", body }) =>
      new Promise((resolve, reject) => {
        const headers = { host: `${ADDRESS}:${port}`, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body), origin: `http://${ADDRESS}:${port}`, "sec-fetch-site": "same-origin" } : {}) };
        const req = request({ host: ADDRESS, port, method, path, headers }, (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () => resolve({ status: res.statusCode, body: text, headers: res.headers }));
        });
        req.on("error", reject);
        req.end(body);
      });
    const key = lines.find((line) => line.includes("?key=")).match(/\?key=(\S+)/)[1];
    cookie = (await call({ path: `/?key=${key}` })).headers["set-cookie"][0].split(";")[0];
    const token = (await call({})).body.match(/name="token" value="([^"]+)"/)[1];
    const page = await call({ method: "POST", path: "/run", body: new URLSearchParams({ token, action: "stop", target: "shop" }).toString() });
    assert.equal(page.status, 409, page.body);
    assert.match(page.body, /is missing: run install-host/);
    assert.equal(existsSync(marker), false, "the command never runs");
    assert.equal(existsSync(join(root, "nbs-instance")), false, "the instance folder is install-host's");
    // Once install-host made it, the same action runs and keeps its run file.
    mkdirSync(join(root, "nbs-instance"));
    const token2 = (await call({})).body.match(/name="token" value="([^"]+)"/)[1];
    const ran = await call({ method: "POST", path: "/run", body: new URLSearchParams({ token: token2, action: "stop", target: "shop" }).toString() });
    assert.equal(ran.status, 200, ran.body);
    assert.equal(readdirSync(runs).length, 1);
  } finally {
    server?.close();
  }
});
