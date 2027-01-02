// Integration test of the log of remote acts and its page (spec docs/specs/RMT-remote-interface.md, RMT-R8): the real
// server on a free port of its loopback address, a scratch state folder, and a stub in place of ops/nbs.mjs that prints
// the log as it finds it. Requests carry the headers Tailscale Serve adds: nothing here joins a tailnet.
// Prerequisite: node. Run: node --test ops/lib/ui-audit.integration.ts
import { test, before, after, beforeEach } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootId, startTimeOf } from "./proc.mjs";
import { makeCode } from "./ui-pairing-io.ts";
import { serveUi } from "./ui-server.mjs";

const ADDRESS = "127.8.7.38";
const NAME = "box.tail1234.ts.net";
const LOGIN = "me@example.com";
const SAME_ORIGIN = { origin: `https://${NAME}`, "sec-fetch-site": "same-origin" };
const UNKNOWN = "result unknown: the server stopped";
const scratch = mkdtempSync(join(tmpdir(), "nbs-ui-audit-"));
const runs = join(scratch, "runs");
const folder = join(scratch, "nbs", "ui");
const actsFile = join(folder, "audit.jsonl");
const refusalsFile = join(folder, "refusals.jsonl");
const marker = join(runs, "running.json");
/** While it exists, the stub's commands don't end. */
const hold = join(scratch, "hold");
const stub = join(scratch, "nbs-stub.mjs");
const stateBefore = process.env.XDG_STATE_HOME;
const config = { hostName: "box", root: join(scratch, "srv"), libvirtPool: "none", projects: [{ name: "shop", owner: "me", repo: "shop", vm: { memoryGiB: 1 } }], ui: { remote: { name: NAME, logins: [LOGIN] } } };
const servers: Server[] = [];

type Line = Record<string, unknown>;
const textOf = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");
const linesOf = (path: string): Line[] => textOf(path).split("\n").filter(Boolean).map((line) => JSON.parse(line));
const acts = () => linesOf(actsFile);
const refusals = () => linesOf(refusalsFile);
const runFiles = () => (existsSync(runs) ? readdirSync(runs).filter((name) => name.endsWith(".log")) : []);
const device = (name: string, rights: string) => {
  const now = new Date().toISOString();
  return { id: `id-${name}`, name, login: LOGIN, rights, secretHash: createHash("sha256").update(`${name}-secret`).digest("hex"), created: now, lastSeen: now };
};

type Running = { port: number; log: string[]; launchCookie: string };
const serve = async (given: object = config): Promise<Running> => {
  const port = await new Promise<number>((resolve) => {
    const probe = createServer().listen(0, ADDRESS, () => {
      const { port: found } = probe.address() as AddressInfo;
      probe.close(() => resolve(found));
    });
  });
  return new Promise((resolve, reject) => {
    const log: string[] = [];
    let key = "";
    const say = (line: string) => {
      key = line.match(/key=(\S+)/)?.[1] ?? key;
    };
    const onReady = (server: Server) => {
      servers.push(server);
      resolve({ port, log, launchCookie: `nbs_ui_${port}=${key}` });
    };
    serveUi(given, { port, say, complain: (line: string) => log.push(line), nbsScript: stub, runs, handleSignals: false, onReady }).then(reject, reject);
  });
};

before(() => {
  process.env.XDG_STATE_HOME = scratch;
  writeFileSync(stub, `import { existsSync, readFileSync } from "node:fs";
const log = ${JSON.stringify(actsFile)};
const read = () => {
  try {
    return readFileSync(log).toString("base64");
  } catch {
    return "";
  }
};
console.log("the log when the command starts: " + read() + ";");
const wait = () => existsSync(${JSON.stringify(hold)}) && setTimeout(wait, 20);
wait();
`);
});
after(() => {
  rmSync(hold, { force: true });
  for (const server of servers) server.close();
  if (stateBefore === undefined) delete process.env.XDG_STATE_HOME;
  else process.env.XDG_STATE_HOME = stateBefore;
  rmSync(scratch, { recursive: true, force: true });
});
beforeEach(() => {
  for (const path of [folder, runs, hold]) rmSync(path, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "devices.json"), JSON.stringify({ code: null, devices: [device("phone", "actions"), device("reader", "read")] }), { mode: 0o600 });
});

