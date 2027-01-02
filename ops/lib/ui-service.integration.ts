// Integration test of the interface's service (spec docs/specs/RMT-remote-interface.md, RMT-R1): the program its unit
// starts, given its socket as systemd gives it (systemd-socket-activate, of the systemd package), with a scratch
// checkout and a scratch state folder; and nbs ui, with a stub of systemctl. No unit is installed.
// Prerequisites: node, git and systemd-socket-activate. Reads config/hosts/nbs-nobody-and-sons.json (read only).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startTimeOf, bootId } from "./proc.mjs";
import { formatServiceRecord, parseServiceRecord } from "./ui-service-plan.ts";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const HOST = "nbs-nobody-and-sons";
const ADDRESS = "127.8.7.38";
const scratch = mkdtempSync(join(tmpdir(), "nbs-ui-service-"));
const checkout = join(scratch, "checkout");
const children: ChildProcess[] = [];

const git = (...args: string[]) => {
  const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd: checkout, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
};
const merged = () => git("update-ref", "refs/remotes/origin/main", "HEAD");

before(() => {
  mkdirSync(checkout);
  for (const part of ["ops", "config", "package.json"]) cpSync(join(REPO, part), join(checkout, part), { recursive: true });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  merged();
});
after(() => {
  for (const child of children) child.kill("SIGKILL");
  rmSync(scratch, { recursive: true, force: true });
});

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, ADDRESS, () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async <T>(read: () => Promise<T | null> | T | null, what: () => string, seconds = 10): Promise<T> => {
  for (let index = 0; index < seconds * 10; index += 1) {
    const value = await read();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`timed out: ${what()}`);
};

type Answer = { status: number; body: string; cookie: string };
const call = (port: number, { method = "GET", path = "/", cookie = "", body = "" } = {}): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const headers = { host: `${ADDRESS}:${port}`, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}) };
    const sent = request({ host: ADDRESS, port, method, path, headers }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body: text, cookie: response.headers["set-cookie"]?.[0].split(";")[0] ?? "" }));
    });
    sent.on("error", reject);
    sent.end(body);
  });

