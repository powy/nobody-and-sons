// Integration test of nbs ui (spec docs/specs/UI-review-interface.md): starts the real server as a child process on a
// free local port. Prerequisite: node on the PATH. Reads this repo's config/hosts/nbs-nobody-and-sons.json (read only)
// and asks libvirt for its state (an unreachable libvirt is shown in the page, not a failure). Changes nothing.
// Run: node --test "ops/**/*.integration.mjs"
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { fileURLToPath } from "node:url";

const NBS = fileURLToPath(new URL("../nbs.mjs", import.meta.url));
const children = [];
after(() => children.forEach((child) => child.kill()));

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const startUi = (port) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [NBS, "ui", "--port", String(port), "--host", "nbs-nobody-and-sons"], { stdio: ["ignore", "pipe", "pipe"] });
    children.push(child);
    let output = "";
    const done = (ready) => resolve({ child, output, ready });
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.includes(`http://127.0.0.1:${port}`)) done(true);
    });
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("exit", (code) => resolve({ child, output, ready: false, code }));
  });

const get = (port, host) =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/", headers: { host } }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body, type: res.headers["content-type"] }));
    });
    req.on("error", reject);
    req.end();
  });

test("UI-R1, UI-R3: nbs ui serves the home page on 127.0.0.1 with the declared projects", async () => {
  const port = await freePort();
  const { ready, output } = await startUi(port);
  assert.equal(ready, true, output);
  const page = await get(port, `127.0.0.1:${port}`);
  assert.equal(page.status, 200);
  assert.match(page.type, /text\/html/);
  assert.match(page.body, /nobody-and-sons/);
});

test("UI-R2: a request naming another host is refused with 421", async () => {
  const port = await freePort();
  const { ready, output } = await startUi(port);
  assert.equal(ready, true, output);
  const page = await get(port, `evil.example:${port}`);
  assert.equal(page.status, 421);
  assert.doesNotMatch(page.body, /nobody-and-sons/);
});

test("UI-R1: a port already in use stops nbs ui with that reason", async () => {
  const blocker = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => blocker.on("listening", resolve));
  const { port } = blocker.address();
  const { ready, code, output } = await startUi(port);
  blocker.close();
  assert.equal(ready, false);
  assert.equal(code, 1);
  assert.match(output, /in use/i);
});