type Answer = { status: number; body: string };
type Sent = { method?: string; path?: string; headers?: Record<string, string>; body?: string; onFirst?: () => void };
const call = (port: number, { method = "GET", path = "/", headers = {}, body = "", onFirst = () => {} }: Sent): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const sent = request({ host: ADDRESS, port, method, path, agent: false, headers: { host: NAME, "tailscale-user-login": LOGIN, ...headers } }, (response) => {
      let text = "";
      response.once("data", onFirst);
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body: text }));
    });
    sent.on("error", reject);
    sent.end(body);
  });
type Fields = Record<string, string>;
const cookieOf = (name: string) => ({ cookie: `__Host-nbs-device=${name}-secret` });
const post = (port: number, name: string, fields: Fields, more: Sent = {}) =>
  call(port, { method: "POST", path: "/run", body: new URLSearchParams(fields).toString(), ...more, headers: { ...cookieOf(name), ...SAME_ORIGIN, ...more.headers } });
const pairWith = (port: number, code: string, headers: Record<string, string> = {}) => call(port, { method: "POST", path: "/pair", body: new URLSearchParams({ code }).toString(), headers: { ...SAME_ORIGIN, ...headers } });
const devicesPage = async (port: number, name = "reader") => {
  const page = await call(port, { path: "/devices", headers: cookieOf(name) });
  assert.equal(page.status, 200);
  return page.body;
};
/** The fields of a page's form: the one that holds all those wanted. */
const formIn = (page: string, wanted: Fields): Fields => {
  const forms = (page.match(/<form[\s\S]*?<\/form>/g) ?? []).map((form) => Object.fromEntries([...form.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value])));
  return forms.find((form) => Object.entries(wanted).every(([name, value]) => form[name] === value)) ?? assert.fail(`${JSON.stringify(wanted)} in ${page}`);
};
const formOf = async (port: number, wanted: Fields) => formIn((await call(port, { headers: cookieOf("phone") })).body, wanted);
const STOP_SHOP = { action: "stop", target: "shop" };
const loggedAtStart = (page: string): string => Buffer.from(page.match(/command starts: ([^;]*);/)?.[1] ?? "", "base64").toString();
const isNow = (time: unknown): boolean => Math.abs(Date.now() - Date.parse(String(time))) < 60_000;

test("RMT-R8: a remote run leaves a line before it starts and another with its result, the first left untouched", { timeout: 30000 }, async () => {
  const { port } = await serve();
  const dry = await post(port, "phone", await formOf(port, STOP_SHOP));
  assert.equal(dry.status, 200, dry.body);
  const [first, second, ...rest] = acts();
  assert.deepEqual(rest, []);
  assert.equal(loggedAtStart(dry.body), `${textOf(actsFile).split("\n")[0]}\n`, "the command finds its first line, whole, and nothing else");
  const { id, time, ...said } = first;
  assert.deepEqual(said, { device: "phone", login: LOGIN, what: "nbs stop shop --dry-run", project: "shop", result: null });
  assert.ok(id && isNow(time));
  const { time: ended, ...sameAct } = second;
  assert.deepEqual(sameAct, { id, ...said, result: "exited with 0" });
  assert.ok(Date.parse(String(ended)) >= Date.parse(String(time)));
  assert.equal(statSync(actsFile).mode & 0o777, 0o600);

  const before = textOf(actsFile);
  const real = dry.body.match(/name="real" value="([^"]+)"/)?.[1] ?? "";
  assert.equal((await post(port, "phone", formIn(dry.body, { real }))).status, 200);
  assert.ok(textOf(actsFile).startsWith(before), "only ever added to");
  assert.deepEqual(acts().slice(2).map(({ what, result }) => [what, result]), [["nbs stop shop", null], ["nbs stop shop", "exited with 0"]]);
  assert.equal(new Set(acts().map((line) => line.id)).size, 2);
  const page = await devicesPage(port);
  assert.ok(page.indexOf("nbs stop shop<") < page.indexOf("nbs stop shop --dry-run<") && page.includes("nbs stop shop<"), page);
  assert.deepEqual(refusals(), []);
});

