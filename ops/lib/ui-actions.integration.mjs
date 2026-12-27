// Integration test of nbs ui's actions (spec docs/specs/UI-review-interface.md, UI-S2, UI-S3): starts the real server as a
// child process on a free port of its loopback address, with its run files in a scratch folder (XDG_STATE_HOME).
// Prerequisite: node on the PATH. Reads config/hosts/nbs-nobody-and-sons.json (read only); the commands run are
// `prune --dry-run` (PRN-R9: reads libvirt and the pool, writes its report in the scratch state folder) and
// `nbs start sample --dry-run`, which change nothing (libvirt unreachable or no VM: it stops with the reason, so
// it doesn't end with exit 0, and no real run is offered: the tests rely on that). On a machine that has an nbs-sample
// VM (a test host leaves one, shut off), the dry run succeeds: the test that needs it to fail skips, saying so. The path dry run → form →
// real run is not exercised here (no VM); see the slice's report.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runChild } from "./ui-server.mjs";

const NBS = fileURLToPath(new URL("../nbs.mjs", import.meta.url));
const ADDRESS = "127.8.7.38";
const children = [];
let state;
before(() => {
  state = mkdtempSync(join(tmpdir(), "nbs-ui-state-"));
});
after(() => {
  children.forEach((child) => child.kill());
  rmSync(state, { recursive: true, force: true });
});

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, ADDRESS, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const startUi = async () => {
  const port = await freePort();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [NBS, "ui", "--foreground", "--port", String(port), "--host", "nbs-nobody-and-sons"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, XDG_STATE_HOME: state },
    });
    children.push(child);
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const key = output.match(/\?key=(\S+)/)?.[1];
      if (key) resolve({ port, key });
    });
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("exit", () => reject(new Error(output)));
  });
};