/** Starts the program with its socket; the first request starts it, as with systemd-socket-activate. */
const startService = async (state: string) => {
  const port = await freePort();
  const passed = [`PATH=${process.env.PATH}`, `HOME=${scratch}`, `XDG_STATE_HOME=${state}`].flatMap((variable) => ["-E", variable]);
  const program = [process.execPath, join(REPO, "ops/ui-service-start.mjs"), "--checkout", checkout, "--host", HOST];
  const child = spawn("systemd-socket-activate", ["-l", `${ADDRESS}:${port}`, ...passed, ...program], { stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  const service = { child, port, output: "", record: () => parseServiceRecord(existsSync(file) ? readFileSync(file, "utf8") : null) };
  const file = join(state, "nbs", "ui", "service.json");
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (service.output += chunk));
  await until(() => /Listening on/.test(service.output), () => service.output);
  return service;
};

const open = async (service: Awaited<ReturnType<typeof startService>>) => {
  const secret = service.record()?.secret;
  assert.ok(secret);
  const { status, cookie } = await call(service.port, { path: `/?key=${secret}` });
  assert.equal(status, 303);
  const page = await call(service.port, { cookie });
  assert.equal(page.status, 200);
  return { secret, cookie, token: page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? "" };
};

test("RMT-R1: the service serves on the socket it is given; its secret is in a file only the user reads, never in its log", { timeout: 30000 }, async () => {
  const state = join(scratch, "served");
  const service = await startService(state);
  assert.equal((await call(service.port)).status, 401);
  const { secret } = await open(service);
  assert.equal(statSync(join(state, "nbs/ui/service.json")).mode & 0o777, 0o600);
  assert.equal(statSync(join(state, "nbs/ui")).mode & 0o777, 0o700);
  assert.equal(service.record()?.pid, service.child.pid);
  assert.ok(service.output.includes(`http://${ADDRESS}:${service.port}/`), service.output);
  assert.ok(!service.output.includes(secret) && !service.output.includes("key="), service.output);
  service.child.kill("SIGTERM");
  await until(() => service.child.exitCode !== null, () => "the service to stop");
  assert.equal(service.child.exitCode, 0);
  const next = await startService(state);
  await call(next.port);
  assert.notEqual((await open(next)).secret, secret, "a new secret at each start");
});

test("RMT-Q8: a command isn't started once the checkout holds changed code", { timeout: 30000 }, async () => {
  const state = join(scratch, "guarded");
  const service = await startService(state);
  await call(service.port);
  const { cookie, token } = await open(service);
  const file = join(checkout, "ops/prune.mjs");
  const original = readFileSync(file, "utf8");
  writeFileSync(file, `${original}// changed\n`);
  try {
    const refused = await call(service.port, { method: "POST", path: "/run", cookie, body: `action=start&target=sample&token=${token}` });
    assert.equal(refused.status, 409);
    assert.match(refused.body, /ops\/prune\.mjs/);
    assert.ok(!existsSync(join(state, "nbs/ui-runs")) || !readdirSync(join(state, "nbs/ui-runs")).length, "nothing ran");
  } finally {
    writeFileSync(file, original);
  }
});

test("RMT-R1, RMT-Q8: nbs ui --foreground starts a command from a checkout with changed code: only the service has the guard", { timeout: 30000 }, async () => {
  const file = join(checkout, "ops/prune.mjs");
  const original = readFileSync(file, "utf8");
  writeFileSync(file, `${original}// changed\n`);
  try {
    const port = await freePort();
    const child = spawn(process.execPath, [join(checkout, "ops/nbs.mjs"), "ui", "--foreground", "--port", String(port), "--host", HOST], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, XDG_STATE_HOME: join(scratch, "foreground") } });
    children.push(child);
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
    const secret = await until(() => output.match(/\?key=(\S+)/)?.[1] ?? null, () => output);
    const { cookie } = await call(port, { path: `/?key=${secret}` });
    const token = (await call(port, { cookie })).body.match(/name="token" value="([^"]+)"/)?.[1];
    const started = await call(port, { method: "POST", path: "/run", cookie, body: `action=start&target=sample&token=${token}` });
    assert.equal(started.status, 200, started.body);
    assert.match(started.body, /nbs start sample --dry-run/);
  } finally {
    writeFileSync(file, original);
  }
});

test("RMT-Q8: an edited host file and an untracked file don't stop the service", { timeout: 30000 }, async () => {
  const file = join(checkout, "config/hosts", `${HOST}.json`);
  const original = readFileSync(file, "utf8");
  const untracked = join(checkout, "notes.txt");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(original), vm: { memoryGiB: 3 } }));
  writeFileSync(untracked, "mine\n");
  try {
    const service = await startService(join(scratch, "edited"));
    assert.equal((await call(service.port)).status, 401);
    await open(service);
  } finally {
    writeFileSync(file, original);
    rmSync(untracked);
  }
});

/** The answer to a POST that announces a body and never sends it. */
const statusWithoutBody = (port: number): Promise<string> =>
  new Promise((resolve, reject) => {
    const socket = connect({ host: ADDRESS, port }, () => socket.write(`POST /run HTTP/1.1\r\nHost: ${ADDRESS}:${port}\r\nContent-Length: 100000\r\n\r\n`));
    socket.once("data", (chunk) => {
      resolve(String(chunk).split("\r\n")[0]);
      socket.destroy();
    });
    socket.on("error", reject);
  });

test("RMT-R1, RMT-Q8: on a checkout that isn't merged, no file of it is loaded and every request gets 503, whatever it holds", { timeout: 30000 }, async () => {
  const loaded = join(scratch, "loaded");
  for (const name of readdirSync(join(checkout, "ops"), { recursive: true, encoding: "utf8" })) {
    if (/\.(mjs|ts)$/.test(name)) appendFileSync(join(checkout, "ops", name), `\nprocess.getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(loaded)}, import.meta.url);\n`);
  }
  git("commit", "-qam", "a branch");
  try {
    const state = join(scratch, "refused");
    const service = await startService(state);
    for (const asked of [{}, { path: "/?key=x" }, { method: "POST", path: "/run", body: "action=start" }]) assert.equal((await call(service.port, asked)).status, 503);
    assert.match(await statusWithoutBody(service.port), / 503 /);
    assert.equal(existsSync(loaded), false);
    assert.match(service.record()?.refusal ?? "", /origin\/main/);
    assert.equal(service.record()?.secret, null);
    assert.match(service.output, /origin\/main/);
  } finally {
    git("reset", "-q", "--hard", "HEAD~1");
  }
});