test("RMT-R8: a form past its checks that starts nothing leaves one line with why", { timeout: 30000 }, async () => {
  const { port } = await serve();
  const init = await formOf(port, { action: "project-init" });
  assert.equal((await post(port, "phone", { ...init, target: "<not an address>" })).status, 400);
  const dry = await post(port, "phone", await formOf(port, STOP_SHOP));
  const offer = formIn(dry.body, { real: dry.body.match(/name="real" value="([^"]+)"/)?.[1] ?? "" });
  await post(port, "phone", offer);
  const before = acts().length;
  assert.equal((await post(port, "phone", offer)).status, 403);
  const [used, ...rest] = acts().slice(before);
  assert.deepEqual(rest, []);
  assert.equal(used.what, "a real run");
  assert.match(String(used.result), /^not started: .*already started/);
  const [wrong] = acts();
  assert.deepEqual([wrong.what, wrong.project], ["project-init", null]);
  assert.match(String(wrong.result), /^not started: not a GitHub address/);
  assert.ok(!textOf(actsFile).includes("<not an address>"), "what was typed is not kept");
  assert.deepEqual(refusals(), [], "past the checks, it is no refusal of the remote name");
});

test("RMT-R8: the act running is shown as such, and another one sent meanwhile as not started", { timeout: 30000 }, async () => {
  const { port } = await serve();
  const form = await formOf(port, STOP_SHOP);
  writeFileSync(hold, "");
  let ending: Promise<Answer> | undefined;
  try {
    await new Promise<void>((resolve) => {
      ending = post(port, "phone", form, { onFirst: resolve });
    });
    assert.match(await devicesPage(port), />running</);
    // As after a crash: a server that knows of the command from its marker alone.
    const other = await serve();
    assert.match(await devicesPage(other.port), />running</);
    assert.equal((await post(port, "phone", form)).status, 409);
    const [running, refused, ...rest] = acts();
    assert.deepEqual([running.result, rest], [null, []]);
    assert.match(String(refused.result), /^not started: .*nbs stop shop --dry-run/);
    assert.match(await devicesPage(port), />running</);
  } finally {
    rmSync(hold, { force: true });
    await ending;
  }
  const page = await devicesPage(port);
  assert.match(page, />exited with 0</);
  assert.doesNotMatch(page, />running</);
});

test("RMT-R8: an act without its second line is shown as unknown, unless its command, left by a server that stopped, still runs", async () => {
  const { port } = await serve();
  const act = { id: "left", time: "2027-01-02T10:00:00.000Z", device: "phone", login: LOGIN, what: "nbs stop shop", project: "shop", result: null };
  writeFileSync(actsFile, `${JSON.stringify(act)}\n`);
  assert.ok((await devicesPage(port)).includes(UNKNOWN));
  mkdirSync(runs, { recursive: true });
  const left = { bootId: bootId(), holder: { pid: process.pid, start: startTimeOf(process.pid) }, pgid: null, pgidStart: null, label: "nbs stop shop", started: "2027-01-02T10:00:00Z" };
  writeFileSync(marker, JSON.stringify({ ...left, act: "left" }));
  assert.match(await devicesPage(port), />running</);
  writeFileSync(marker, JSON.stringify(left));
  assert.ok((await devicesPage(port)).includes(UNKNOWN), "a command of the local page is not this act");
  assert.equal(acts().length, 1, "looking at the page writes nothing");
});

test("RMT-R8: no act and no pairing without its line: with a log that can't be written, nothing starts", { timeout: 30000 }, async () => {
  const { port, log } = await serve();
  const form = await formOf(port, STOP_SHOP);
  const made = await makeCode(folder, { name: "new", rights: "read" }, () => new Date());
  assert.ok(made.ok);
  mkdirSync(actsFile);
  const answer = await post(port, "phone", form);
  assert.equal(answer.status, 500);
  assert.match(answer.body, /nothing was started/);
  assert.deepEqual([runFiles(), existsSync(marker)], [[], false]);
  const paired = await pairWith(port, made.code);
  assert.deepEqual([paired.status, paired.body], [403, ""]);
  assert.deepEqual(JSON.parse(textOf(join(folder, "devices.json"))).devices.map((each: { name: string }) => each.name), ["phone", "reader"], "no device was made");
  assert.ok(log.some((line) => line.includes(actsFile)), log.join("\n"));
  assert.ok((await devicesPage(port)).includes(actsFile), "the page says that it can't be read");
  rmSync(actsFile, { recursive: true });
  assert.equal((await pairWith(port, made.code)).status, 303, "the code still works");
  assert.equal((await post(port, "phone", form)).status, 200, "and nothing is left running");
});

test("RMT-R8: a real run whose line can't be written doesn't start, and its offer is used up", { timeout: 30000 }, async () => {
  const { port } = await serve();
  const dry = await post(port, "phone", await formOf(port, STOP_SHOP));
  const offer = formIn(dry.body, { real: dry.body.match(/name="real" value="([^"]+)"/)?.[1] ?? "" });
  rmSync(actsFile);
  mkdirSync(actsFile);
  assert.equal((await post(port, "phone", offer)).status, 500);
  assert.ok(!runFiles().some((name) => name.endsWith("_real.log")));
  rmSync(actsFile, { recursive: true });
  const again = await post(port, "phone", offer);
  assert.equal(again.status, 403);
  assert.match(again.body, /already started/);
});

test("RMT-R8, UI-R7: a real run whose line can't be written ends no other offer", { timeout: 30000 }, async () => {
  const { port } = await serve();
  const offerOf = async () => {
    const dry = await post(port, "phone", await formOf(port, STOP_SHOP));
    return formIn(dry.body, { real: dry.body.match(/name="real" value="([^"]+)"/)?.[1] ?? "" });
  };
  const offer = await offerOf();
  const other = await offerOf();
  rmSync(actsFile);
  mkdirSync(actsFile);
  assert.equal((await post(port, "phone", offer)).status, 500);
  rmSync(actsFile, { recursive: true });
  assert.equal((await post(port, "phone", offer)).status, 403, "its own offer is used up");
  assert.equal((await post(port, "phone", other)).status, 200);
});

test("RMT-R8: an act that can't start for want of the runs' folder leaves its line too", async () => {
  const { port, log } = await serve();
  const form = await formOf(port, STOP_SHOP);
  writeFileSync(runs, "");
  const answer = await post(port, "phone", form);
  assert.equal(answer.status, 500);
  const [line, ...rest] = acts();
  assert.deepEqual([line.what, rest], ["nbs stop shop --dry-run", []]);
  assert.match(String(line.result), /^not started: .*folder/);
  assert.ok(log.some((each) => each.includes(runs)), log.join("\n"));
});

test("RMT-R8: looking at /devices removes no marker", async () => {
  const { port } = await serve();
  mkdirSync(runs, { recursive: true });
  const stale = JSON.stringify({ bootId: "another boot", holder: { pid: process.pid, start: "1" }, pgid: null, pgidStart: null, label: "nbs stop shop", started: "2027-01-02T10:00:00Z" });
  writeFileSync(marker, stale);
  await devicesPage(port);
  assert.equal(textOf(marker), stale);
});

/** A server of its own process, stopped by SIGTERM as the service is. */
const serveApart = async (t: TestContext): Promise<{ port: number; stop: () => void; ended: Promise<number | null> }> => {
  const script = join(scratch, "serve.mjs");
  writeFileSync(script, `import { createServer } from "node:http";
import { serveUi } from ${JSON.stringify(new URL("./ui-server.mjs", import.meta.url).href)};
const probe = createServer().listen(0, "${ADDRESS}", () => {
  const { port } = probe.address();
  const onReady = () => console.log("ready " + port);
  probe.close(() => serveUi(${JSON.stringify(config)}, { port, say: () => {}, complain: console.error, nbsScript: ${JSON.stringify(stub)}, runs: ${JSON.stringify(runs)}, onReady }));
});
`);
  const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  const ended = new Promise<number | null>((resolve) => child.on("close", resolve));
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout.on("data", (chunk) => resolve(Number(String(chunk).match(/ready (\d+)/)?.[1])));
    ended.then(() => reject(new Error("the server ended before it was ready")));
  });
  return { port, stop: () => child.kill("SIGTERM"), ended };
};
const strangerPost = (port: number) => call(port, { method: "POST", path: "/run", headers: { "tailscale-user-login": "stranger@example.com" } });

test("RMT-R8: a server that stops writes the count of refusals still waiting", { timeout: 30000 }, async (t) => {
  const { port, stop, ended } = await serveApart(t);
  await strangerPost(port);
  assert.deepEqual(refusals(), []);
  stop();
  assert.equal(await ended, 0);
  assert.deepEqual(refusals().map(({ count }) => count), [1]);
});

test("RMT-R8: a server that stops once its command has ended writes the act's result and the count", { timeout: 30000 }, async (t) => {
  const { port, stop, ended } = await serveApart(t);
  const form = await formOf(port, STOP_SHOP);
  writeFileSync(hold, "");
  await new Promise<void>((resolve) => {
    // Its page is not waited for: the server may end before the last of it is out.
    post(port, "phone", form, { onFirst: resolve }).catch(() => {});
  });
  await strangerPost(port);
  stop();
  rmSync(hold);
  assert.equal(await ended, 0);
  assert.equal(acts().at(-1)?.result, "exited with 0");
  assert.deepEqual(refusals().map(({ count }) => count), [1]);
});

test("RMT-R8: a browser that leaves doesn't keep its act from its result", { timeout: 30000 }, async () => {
  const { port } = await serve();
  const body = new URLSearchParams(await formOf(port, STOP_SHOP)).toString();
  writeFileSync(hold, "");
  await new Promise<void>((resolve, reject) => {
    const sent = request({ host: ADDRESS, port, method: "POST", path: "/run", agent: false, headers: { host: NAME, "tailscale-user-login": LOGIN, ...cookieOf("phone"), ...SAME_ORIGIN } }, (response) => {
      response.once("data", () => {
        response.destroy();
        resolve();
      });
    });
    sent.on("error", reject);
    sent.end(body);
  });
  assert.equal(acts().length, 1);
  rmSync(hold);
  while (acts().length < 2) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(acts()[1].result, "exited with 0");
});

test("RMT-R8: a result that can't be written is said in the server's log, and the run ends as usual", { timeout: 30000 }, async () => {
  const { port, log } = await serve();
  const form = await formOf(port, STOP_SHOP);
  writeFileSync(hold, "");
  const ending = new Promise<Answer>((resolve, reject) => {
    const onFirst = () => {
      rmSync(actsFile);
      mkdirSync(actsFile);
      rmSync(hold);
    };
    post(port, "phone", form, { onFirst }).then(resolve, reject);
  });
  assert.match((await ending).body, /nbs exited with 0/);
  assert.ok(log.some((line) => line.includes(actsFile)), log.join("\n"));
  rmSync(actsFile, { recursive: true });
  assert.equal((await post(port, "phone", form)).status, 200, "nothing is left running");
});

test("RMT-R8, RMT-D12: refusals that can't be written change no answer, stop nothing, and are said in the server's log", async (t) => {
  const { port, log } = await serve();
  mkdirSync(refusalsFile);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const login of [LOGIN, "stranger@example.com"]) {
    const answer = await post(port, "reader", {}, { headers: { "tailscale-user-login": login } });
    assert.deepEqual([answer.status, answer.body], [403, ""], login);
  }
  t.mock.timers.tick(60_000);
  assert.ok((await devicesPage(port)).includes(refusalsFile), "the page says that it can't be read");
  assert.ok(log.some((line) => line.includes(refusalsFile)), log.join("\n"));
});