const call = (port, { method = "GET", path = "/", cookie, body, headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const req = request(
      {
        host: ADDRESS,
        port,
        method,
        path,
        headers: {
          host: `${ADDRESS}:${port}`,
          ...(cookie ? { cookie } : {}),
          ...(body ? { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) } : {}),
          ...headers,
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

const login = async () => {
  const { port, key } = await startUi();
  const answer = await call(port, { path: `/?key=${key}` });
  const cookie = answer.headers["set-cookie"][0].split(";")[0];
  const home = await call(port, { cookie });
  const token = home.body.match(/name="token" value="([^"]+)"/)?.[1];
  assert.ok(token, home.body.slice(0, 500));
  return { port, cookie, token };
};

const runsKept = () => (existsSync(join(state, "nbs", "ui-runs")) ? readdirSync(join(state, "nbs", "ui-runs")) : []);

test("UI-R4: a command has no terminal: opening /dev/tty fails, so ssh, sudo or git can't prompt and wait", { timeout: 15000 }, async () => {
  const chunks = [];
  const result = await runChild({
    command: process.execPath,
    args: ["-e", "try { require('fs').openSync('/dev/tty', 'r'); console.log('tty opened'); } catch (error) { console.log('no tty:', error.code); }"],
    onOutput: (text) => chunks.push(text),
  });
  assert.equal(result.status, 0);
  assert.match(chunks.join(""), /no tty/);
});

test("UI-R4: a command gets no graphical session nor askpass program, and git never prompts", { timeout: 15000 }, async () => {
  const saved = { DISPLAY: process.env.DISPLAY, SSH_ASKPASS: process.env.SSH_ASKPASS };
  process.env.DISPLAY = ":0";
  process.env.SSH_ASKPASS = "/usr/bin/ssh-askpass";
  const chunks = [];
  try {
    await runChild({
      command: process.execPath,
      args: ["-e", "console.log(JSON.stringify([process.env.DISPLAY ?? null, process.env.SSH_ASKPASS ?? null, process.env.GIT_TERMINAL_PROMPT, process.env.SSH_ASKPASS_REQUIRE]))"],
      onOutput: (text) => chunks.push(text),
    });
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  assert.deepEqual(JSON.parse(chunks.join("")), [null, null, "0", "never"]);
});

test("UI-D9: a command past its time limit is stopped, with what it started", { timeout: 15000 }, async () => {
  const started = Date.now();
  const result = await runChild({
    command: process.execPath,
    args: ["-e", "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' }); setTimeout(() => {}, 60000);"],
    onOutput: () => {},
    timeoutMs: 500,
  });
  assert.equal(result.timedOut, true);
  assert.ok(Date.now() - started < 10000);
});

test("UI-R4: a command reading stdin gets end of file at once: it can never wait for an answer", { timeout: 15000 }, async () => {
  const chunks = [];
  const result = await runChild({
    command: process.execPath,
    args: ["-e", "let n=0; process.stdin.on('data', (d) => (n += d.length)); process.stdin.on('end', () => { console.log('stdin closed after', n); process.exit(3); });"],
    onOutput: (text) => chunks.push(text),
  });
  assert.equal(result.status, 3);
  assert.match(chunks.join(""), /stdin closed after 0/);
});

test("UI-R4, UI-R5, UI-R10: a dry run from the page streams nbs's output with its exit status, and keeps it in a file", { timeout: 60000 }, async () => {
  const { port, cookie, token } = await login();
  const before = runsKept().length;
  // The headers a browser sends with the page's form (Referrer-Policy: same-origin).
  const page = await call(port, { method: "POST", path: "/run", cookie, body: `action=start&target=sample&token=${token}`, headers: { origin: `http://${ADDRESS}:${port}`, "sec-fetch-site": "same-origin" } });
  assert.equal(page.status, 200);
  assert.equal(page.headers["transfer-encoding"], "chunked");
  assert.match(page.body, /nbs start sample --dry-run/);
  assert.match(page.body, /nbs-sample/);
  assert.match(page.body, /exit(ed with)? \d/);
  assert.equal(page.headers["x-frame-options"], "DENY");
  const kept = runsKept();
  assert.equal(kept.length, before + 1);
  const file = kept.find((name) => name.includes("_start_sample_dry-run"));
  assert.ok(file, kept.join(", "));
  assert.match(readFileSync(join(state, "nbs", "ui-runs", file), "utf8"), /nbs-sample/);
  const shown = await call(port, { path: `/runs/${file}`, cookie });
  assert.equal(shown.status, 200);
  assert.match(shown.headers["content-type"], /text\/plain/);
  assert.match(shown.body, /nbs-sample/);
});

test("UI-R6: a POST without the form token, or from another origin, runs nothing and is refused with 403", { timeout: 15000 }, async () => {
  const { port, cookie, token } = await login();
  const before = runsKept().length;
  const noToken = await call(port, { method: "POST", path: "/run", cookie, body: "action=start&target=sample" });
  const otherOrigin = await call(port, { method: "POST", path: "/run", cookie, body: `action=start&target=sample&token=${token}`, headers: { origin: "http://evil.example" } });
  assert.equal(noToken.status, 403);
  assert.equal(otherOrigin.status, 403);
  assert.equal(runsKept().length, before);
});

test("UI-R6: a GET never runs anything", { timeout: 15000 }, async () => {
  const { port, cookie, token } = await login();
  const before = runsKept().length;
  const answer = await call(port, { path: `/run?action=start&target=sample&token=${token}`, cookie });
  assert.equal(answer.status, 405);
  assert.equal(runsKept().length, before);
});

test("UI-R10: only kept run files are served, never another path", { timeout: 15000 }, async () => {
  const { port, cookie } = await login();
  for (const path of ["/runs/..%2F..%2Fetc%2Fpasswd", "/runs/../ui-runs", "/runs/notes.txt"]) {
    const answer = await call(port, { path, cookie });
    assert.equal(answer.status, 404, path);
  }
});

test("UI-R9: a browser that leaves during a run stops neither the command nor the server", { timeout: 60000 }, async () => {
  const { port, cookie, token } = await login();
  const before = runsKept().length;
  const marker = await new Promise((resolve) => {
    const body = `action=start&target=sample&token=${token}`;
    const req = request({
      host: ADDRESS,
      port,
      method: "POST",
      path: "/run",
      headers: { host: `${ADDRESS}:${port}`, cookie, "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) },
    });
    req.on("response", (res) => {
      // UI-D10: the server wrote the running command's marker before answering (read now, checked below).
      const path = join(state, "nbs", "ui-runs", "running.json");
      const text = existsSync(path) ? readFileSync(path, "utf8") : null;
      res.destroy();
      resolve(text);
    });
    req.on("error", () => resolve(null));
    req.end(body);
  });
  assert.ok(marker, "no marker while the command ran");
  assert.equal(typeof JSON.parse(marker).pgid, "number");
  assert.equal(JSON.parse(marker).label, "nbs start sample --dry-run");
  // The run finishes on its own: its file ends with the command's output and its exit status.
  const finished = () => {
    const files = runsKept();
    if (files.length === before) return null;
    const text = readFileSync(join(state, "nbs", "ui-runs", files.sort().at(-1)), "utf8");
    return /exit(ed with)? \d/.test(text) ? text : null;
  };
  const deadline = Date.now() + 45000;
  while (!finished() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200));
  const text = finished();
  assert.ok(text, "the run file never got its exit status");
  assert.match(text, /nbs-sample/);
  const home = await call(port, { cookie });
  assert.equal(home.status, 200);
  assert.equal(runsKept().length, before + 1);
});

test("UI-R7: a dry run that doesn't end with exit 0 offers no real run", { timeout: 60000 }, async (t) => {
  const { port, cookie, token } = await login();
  const page = await call(port, { method: "POST", path: "/run", cookie, body: `action=start&target=sample&token=${token}`, headers: { origin: `http://${ADDRESS}:${port}`, "sec-fetch-site": "same-origin" } });
  if (/exited with 0\b/.test(page.body)) {
    assert.match(page.body, /name="real"/, "a dry run that ends with 0 offers the real run");
    return t.skip("nbs-sample exists here, so its dry run succeeds: this case needs a machine without it");
  }
  assert.match(page.body, /exited with [1-9]/);
  assert.doesNotMatch(page.body, /name="real"/);
});

test("UI-R7: a real run with a token the server never issued runs nothing and is refused with 403", { timeout: 15000 }, async () => {
  const { port, cookie, token } = await login();
  const before = runsKept().length;
  const answer = await call(port, { method: "POST", path: "/run", cookie, body: `real=made-up&token=${token}`, headers: { origin: `http://${ADDRESS}:${port}`, "sec-fetch-site": "same-origin" } });
  assert.equal(answer.status, 403);
  assert.equal(runsKept().length, before);
  assert.equal(runsKept().some((name) => name.endsWith("_real.log")), false);
});

test("UI-D10: a command left running by a killed server blocks new runs (409) until its process group has ended", { timeout: 30000 }, async () => {
  // A process group standing for the orphaned command, and its marker where the server keeps it.
  const orphan = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { detached: true, stdio: "ignore" });
  children.push(orphan);
  mkdirSync(join(state, "nbs", "ui-runs"), { recursive: true });
  // As a killed server leaves it: this boot, its own process gone (pid 2 is a kernel thread: never a server), the
  // command's group leader recorded with its start time (field 22 of /proc/<pid>/stat).
  const bootId = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const stat = readFileSync(`/proc/${orphan.pid}/stat`, "utf8");
  const pgidStart = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  const marker = { bootId, holder: { pid: 2, start: "not-a-server" }, pgid: orphan.pid, pgidStart, label: "nbs stop sample", started: new Date().toISOString() };
  writeFileSync(join(state, "nbs", "ui-runs", "running.json"), JSON.stringify(marker));
  const { port, cookie, token } = await login();
  const post = () => call(port, { method: "POST", path: "/run", cookie, body: `action=start&target=sample&token=${token}`, headers: { origin: `http://${ADDRESS}:${port}`, "sec-fetch-site": "same-origin" } });
  const refused = await post();
  assert.equal(refused.status, 409);
  assert.match(refused.body, /nbs stop sample/);
  process.kill(-orphan.pid, "SIGKILL");
  await new Promise((resolve) => orphan.on("exit", resolve));
  const accepted = await post();
  assert.equal(accepted.status, 200);
  assert.equal(existsSync(join(state, "nbs", "ui-runs", "running.json")), false);
});

test("PRN-R9: prune's dry run from the page runs ops/prune.mjs, keeps its run file, and the home page then shows it as the last prune", { timeout: 120000 }, async () => {
  const { port, cookie, token } = await login();
  const page = await call(port, { method: "POST", path: "/run", cookie, body: `action=prune&token=${token}`, headers: { origin: `http://${ADDRESS}:${port}`, "sec-fetch-site": "same-origin" } });
  assert.equal(page.status, 200);
  assert.match(page.body, /prune --dry-run/);
  assert.match(page.body, /exit(ed with)? \d/);
  assert.ok(runsKept().some((name) => name.includes("_prune_dry-run")), runsKept().join(", "));
  // prune's own report, in the same state folder (PRN-R7), read back by the page (PRN-R9).
  assert.ok(existsSync(join(state, "nbs", "prune", "last.json")), page.body.slice(-2000));
  const after = await call(port, { cookie });
  assert.match(after.body, /<h2>Disks<\/h2>/);
  assert.match(after.body, /Last prune: [^<]*dry run/);
});