// UI-D10: a command a killed server left behind, started so many minutes ago; nobody asks for an action.
const leftBehind = (state: string, minutes = 120) => {
  const orphan = spawn(process.execPath, ["-e", "setTimeout(() => {}, 180000)"], { detached: true, stdio: "ignore" });
  children.push(orphan);
  const pgid = orphan.pid as number;
  mkdirSync(join(state, "nbs/ui-runs"), { recursive: true });
  const marker = { bootId: bootId(), holder: { pid: 2, start: "gone" }, pgid, pgidStart: startTimeOf(pgid), label: "nbs stop sample", started: new Date(Date.now() - minutes * 60000).toISOString() };
  writeFileSync(join(state, "nbs/ui-runs/running.json"), JSON.stringify(marker));
  return orphan;
};

test("RMT-R1, UI-D10: at its start the service stops a command left behind past its limit, even while it refuses the checkout", { timeout: 40000 }, async () => {
  for (const [name, dirty] of [["swept", false], ["swept-refusing", true]] as const) {
    const state = join(scratch, name);
    const orphan = leftBehind(state);
    if (dirty) writeFileSync(join(checkout, "package.json"), "{}\n");
    try {
      const service = await startService(state);
      assert.equal((await call(service.port)).status, dirty ? 503 : 401);
      await until(() => orphan.signalCode, () => `the command left behind to be stopped (${service.output})`);
    } finally {
      git("checkout", "-q", "--", "package.json");
    }
  }
});

test("RMT-R1, UI-D10: a command that passes its limit later is stopped too, within a minute, with no request", { timeout: 150000 }, async () => {
  const orphans: ChildProcess[] = [];
  try {
    for (const [name, expected] of [["later", 401], ["later-refusing", 503]] as const) {
      const state = join(scratch, name);
      orphans.push(leftBehind(state, 59.75));
      if (expected === 503) writeFileSync(join(checkout, "package.json"), "{}\n");
      assert.equal((await call((await startService(state)).port)).status, expected);
    }
    assert.deepEqual(orphans.map((orphan) => orphan.signalCode), [null, null], "not yet past the limit");
    await until(() => orphans.every((orphan) => orphan.signalCode), () => "both commands to be stopped", 90);
  } finally {
    git("checkout", "-q", "--", "package.json");
  }
});

test("RMT-R1, RMT-Q9: nbs ui prints the running service's link and exits; without one, it says why and exits 1", { timeout: 30000 }, () => {
  const state = join(scratch, "link");
  const bin = join(scratch, "bin");
  mkdirSync(bin);
  mkdirSync(join(state, "nbs/ui"), { recursive: true });
  const show = (active: string) => ["nbs-ui.socket", "nbs-ui.service"].map((id) => `Id=${id}\nMainPID=42\nLoadState=loaded\nActiveState=${active}\nSubState=x\nUnitFileState=enabled\nNeedDaemonReload=no\n`).join("\n");
  const nbsUi = (active: string) => {
    writeFileSync(join(bin, "systemctl"), `#!/bin/sh\ncat <<'END'\n${show(active)}END\n`);
    chmodSync(join(bin, "systemctl"), 0o755);
    return spawnSync(process.execPath, [join(REPO, "ops/nbs.mjs"), "ui", "--host", HOST], { encoding: "utf8", timeout: 20000, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, XDG_STATE_HOME: state } });
  };
  writeFileSync(join(state, "nbs/ui/service.json"), formatServiceRecord({ pid: 42, secret: "s3cret", refusal: null, code: "c", config: "d" }));
  const linked = nbsUi("active");
  assert.equal(linked.status, 0, linked.stderr);
  assert.match(linked.stdout, /http:\/\/127\.8\.7\.38:8738\/\?key=s3cret\n/);
  const stopped = nbsUi("inactive");
  assert.equal(stopped.status, 1);
  assert.equal(stopped.stdout, "");
  assert.match(stopped.stderr, /stopped/);
});