test("RMT-R8: a line cut short by a crash stays alone: the next one starts a line of its own", { timeout: 30000 }, async () => {
  const { port } = await serve();
  writeFileSync(actsFile, '{"id":"torn');
  await post(port, "phone", await formOf(port, STOP_SHOP));
  const [torn, ...rest] = textOf(actsFile).split("\n").filter(Boolean);
  assert.equal(torn, '{"id":"torn');
  assert.deepEqual(rest.map((line) => JSON.parse(line).result), [null, "exited with 0"]);
});

test("RMT-R8: a pairing leaves one line; a wrong code is a refusal, and no code is in any file", async () => {
  const { port } = await serve();
  const made = await makeCode(folder, { name: "tablet", rights: "actions" }, () => new Date());
  assert.ok(made.ok);
  assert.equal((await pairWith(port, "CCCCC-DDDDD", cookieOf("reader"))).status, 403);
  assert.deepEqual(acts(), []);
  assert.equal((await pairWith(port, made.code)).status, 303);
  const [{ id, time, ...paired }, ...rest] = acts();
  assert.deepEqual([paired, rest], [{ device: "tablet", login: LOGIN, what: "pair", project: null, result: "paired, to read and act" }, []]);
  assert.ok(id && isNow(time));
  assert.equal((await pairWith(port, made.code)).status, 403);
  const [wrong, used, ...others] = refusals();
  const { time: refusedAt, ...refused } = wrong;
  assert.ok(isNow(refusedAt));
  assert.deepEqual(refused, { login: LOGIN, device: "reader", route: "/pair" });
  assert.deepEqual([used.device, others], [null, []]);
  const written = `${textOf(actsFile)}${textOf(refusalsFile)}`.toUpperCase();
  for (const code of [made.code, "CCCCC", "DDDDD"]) assert.ok(!written.includes(code) && !written.includes(code.replace("-", "")), code);
  assert.match(await devicesPage(port), /paired, to read and act/);
});

