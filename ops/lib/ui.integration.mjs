// Integration test of nbs ui (spec docs/specs/UI-review-interface.md): starts the real server as a child process on a
// free local port. Prerequisite: node on the PATH. Reads this repo's config/hosts/nbs-nobody-and-sons.json (read only)
// and asks libvirt for its state (an unreachable libvirt is shown in the page, not a failure). Changes nothing.
// Run: node --test "ops/**/*.integration.mjs"
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";

const NBS = fileURLToPath(new URL("../nbs.mjs", import.meta.url));
const children = [];
after(() => children.forEach((child) => child.kill()));

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, "127.8.7.38", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const startUi = (port) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [NBS, "ui", "--foreground", "--port", String(port), "--host", "nbs-nobody-and-sons"], { stdio: ["ignore", "pipe", "pipe"] });
    children.push(child);
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const key = output.match(new RegExp(`http://127\\.8\\.7\\.38:${port}/\\?key=(\\S+)`))?.[1];
      if (key) resolve({ child, output, ready: true, key });
    });
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("exit", (code) => resolve({ child, output, ready: false, code }));
  });

// UI-R12: every response, refusals included, carries the security headers.
const assertSecurityHeaders = (response) => {
  assert.equal(response.headers["x-frame-options"], "DENY");
  assert.match(response.headers["content-security-policy"] ?? "", /frame-ancestors 'none'/);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers["referrer-policy"], "same-origin");
};

const get = (port, host, { path = "/", cookie, method = "GET" } = {}) =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.8.7.38", port, path, method, headers: { host, ...(cookie ? { cookie } : {}) } }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body, headers: res.headers, type: res.headers["content-type"] }));
    });
    req.on("error", reject);
    req.end();
  });

test("UI-R1, UI-R3, UI-R12, RMT-R1: nbs ui --foreground serves the home page on its own loopback address with the declared projects", { timeout: 15000 }, async () => {
  const port = await freePort();
  const { ready, output, key } = await startUi(port);
  assert.equal(ready, true, output);
  const login = await get(port, `127.8.7.38:${port}`, { path: `/?key=${key}` });
  assert.equal(login.status, 303);
  assertSecurityHeaders(login);
  const cookie = login.headers["set-cookie"][0].split(";")[0];
  const page = await get(port, `127.8.7.38:${port}`, { cookie });
  assert.equal(page.status, 200);
  assert.match(page.type, /text\/html/);
  assertSecurityHeaders(page);
  // The host copy declares the project sample (nbs--placeholder/sample); libvirt isn't reachable here, and the row
  // says so instead of failing.
  assert.match(page.body, /sample/);
  assert.match(page.body, /nbs--placeholder\/sample/);
  const row = page.body.slice(page.body.indexOf("nbs--placeholder/sample"));
  // The VM cell: libvirt's error, no VM yet, or a domain state on a host where it exists.
  assert.match(row.slice(0, 600), /libvirt can(&#39;|')t be read|no VM yet|<td[^>]*>(running|shut off|paused)<\/td>/);
});

test("RMT-R9, RMT-R11, RMT-D8: the page's stylesheet is served at its address, cached for good, and no other file is", { timeout: 15000 }, async () => {
  const port = await freePort();
  const { ready, output, key } = await startUi(port);
  assert.equal(ready, true, output);
  const host = `127.8.7.38:${port}`;
  const cookie = (await get(port, host, { path: `/?key=${key}` })).headers["set-cookie"][0].split(";")[0];
  const home = await get(port, host, { cookie });
  assertSecurityHeaders(home);
  const path = home.body.match(/<link rel="stylesheet" href="([^"]+)">/)?.[1];
  assert.ok(path, home.body.slice(0, 500));
  const css = await get(port, host, { path, cookie });
  assert.equal(css.status, 200);
  assert.equal(css.type, "text/css; charset=utf-8");
  assert.equal(css.body, readFileSync(new URL("../static/ui.css", import.meta.url), "utf8"));
  assert.equal(css.headers["cache-control"], "private, max-age=31536000, immutable");
  assert.equal(css.headers["x-content-type-options"], "nosniff");
  // UI-R12: but for the cache, the security headers of any response.
  assertSecurityHeaders({ headers: { ...css.headers, "cache-control": "no-store" } });
  for (const other of ["/static/", "/static/ui.css", "/static/0000000000000000/ui.css", `${path}x`, path.replace("ui.css", "..%2f..%2flib%2fui.mjs"), path.replace("ui.css", "../../lib/ui.mjs")]) {
    const refused = await get(port, host, { path: other, cookie });
    assert.equal(refused.status, 404, other);
    assertSecurityHeaders(refused);
  }
  const posted = await get(port, host, { path, cookie, method: "POST" });
  assert.equal(posted.status, 405);
  assert.equal(posted.headers.allow, "GET");
  // UI-R11, UI-R2: the stylesheet needs the launch cookie and the server's own address, like every request.
  assert.equal((await get(port, host, { path })).status, 401);
  assert.equal((await get(port, `evil.example:${port}`, { path, cookie })).status, 421);
});

test("UI-R11: without the launch secret, the page is refused with 401", { timeout: 15000 }, async () => {
  const port = await freePort();
  const { ready, output } = await startUi(port);
  assert.equal(ready, true, output);
  const page = await get(port, `127.8.7.38:${port}`);
  assert.equal(page.status, 401);
  assertSecurityHeaders(page);
  assert.match(page.body, /nbs ui/);
  assert.doesNotMatch(page.body, /sample/);
});

test("UI-R2: a request naming another host is refused with 421", { timeout: 15000 }, async () => {
  const port = await freePort();
  const { ready, output } = await startUi(port);
  assert.equal(ready, true, output);
  const page = await get(port, `evil.example:${port}`);
  assert.equal(page.status, 421);
  assertSecurityHeaders(page);
  assert.doesNotMatch(page.body, /sample/);
});

test("UI-R1: a port already in use stops nbs ui --foreground with that reason", { timeout: 15000 }, async () => {
  const blocker = createServer().listen(0, "127.8.7.38");
  await new Promise((resolve) => blocker.on("listening", resolve));
  const { port } = blocker.address();
  const { ready, code, output } = await startUi(port);
  blocker.close();
  assert.equal(ready, false);
  assert.notEqual(code, 0);
  assert.match(output, /in use/i);
});

test("UI-R1, UI-D7: the server listens on its own loopback address only, not on 127.0.0.1 nor ::1", { timeout: 15000 }, async (t) => {
  const port = await freePort();
  const { ready, output } = await startUi(port);
  assert.equal(ready, true, output);
  const refusedOn = (host) =>
    new Promise((resolve) => {
      const socket = connect({ host, port });
      socket.on("connect", () => {
        socket.destroy();
        resolve("connected");
      });
      socket.on("error", (error) => resolve(error.code));
    });
  // Could fail wrongly if another program happens to hold this port on 127.0.0.1: freePort checks only 127.8.7.38.
  assert.equal(await refusedOn("127.0.0.1"), "ECONNREFUSED");
  const result = await new Promise((resolve) => {
    const socket = connect({ host: "::1", port });
    socket.on("connect", () => {
      socket.destroy();
      resolve("connected");
    });
    socket.on("error", (error) => resolve(error.code));
  });
  if (result === "EADDRNOTAVAIL" || result === "ENETUNREACH") return t.skip("this machine has no ::1");
  assert.equal(result, "ECONNREFUSED");
});
