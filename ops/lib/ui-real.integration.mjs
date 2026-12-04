// Integration test of real runs from the page (spec docs/specs/UI-review-interface.md, UI-S3): the server runs in this
// process, with a stub in place of ops/nbs.mjs that prints its arguments and exits 0, so the whole path dry run →
// form → real run is exercised without a VM. Its run files go to a scratch folder. Prerequisite: node on the PATH.
// Changes nothing outside the scratch folder; virsh and git reads for the home page fail harmlessly.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveUi } from "./ui-server.mjs";

const ADDRESS = "127.8.7.38";
let scratch;
let server;
let port;
let runs;

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-ui-real-"));
  runs = join(scratch, "runs");
  const stub = join(scratch, "nbs-stub.mjs");
  writeFileSync(stub, `console.log("stub nbs: " + process.argv.slice(2).join(" "));\n`);
  port = await new Promise((resolve) => {
    const probe = createServer().listen(0, ADDRESS, () => {
      const { port: free } = probe.address();
      probe.close(() => resolve(free));
    });
  });
  const config = { hostName: "box", root: join(scratch, "srv"), libvirtPool: "none", projects: [{ name: "shop", owner: "me", repo: "shop", vm: { memoryGiB: 1 } }] };
  const lines = [];
  serveUi(config, {
    port,
    say: (line) => lines.push(line),
    complain: (line) => lines.push(line),
    nbsScript: stub,
    runs,
    handleSignals: false,
    onReady: (listening) => {
      server = listening;
    },
  });
  while (!lines.some((line) => line.includes("?key="))) await new Promise((resolve) => setTimeout(resolve, 20));
  const key = lines.find((line) => line.includes("?key=")).match(/\?key=(\S+)/)[1];
  const login = await call({ path: `/?key=${key}` });
  cookie = login.headers["set-cookie"][0].split(";")[0];
  token = (await call({})).body.match(/name="token" value="([^"]+)"/)[1];
});
after(() => {
  server?.close();
  rmSync(scratch, { recursive: true, force: true });
});

let cookie;
let token;

function call({ method = "GET", path = "/", body }) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: ADDRESS,
        port,
        method,
        path,
        headers: {
          host: `${ADDRESS}:${port}`,
          ...(cookie ? { cookie } : {}),
          ...(body ? { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body), origin: `http://${ADDRESS}:${port}`, "sec-fetch-site": "same-origin" } : {}),
        },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: text, headers: res.headers }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const post = (fields) => call({ method: "POST", path: "/run", body: new URLSearchParams({ token, ...fields }).toString() });
const realToken = (page) => page.body.match(/name="real" value="([^"]+)"/)?.[1];

test("UI-R7, UI-R10: a clean dry run of stop offers its real run, which runs nbs without --dry-run and keeps a real run file", { timeout: 15000 }, async () => {
  const dry = await post({ action: "stop", target: "shop" });
  assert.match(dry.body, /stub nbs: stop shop --dry-run --host box/);
  const real = realToken(dry);
  assert.ok(real, "no real-run form after a clean dry run");
  const page = await post({ real });
  assert.equal(page.status, 200);
  assert.match(page.body, /stub nbs: stop shop --host box/);
  assert.doesNotMatch(page.body, /--dry-run --host/);
  assert.equal(realToken(page), undefined);
  const file = readdirSync(runs).find((name) => name.endsWith("_stop_shop_real.log"));
  assert.ok(file);
  assert.match(readFileSync(join(runs, file), "utf8"), /stub nbs: stop shop --host box/);
});

test("UI-R7: a real-run token works once", { timeout: 15000 }, async () => {
  const real = realToken(await post({ action: "start", target: "shop" }));
  assert.equal((await post({ real })).status, 200);
  assert.equal((await post({ real })).status, 403);
});

test("UI-R7: a real run ends the other offers", { timeout: 15000 }, async () => {
  const first = realToken(await post({ action: "stop", target: "shop" }));
  const second = realToken(await post({ action: "start", target: "shop" }));
  assert.equal((await post({ real: second })).status, 200);
  assert.equal((await post({ real: first })).status, 403);
});

test("UI-R8: a clean dry run of a root command shows its terminal lines and no real-run form", { timeout: 15000 }, async () => {
  const page = await post({ action: "project-update", target: "shop" });
  assert.equal(realToken(page), undefined);
  assert.match(page.body, /ops\/nbs\.mjs project update shop --host box/);
  assert.match(page.body, /sudo .*add-project\.mjs shop --host box/);
});

test("UI-D10: no marker is left once a run has ended", { timeout: 15000 }, async () => {
  await post({ action: "stop", target: "shop" });
  assert.equal(readdirSync(runs).includes("running.json"), false);
});