test("RMT-R8: each refused POST leaves its line, with the device when it is known and never what was sent", async () => {
  const { port } = await serve();
  const form = await formOf(port, STOP_SHOP);
  const secret = { "x-secret": "typed-secret", cookie: "__Host-nbs-device=guessed-secret" };
  await post(port, "reader", form);
  await post(port, "phone", { ...form, target: "typed-secret" });
  await post(port, "phone", form, { headers: { origin: "https://other.tail1234.ts.net" } });
  await post(port, "phone", form, { path: "/devices/typed-secret?key=typed-secret" });
  await post(port, "phone", form, { headers: secret });
  await call(port, { path: "/nowhere", headers: cookieOf("phone") });
  await call(port, { method: "PUT", path: "/run", headers: cookieOf("phone") });
  assert.deepEqual(refusals().map(({ login, device: name, route }) => [login, name, route]), [[LOGIN, "reader", "/run"], [LOGIN, "phone", "/run"], [LOGIN, "phone", "/run"], [LOGIN, "phone", "other"], [LOGIN, null, "/run"]], "only a POST is logged");
  assert.ok(refusals().every((line) => Object.keys(line).sort().join() === "device,login,route,time"));
  assert.doesNotMatch(textOf(refusalsFile), /secret|token/);
  assert.equal(statSync(refusalsFile).mode & 0o777, 0o600);
  assert.equal(existsSync(actsFile), false, "the acts' file holds none");
  assert.match(await devicesPage(port), /reader/);
});

