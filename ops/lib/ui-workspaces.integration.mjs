// Integration test of nbs ui with layout split (spec docs/specs/WS-workspaces.md, WS-S3c): the server runs in
// this process with a scratch config whose project has its mailbox in its workspace; the home page must list that
// mailbox's branches. Prerequisite: node and git on the PATH. Changes nothing outside the scratch folder; virsh reads
// fail harmlessly.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveUi } from "./ui-server.mjs";

const ADDRESS = "127.8.7.38";
let scratch;
let server;
let port;
let cookie;

const call = (path) =>
  new Promise((resolve, reject) => {
    const req = request({ host: ADDRESS, port, path, headers: { host: `${ADDRESS}:${port}`, ...(cookie ? { cookie } : {}) } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body: text, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-ui-ws-"));
  // A branch only the workspace's mailbox has; paths.root doesn't exist at all.
  const work = join(scratch, "seed");
  execFileSync("git", ["init", "--quiet", "-b", "main", work]);
  execFileSync("git", ["-C", work, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "--quiet", "--allow-empty", "-m", "start"]);
  execFileSync("git", ["-C", work, "branch", "feat/only-in-workspace"]);
  // LAY-R2: the mailbox in exchange/<project>/ under the split layout's root.
  mkdirSync(join(scratch, "work", "exchange", "shop"), { recursive: true });
  execFileSync("git", ["clone", "--quiet", "--bare", work, join(scratch, "work", "exchange", "shop", "mailbox.git")]);
  port = await new Promise((resolve) => {
    const probe = createServer().listen(0, ADDRESS, () => {
      const { port: free } = probe.address();
      probe.close(() => resolve(free));
    });
  });
  const config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "none", projects: [{ name: "shop", owner: "me", repo: "shop", vm: { memoryGiB: 1 } }] };
  const lines = [];
  serveUi(config, { port, say: (line) => lines.push(line), complain: (line) => lines.push(line), runs: join(scratch, "runs"), handleSignals: false, onReady: (listening) => (server = listening) });
  const until = Date.now() + 10000;
  while (!lines.some((line) => line.includes("?key="))) {
    if (Date.now() > until) throw new Error(`nbs ui did not start: ${lines.join("\n")}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const key = lines.find((line) => line.includes("?key=")).match(/\?key=(\S+)/)[1];
  cookie = (await call(`/?key=${key}`)).headers["set-cookie"][0].split(";")[0];
});
after(() => {
  server?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test("WS-R3, WS-S3c: with the setting, the home page lists the branches of the project's mailbox in its workspace", async () => {
  const page = await call("/");
  assert.equal(page.status, 200);
  assert.match(page.body, /<li>feat\/only-in-workspace<\/li>/);
});