test("RMT-R8: past ten a minute, and without an allowed login, refusals are one line a minute with their count", async (t) => {
  const { port } = await serve();
  const refuse = (headers: Record<string, string> = {}) => call(port, { method: "POST", path: "/run", headers: { ...SAME_ORIGIN, ...headers } });
  // The minute is the server's own setTimeout, and its line is written at once when it ends.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await refuse({ "tailscale-user-login": "stranger@example.com" });
  for (let index = 0; index < 13; index += 1) await refuse();
  assert.deepEqual(refusals().map(({ login }) => login), Array(10).fill(LOGIN));
  t.mock.timers.tick(59_999);
  assert.equal(refusals().length, 10);
  t.mock.timers.tick(1);
  const { time, ...counted } = refusals()[10];
  assert.deepEqual(counted, { count: 4 });
  assert.ok(isNow(time));
  t.mock.timers.tick(10 * 60_000);
  assert.equal(refusals().length, 11, "no line for none");
  await refuse({ "tailscale-user-login": "stranger@example.com" });
  t.mock.timers.tick(60_000);
  assert.deepEqual(refusals().slice(11).map(({ count }) => count), [1], "the count starts again");
  assert.doesNotMatch(textOf(refusalsFile), /stranger/);
});

test("RMT-R8: the refusals' file starts again at 1 MiB, the one before is kept and older ones go; the acts' file never does", { timeout: 30000 }, async () => {
  const { port } = await serve();
  const full = (login: string) => `${JSON.stringify({ time: "2027-01-02T10:00:00.000Z", login, device: null, route: "other" })}\n`.repeat(14_000);
  const act = (index: number) => [null, "exited with 0"].map((result) => `${JSON.stringify({ id: `old-${index}`, time: "2026-12-30T10:00:00.000Z", device: "phone", login: LOGIN, what: `nbs start p${index}`, project: `p${index}`, result })}\n`).join("");
  const manyActs = Array.from({ length: 4_000 }, (_, index) => act(index)).join("");
  assert.ok(manyActs.length > 1024 * 1024);
  writeFileSync(actsFile, manyActs);
  for (const login of ["first@x", "second@x"]) {
    writeFileSync(refusalsFile, full(login));
    assert.ok(statSync(refusalsFile).size >= 1024 * 1024);
    await post(port, "reader", {});
    assert.equal(refusals().length, 1);
    assert.match(await devicesPage(port), new RegExp(login), "the one before is still shown");
  }
  assert.deepEqual(readdirSync(folder).sort(), ["audit.jsonl", "devices.json", "refusals.1.jsonl", "refusals.jsonl"]);
  assert.equal(textOf(join(folder, "refusals.1.jsonl")), full("second@x"));
  await post(port, "phone", await formOf(port, STOP_SHOP));
  assert.ok(textOf(actsFile).startsWith(manyActs));
  const page = await devicesPage(port);
  for (const shown of ["nbs stop shop --dry-run<", "nbs start p3999<", "nbs start p3801<"]) assert.ok(page.includes(shown), shown);
  assert.ok(!page.includes("nbs start p3800<"), "the last 200 only");
  assert.doesNotMatch(page, /class="problem"/, "a line cut by where the reading starts is no broken line");
});

test("RMT-R8: the page is on the local address too, its own acts are not logged, and without ui.remote it doesn't exist", { timeout: 30000 }, async () => {
  const { port, launchCookie } = await serve();
  const local = { host: `${ADDRESS}:${port}`, cookie: launchCookie, origin: `http://${ADDRESS}:${port}` };
  const home = await call(port, { headers: local });
  assert.match(home.body, /href="\/devices"/);
  assert.equal((await post(port, "phone", formIn(home.body, STOP_SHOP), { headers: local })).status, 200);
  assert.equal((await post(port, "phone", {}, { headers: local })).status, 403);
  assert.deepEqual([existsSync(actsFile), existsSync(refusalsFile)], [false, false]);
  const page = await call(port, { path: "/devices", headers: local });
  assert.equal(page.status, 200);
  for (const said of [/phone/, /reader/, /No act yet/, /No refusal/]) assert.match(page.body, said);
  assert.doesNotMatch(page.body, /-secret|secretHash/);
  assert.equal((await call(port, { path: "/devices" })).status, 403, "no device, no page");

  const off = await serve({ ...config, ui: undefined });
  const offLocal = { host: `${ADDRESS}:${off.port}`, cookie: off.launchCookie };
  assert.equal((await call(off.port, { path: "/devices", headers: offLocal })).status, 404);
  assert.doesNotMatch((await call(off.port, { headers: offLocal })).body, /\/devices/);
});
