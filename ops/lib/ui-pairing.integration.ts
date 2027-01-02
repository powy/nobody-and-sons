// Integration test of pairing and of what a paired device reads (spec docs/specs/RMT-remote-interface.md, RMT-R4,
// RMT-R5, RMT-R6, RMT-R11, RMT-R12): the command's run and the real server on a free port of its loopback address, with
// a scratch state folder, and processes that try a code at the same time. Requests carry the headers Tailscale Serve
// adds: nothing here joins a tailnet.
// Prerequisite: node. Run: node --test ops/lib/ui-pairing.integration.ts
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, scryptSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./commands/ui.ts";
import { releaseLock, takeLock } from "./pool-lock.mjs";
import { makeCode, pairDevice, recordSeen } from "./ui-pairing-io.ts";
import { normalizeCode } from "./ui-pairing.ts";
import { serveUi } from "./ui-server.mjs";
import { stylesheetAddress } from "./ui-static.ts";

const ADDRESS = "127.8.7.38";
const NAME = "box.tail1234.ts.net";
const LOGIN = "me@example.com";
const remote = { name: NAME, logins: ["first@example.com", LOGIN] };
const config = { hostName: "secret-host", projects: [], ui: { remote } };
const scratch = mkdtempSync(join(tmpdir(), "nbs-ui-pairing-"));
const stateBefore = process.env.XDG_STATE_HOME;
const servers: Server[] = [];
const folder = join(scratch, "nbs", "ui");
const storeFile = join(folder, "devices.json");
const lockFile = `${storeFile}.lock`;
const clock = () => new Date();

before(() => {
  process.env.XDG_STATE_HOME = scratch;
});
after(() => {
  for (const server of servers) server.close();
  if (stateBefore === undefined) delete process.env.XDG_STATE_HOME;
  else process.env.XDG_STATE_HOME = stateBefore;
  rmSync(scratch, { recursive: true, force: true });
});
const startAgain = () => rmSync(folder, { recursive: true, force: true });
const store = () => JSON.parse(readFileSync(storeFile, "utf8"));

const nbsUi = async (fields: { action: string; [field: string]: unknown }, given: object = config) => {
  const out: string[] = [];
  const errors: string[] = [];
  const status = await run({ config: given as typeof config, commandLine: { command: "ui", ...fields }, say: (line) => out.push(line), complain: (line) => errors.push(line), hostName: "secret-host", dryRun: false });
  return { status, text: out.join("\n"), errors: errors.join("\n") };
};
const pair = async (fields: object = {}, given: object = config) => {
  const ran = await nbsUi({ action: "pair", actions: false, deviceName: null, ...fields }, given);
  return { ...ran, code: ran.text.match(/\b[A-Z0-9]{5}-[A-Z0-9]{5}\b/)?.[0] ?? "" };
};
const list = (given: object = config) => nbsUi({ action: "devices" }, given);
const unpair = (target: string, given: object = config) => nbsUi({ action: "unpair", target }, given);

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, ADDRESS, () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

type Answer = { status: number; body: string; headers: IncomingHttpHeaders };
const serve = async (given: object = config, folders: { runs?: string; reports?: string } = {}): Promise<{ port: number; secret: string; log: string[] }> => {
  const port = await freePort();
  return new Promise((resolve, reject) => {
    const log: string[] = [];
    let secret = "";
    const say = (line: string) => {
      secret = line.match(/key=(\S+)/)?.[1] ?? secret;
    };
    const onReady = (server: Server) => {
      servers.push(server);
      resolve({ port, secret, log });
    };
    serveUi(given, { port, say, complain: (line: string) => log.push(line), handleSignals: false, onReady, ...folders }).then(reject, reject);
  });
};
const call = (port: number, { method = "GET", path = "/pair", body = "", headers = {} }: { method?: string; path?: string; body?: string; headers?: Record<string, string> } = {}): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const all = { host: NAME, "tailscale-user-login": LOGIN, ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...headers };
    const sent = request({ host: ADDRESS, port, method, path, headers: all, agent: false }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body: text, headers: response.headers }));
    });
    sent.on("error", reject);
    sent.end(body);
  });
const SAME_ORIGIN = { origin: `https://${NAME}`, "sec-fetch-site": "same-origin" };
const post = (port: number, code: string, headers: Record<string, string> = {}) => call(port, { method: "POST", body: new URLSearchParams({ code }).toString(), headers: { ...SAME_ORIGIN, ...headers } });
/** All an answer says, but for the time it was given. */
const said = ({ status, body, headers: { date: _date, ...headers } }: Answer) => ({ status, body, headers });
const assertBareRefusal = (answer: Answer, what: string) => {
  assert.equal(answer.status, 403, what);
  assert.equal(answer.body, "", what);
  assert.equal(answer.headers["set-cookie"], undefined, what);
  assert.match(String(answer.headers["content-security-policy"]), /default-src 'none'/, what);
};

test("RMT-R5: nbs ui pair prints a code and the address to open; the store is the user's alone and never holds the code", async () => {
  startAgain();
  const { status, text, errors, code } = await pair({ deviceName: "phone" });
  assert.equal(status, 0, errors);
  assert.ok(code, text);
  assert.ok(text.includes(`https://${NAME}/pair`), text);
  assert.match(text, /phone/);
  assert.match(text, /read/);
  const first = store().code;
  assert.deepEqual([first.name, first.rights], ["phone", "read"]);
  assert.equal(statSync(storeFile).mode & 0o777, 0o600);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  const written = readFileSync(storeFile, "utf8");
  for (const shape of [code, code.replace("-", ""), code.toLowerCase()]) assert.ok(!written.includes(shape));
  for (const digest of ["sha256", "sha512"]) assert.ok(!written.includes(createHash(digest).update(code.replace("-", "")).digest("hex")), "no fast hash of a short code");
  // RMT-D7: a 40-bit code needs a slow hash and its own salt.
  assert.ok(Buffer.from(first.salt, "hex").length >= 16);
  assert.equal(first.hash, scryptSync(normalizeCode(code), Buffer.from(first.salt, "hex"), 32).toString("hex"));
  assert.deepEqual(readdirSync(folder), ["devices.json"], "no lock or temporary file is left");
  const other = await pair({ actions: true });
  assert.notEqual(other.code, code);
  assert.deepEqual([store().code.name, store().code.rights, store().code.tries], ["device-1", "actions", 0]);
  assert.notEqual(store().code.salt, first.salt);
  assert.match(other.text, /act/);
});

test("RMT-R5: without ui.remote nbs ui pair is refused and writes nothing, and the pair page doesn't exist", async () => {
  startAgain();
  const local = { hostName: "secret-host", projects: [] };
  const refused = await pair({}, local);
  assert.equal(refused.status, 1);
  assert.equal(refused.text, "");
  assert.match(refused.errors, /ui\.remote/);
  assert.equal(existsSync(folder), false);
  const { port } = await serve(local);
  for (const answer of [await call(port), await post(port, "AAAAA-AAAAA")]) assert.equal(answer.status, 421);
});

test("RMT-R5: the right code gives the device its cookie, once, and only hashes are kept", async () => {
  startAgain();
  const { port, log } = await serve();
  const { code } = await pair({ actions: true, deviceName: "phone" });
  const form = await call(port);
  assert.equal(form.status, 200);
  assert.match(String(form.headers["content-type"]), /text\/html/);
  assert.equal(form.headers["cache-control"], "no-store");
  assert.ok(!form.body.includes("secret-host"));
  const style = await call(port, { path: form.body.match(/<link rel="stylesheet" href="([^"]+)">/)?.[1] });
  assert.equal(style.status, 200);
  assert.match(String(style.headers["content-type"]), /text\/css/);

  const paired = await post(port, ` ${code.toLowerCase()} `);
  assert.equal(paired.status, 303, log.join("\n"));
  assert.equal(paired.headers.location, "/");
  const [cookie, ...attributes] = (paired.headers["set-cookie"]?.[0] ?? "").split("; ");
  const secret = cookie.match(/^__Host-nbs-device=([A-Za-z0-9_-]+)$/)?.[1] ?? "";
  assert.equal(Buffer.from(secret, "base64url").length, 32);
  assert.deepEqual(attributes.sort(), ["HttpOnly", "Max-Age=7776000", "Path=/", "SameSite=Strict", "Secure"]);
  const { code: waiting, devices } = store();
  assert.equal(waiting, null);
  assert.equal(devices.length, 1);
  const [{ id, created, lastSeen, ...rest }] = devices;
  assert.deepEqual(rest, { name: "phone", login: LOGIN, rights: "actions", secretHash: createHash("sha256").update(secret).digest("hex") });
  assert.ok(id && Math.abs(Date.now() - Date.parse(created)) < 60_000 && lastSeen === created);
  assert.ok(!readFileSync(storeFile, "utf8").includes(secret));

  assertBareRefusal(await post(port, code), "a used code");
  assert.equal(store().devices.length, 1);
  const again = await pair({ deviceName: "phone" });
  assert.equal(again.status, 1);
  assert.match(again.errors, /phone/);
  const logged = log.join("\n");
  assert.ok(!logged.includes(secret) && !logged.toUpperCase().includes(code) && !logged.toUpperCase().includes(code.replace("-", "")), "the log holds neither the code nor the secret");
});

test("RMT-R5, RMT-R12: a used, late or wrong code, a malformed one, another origin: the same bare refusal, the reason in the log", async () => {
  startAgain();
  const { port, secret, log } = await serve();
  const answers: [string, Answer][] = [["no code waits", await post(port, "CCCCC-CCCCC")]];
  const { code } = await pair();
  const wrong = code.startsWith("C") ? "DDDDD-DDDDD" : "CCCCC-CCCCC";
  answers.push(["a wrong code", await post(port, wrong)], ["an empty code", await post(port, "")], ["no field", await call(port, { method: "POST", body: "x=1", headers: SAME_ORIGIN })]);
  assert.equal(store().code.tries, 3);
  answers.push(["a form too long", await post(port, "C".repeat(5000))], ["another site", await post(port, code, { "sec-fetch-site": "same-site" })], ["another origin", await post(port, code, { origin: "https://evil.example" })]);
  assert.equal(store().code.tries, 3, "what the pair page didn't send is no try");
  const late = store();
  writeFileSync(storeFile, JSON.stringify({ ...late, code: { ...late.code, ends: new Date(Date.now() - 1000).toISOString() } }), { mode: 0o600 });
  answers.push(["a late code", await post(port, code)]);
  answers.push(["another login", await call(port, { headers: { "tailscale-user-login": "you@example.com" } })], ["a page", await call(port, { path: "/" })], ["a static file not of the list", await call(port, { path: "/static/0011/ui.css" })], ["the launch secret", await call(port, { path: `/?key=${secret}`, headers: { cookie: `nbs_ui_${port}=${secret}` } })]);
  for (const [what, answer] of answers) {
    assertBareRefusal(answer, what);
    assert.deepEqual(said(answer), said(answers[0][1]), what);
  }
  assert.deepEqual(store().devices, []);
  for (const reason of [/no code/i, /wrong/i, /ten minutes/i]) assert.match(log.join("\n"), reason);
  for (const typed of [code, wrong]) for (const shape of [typed, typed.replace("-", "")]) assert.ok(!log.join("\n").toUpperCase().includes(shape));
});

test("RMT-R5: the log says why a pairing was refused, the same reason once a minute, each wrong try apart", async (t) => {
  startAgain();
  const { port, log } = await serve();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const logged = () => log.filter((line) => line.includes("a device was not paired"));
  const refuse = async (times: number) => {
    for (let index = 0; index < times; index += 1) assertBareRefusal(await post(port, "CCCCC-CCCCC"), "no right code");
  };
  await refuse(3);
  assert.equal(logged().length, 1, log.join("\n"));
  assert.match(logged()[0], /no code is waiting/);
  t.mock.timers.tick(60_001);
  await refuse(1);
  assert.equal(logged().length, 2, log.join("\n"));
  await pair();
  await refuse(5);
  const tries = logged().slice(2);
  assert.equal(tries.length, 5, log.join("\n"));
  for (const [index, said] of ["try 1", "try 2", "try 3", "try 4", "the last try"].entries()) assert.ok(tries[index].includes(said), tries[index]);
});

test("RMT-R5: a new code ends the one before", async () => {
  startAgain();
  const { port } = await serve();
  const first = await pair();
  const second = await pair();
  assertBareRefusal(await post(port, first.code), "the first code");
  assert.equal((await post(port, second.code)).status, 303);
});

test("RMT-R5, RMT-R11: the local address has no pair page, and its rules are unchanged", async () => {
  const { port, secret } = await serve();
  const local = { host: `${ADDRESS}:${port}` };
  assert.equal((await call(port, { headers: local })).status, 401);
  assert.equal((await call(port, { headers: { ...local, cookie: `nbs_ui_${port}=${secret}` } })).status, 404);
  assert.equal((await call(port, { headers: { host: "evil.example" } })).status, 421);
});

/** Processes that each try a code once, started together. */
const tryTogether = (codes: string[]) =>
  Promise.all(
    codes.map(
      (code) =>
        new Promise<string>((resolve) => {
          const source = `const { pairDevice } = await import(${JSON.stringify(new URL("./ui-pairing-io.ts", import.meta.url).href)}); const tried = await pairDevice(${JSON.stringify(folder)}, { code: ${JSON.stringify(code)}, login: ${JSON.stringify(LOGIN)} }, () => new Date(), () => ({ ok: true })); console.log(tried.ok ? "paired" : tried.why);`;
          const child = spawn(process.execPath, ["--input-type=module", "-e", source], { stdio: ["ignore", "pipe", "inherit"] });
          let text = "";
          child.stdout.on("data", (chunk) => (text += chunk));
          child.on("close", () => resolve(text.trim()));
        }),
    ),
  );

test("RMT-R5, RMT-R12: tries made at the same time stay within five, and the right code pairs one device", { timeout: 60000 }, async () => {
  startAgain();
  const made = await makeCode(folder, { name: "phone", rights: "read" }, clock);
  assert.ok(made.ok);
  const wrong = made.code.startsWith("C") ? "DDDDD-DDDDD" : "CCCCC-CCCCC";
  const results = await tryTogether(Array(8).fill(wrong));
  assert.equal(results.filter((why) => /wrong/i.test(why)).length, 5, results.join("\n"));
  assert.equal(results.filter((why) => /no code/i.test(why)).length, 3, results.join("\n"));
  assert.equal((await pairDevice(folder, { code: made.code, login: LOGIN }, clock, () => ({ ok: true }))).ok, false, "the fifth wrong try ended it");
  const next = await makeCode(folder, { name: "phone", rights: "read" }, clock);
  assert.ok(next.ok);
  const paired = await tryTogether(Array(4).fill(next.code));
  assert.equal(paired.filter((result) => result === "paired").length, 1, paired.join("\n"));
  assert.equal(store().devices.length, 1);
});

test("RMT-R5: a dead run's lock is replaced; a live one's is waited for, then named", { timeout: 60000 }, async () => {
  startAgain();
  mkdirSync(folder, { recursive: true });
  const source = `const { takeLock } = await import(${JSON.stringify(new URL("./pool-lock.mjs", import.meta.url).href)}); process.exit(takeLock(${JSON.stringify(lockFile)}, "a dead run", new Date()).ok ? 0 : 1);`;
  assert.equal(spawnSync(process.execPath, ["--input-type=module", "-e", source]).status, 0);
  assert.ok(existsSync(lockFile));
  assert.equal((await pair()).status, 0);
  assert.equal(takeLock(lockFile, "a live run", new Date()).ok, true);
  setTimeout(() => releaseLock(lockFile), 500);
  assert.equal((await pair()).status, 0, "released within the few seconds it waits");
  assert.equal(takeLock(lockFile, "a live run", new Date()).ok, true);
  try {
    const held = await pair();
    assert.equal(held.status, 1);
    assert.match(held.errors, /a live run/);
    assert.ok(existsSync(lockFile), "the live run keeps its lock");
  } finally {
    releaseLock(lockFile);
  }
});

test("RMT-R5: a .break file left behind is named by nbs ui pair, and the phone gets the bare refusal", { timeout: 60000 }, async () => {
  startAgain();
  const { port, log } = await serve();
  const { code } = await pair();
  const dead = JSON.stringify({ bootId: "gone", pid: 1, start: "1", what: "a dead run", started: "x" });
  writeFileSync(lockFile, dead);
  writeFileSync(`${lockFile}.break`, dead);
  const before = readFileSync(storeFile, "utf8");
  const stuck = await pair();
  assert.equal(stuck.status, 1);
  assert.ok(stuck.errors.includes(`${lockFile}.break`), stuck.errors);
  assert.doesNotMatch(stuck.errors, /prune|create-vm/);
  assertBareRefusal(await post(port, code), "the store is locked");
  assert.ok(log.join("\n").includes(`${lockFile}.break`), log.join("\n"));
  assert.equal(readFileSync(storeFile, "utf8"), before);
});

test("RMT-R5: a store that can't be read pairs nothing, and is left as it is", async () => {
  startAgain();
  const { port, log } = await serve();
  const { code } = await pair();
  writeFileSync(storeFile, '{"code":', { mode: 0o600 });
  const refused = await pair();
  assert.equal(refused.status, 1);
  assert.ok(refused.errors.includes(storeFile), refused.errors);
  assertBareRefusal(await post(port, code), "an unreadable store");
  assert.ok(log.join("\n").includes(storeFile));
  assert.equal(readFileSync(storeFile, "utf8"), '{"code":');
});

test("RMT-R5: a store that can't be opened or written pairs nothing, and the phone gets the bare refusal", { skip: process.getuid?.() === 0 && "root reads and writes everything" }, async () => {
  startAgain();
  const { port, log } = await serve();
  const { code } = await pair();
  const before = readFileSync(storeFile, "utf8");
  for (const [path, closed, open] of [[storeFile, 0o000, 0o600], [folder, 0o500, 0o700]] as const) {
    const logged = log.length;
    chmodSync(path, closed);
    try {
      const refused = await pair();
      assert.equal(refused.status, 1, path);
      assert.ok(refused.errors.includes(storeFile), refused.errors);
      assertBareRefusal(await post(port, code), path);
      assert.ok(log.slice(logged).join("\n").includes(storeFile), path);
    } finally {
      chmodSync(path, open);
    }
    assert.equal(readFileSync(storeFile, "utf8"), before, path);
  }
});

const DEVICE = "__Host-nbs-device";
/** A device paired through the page: its cookie as a browser sends it. */
const pairPhone = async (port: number, fields: object = {}): Promise<string> => {
  const paired = await post(port, (await pair({ deviceName: "phone", ...fields })).code);
  const cookie = (paired.headers["set-cookie"]?.[0] ?? "").split("; ")[0];
  assert.ok(cookie.startsWith(`${DEVICE}=`), String(paired.status));
  return cookie;
};
const setLastSeen = (lastSeen: string) => writeFileSync(storeFile, JSON.stringify({ ...store(), devices: store().devices.map((device: object) => ({ ...device, lastSeen })) }), { mode: 0o600 });
const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

test("RMT-R4, RMT-R11: a device that only reads gets the home page, a run and a report on the remote name, and nothing else", async () => {
  startAgain();
  const RUN = "2027-01-02T10-00-00-000Z_stop_shop_real.log";
  const REPORT = "2027-01-02T100000Z.md";
  const folders = { runs: join(scratch, "runs"), reports: join(scratch, "reports") };
  mkdirSync(folders.runs);
  mkdirSync(join(folders.reports, "shop"), { recursive: true });
  writeFileSync(join(folders.runs, RUN), "the run's text");
  writeFileSync(join(folders.reports, "shop", REPORT), "the report's text");
  const shop = { name: "shop", owner: "me", repo: "shop", vm: { memoryGiB: 1 } };
  const { port, secret: launch } = await serve({ ...config, projects: [shop] }, folders);
  const cookie = await pairPhone(port);
  const headers = { cookie };
  const home = await call(port, { path: "/", headers });
  assert.equal(home.status, 200);
  assert.ok(home.body.includes("secret-host") && home.body.includes("me/shop") && home.body.includes(RUN), home.body);
  assert.doesNotMatch(home.body, /<form|name="token"/);
  assert.equal(home.headers["cache-control"], "no-store");
  assert.equal((await call(port, { path: `/runs/${RUN}`, headers })).body, "the run's text");
  assert.equal((await call(port, { path: `/reports/shop/${REPORT}`, headers })).body, "the report's text");
  assert.equal((await call(port, { path: "/runs/none.log", headers })).status, 404);
  const again = await call(port, { headers });
  assert.deepEqual([again.status, again.headers.location], [303, "/"]);

  const refused: [string, Parameters<typeof call>[1]][] = [
    ["a POST", { method: "POST", path: "/run", body: "action=prune", headers: { ...headers, ...SAME_ORIGIN } }],
    ["another path", { path: "/run", headers }],
    ["no cookie, as a forged login", { path: "/" }],
    ["another login's device", { path: "/", headers: { ...headers, "tailscale-user-login": "first@example.com" } }],
    ["the launch secret", { path: `/?key=${launch}`, headers: { cookie: `nbs_ui_${port}=${launch}` } }],
  ];
  const answers = await Promise.all(refused.map(async ([what, asked]) => [what, await call(port, asked)] as const));
  for (const [what, answer] of answers) {
    assertBareRefusal(answer, what);
    assert.deepEqual(said(answer), said(answers[0][1]), what);
  }
  const local = { host: `${ADDRESS}:${port}` };
  for (const given of [cookie, cookie.replace(DEVICE, `nbs_ui_${port}`)]) assert.equal((await call(port, { path: "/", headers: { ...local, cookie: given } })).status, 401);
  assert.match((await call(port, { path: "/", headers: { ...local, cookie: `nbs_ui_${port}=${launch}` } })).body, /<form/, "the local page keeps its buttons");
});

test("RMT-R4, RMT-R5: a removed device is refused at the next request; so is every device while the store can't be read", async () => {
  startAgain();
  const { port, log } = await serve();
  const cookie = await pairPhone(port);
  const before = readFileSync(storeFile, "utf8");
  const ask = () => call(port, { path: "/", headers: { cookie } });
  assert.equal((await ask()).status, 200);
  writeFileSync(storeFile, '{"devices":', { mode: 0o600 });
  // More than the ten that lock a login: an unreadable store tells nothing of who is unknown.
  for (let index = 0; index < 11; index += 1) assertBareRefusal(await ask(), "an unreadable store");
  assert.equal(log.filter((line) => line.includes(storeFile)).length, 1, log.join("\n"));
  assert.equal((await call(port)).status, 200, "the login isn't locked");
  writeFileSync(storeFile, before, { mode: 0o600 });
  assert.equal((await ask()).status, 200);
  rmSync(storeFile);
  mkdirSync(storeFile);
  assertBareRefusal(await ask(), "a store that can't be opened");
  rmSync(storeFile, { recursive: true });
  writeFileSync(storeFile, JSON.stringify({ code: null, devices: [] }), { mode: 0o600 });
  assertBareRefusal(await ask(), "a removed device");
});

test("RMT-R6: last seen is written, and the cookie sent again, at most once a minute; a held store doesn't stop the page", async () => {
  startAgain();
  const { port } = await serve();
  const cookie = await pairPhone(port);
  const ask = (path = "/") => call(port, { path, headers: { cookie } });
  const paired = store();
  assert.equal((await ask()).headers["set-cookie"], undefined);
  assert.deepEqual(store(), paired, "seen less than a minute ago");
  for (const path of ["/", "/pair", "/runs/none.log"]) {
    setLastSeen(secondsAgo(61));
    assert.deepEqual((await ask(path)).headers["set-cookie"], [`${cookie}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=7776000`], path);
    assert.ok(Date.now() - Date.parse(store().devices[0].lastSeen) < 30_000, path);
    assert.equal((await ask(path)).headers["set-cookie"], undefined, path);
  }
  assert.equal(statSync(storeFile).mode & 0o777, 0o600);
  const old = secondsAgo(120);
  setLastSeen(old);
  assert.equal(takeLock(lockFile, "a live run", new Date()).ok, true);
  try {
    const held = await ask();
    assert.deepEqual([held.status, held.headers["set-cookie"]], [200, undefined]);
    const started = Date.now();
    assert.equal((await ask("/pair")).status, 303);
    assert.ok(Date.now() - started < 1500, "never waits for the lock");
    assert.equal(store().devices[0].lastSeen, old, "skipped");
  } finally {
    releaseLock(lockFile);
  }
});

test("RMT-R6: a static file, a refusal and a form sent to /pair neither write last seen nor send the cookie again", async () => {
  startAgain();
  const { port } = await serve();
  const cookie = await pairPhone(port);
  const old = secondsAgo(61);
  setLastSeen(old);
  const asked: [number, Parameters<typeof call>[1]][] = [
    [200, { path: stylesheetAddress(), headers: { cookie } }],
    [403, { path: "/run", headers: { cookie } }],
    [403, { method: "POST", path: "/pair", body: "code=CCCCC-CCCCC", headers: { ...SAME_ORIGIN, cookie } }],
  ];
  for (const [status, given] of asked) {
    const answer = await call(port, given);
    assert.deepEqual([answer.status, answer.headers["set-cookie"]], [status, undefined], given?.path);
    assert.equal(store().devices[0].lastSeen, old, given?.path);
  }
});

test("RMT-R6: a device removed since its request was recognized is not written back", async () => {
  startAgain();
  await pairPhone((await serve()).port);
  const before = readFileSync(storeFile, "utf8");
  assert.equal((await recordSeen(folder, "0011223344556677", new Date())).ok, false);
  assert.equal(readFileSync(storeFile, "utf8"), before);
});

const DAY_SECONDS = 24 * 60 * 60;
const deviceNames = (): string[] => store().devices.map(({ name }: { name: string }) => name);
const statusOf = async (port: number, cookie: string) => (await call(port, { path: "/", headers: { cookie } })).status;

test("RMT-R6: nbs ui devices prints the paired devices, and changes nothing", async () => {
  startAgain();
  const none = await list();
  assert.deepEqual([none.status, existsSync(folder)], [0, false], none.errors);
  assert.match(none.text, /no device is paired/i);
  const { port } = await serve();
  await pairPhone(port);
  await pairPhone(port, { deviceName: "my tablet", actions: true });
  const [phone, tablet] = store().devices;
  const devices = [phone, { ...tablet, lastSeen: "2026-12-31T23:58:00.000Z" }, { ...phone, id: "ff", name: "forgotten", lastSeen: secondsAgo(91 * DAY_SECONDS) }];
  writeFileSync(storeFile, JSON.stringify({ code: null, devices }), { mode: 0o600 });
  const before = readFileSync(storeFile, "utf8");
  const listed = await list();
  assert.equal(listed.status, 0, listed.errors);
  const utc = (time: string) => time.slice(0, 16).replace("T", " ");
  assert.match(listed.text, new RegExp(`^phone +${LOGIN} +read +${utc(phone.created)} +${utc(phone.lastSeen)}$`, "m"));
  assert.match(listed.text, new RegExp(`^my tablet +${LOGIN} +actions +${utc(tablet.created)} +2026-12-31 23:58$`, "m"));
  assert.doesNotMatch(listed.text, /forgotten/, "refused already: no longer a device");
  assert.equal(readFileSync(storeFile, "utf8"), before);
});

test("RMT-R6: nbs ui unpair removes one device, and the running server refuses its cookie at the next request", async () => {
  startAgain();
  const { port } = await serve();
  const phone = await pairPhone(port);
  const tablet = await pairPhone(port, { deviceName: "tablet" });
  assert.deepEqual([await statusOf(port, phone), await statusOf(port, tablet)], [200, 200]);
  const removed = await unpair("phone");
  assert.equal(removed.status, 0, removed.errors);
  assert.match(removed.text, /phone/);
  assertBareRefusal(await call(port, { path: "/", headers: { cookie: phone } }), "the removed device");
  assert.equal(await statusOf(port, tablet), 200);
  assert.deepEqual(deviceNames(), ["tablet"]);
  assert.equal(statSync(storeFile).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(folder).sort(), ["audit.jsonl", "devices.json"], "no lock or temporary file is left");
  const again = await pairPhone(port);
  assert.deepEqual([await statusOf(port, again), await statusOf(port, phone)], [200, 403], "its name is free again, its old cookie stays refused");
});

test("RMT-R6: an unknown name is refused with the names there are, and nothing is written", async () => {
  startAgain();
  const none = await unpair("phone");
  assert.equal(none.status, 1);
  assert.match(none.errors, /no device is paired/i);
  const { port } = await serve();
  await pairPhone(port);
  await pairPhone(port, { deviceName: "my tablet" });
  const before = readFileSync(storeFile, "utf8");
  const refused = await unpair("laptop");
  assert.deepEqual([refused.status, refused.text], [1, ""]);
  for (const name of ["laptop", "phone", "my tablet"]) assert.ok(refused.errors.includes(`"${name}"`), refused.errors);
  assert.equal(readFileSync(storeFile, "utf8"), before);
});

test("RMT-R6: devices are listed and removed without ui.remote too: they outlive the key", async () => {
  startAgain();
  await pairPhone((await serve()).port);
  const off = { hostName: "secret-host", projects: [] };
  assert.match((await list(off)).text, /^phone /m);
  const removed = await unpair("phone", off);
  assert.equal(removed.status, 0, removed.errors);
  assert.deepEqual(deviceNames(), []);
});

test("RMT-R6: a device not seen for 90 days is refused, then removed by the server; one a minute short of it still reads", async () => {
  startAgain();
  const { port, log } = await serve();
  const phone = await pairPhone(port);
  const tablet = await pairPhone(port, { deviceName: "tablet" });
  const lastSeen: Record<string, string> = { phone: secondsAgo(90 * DAY_SECONDS), tablet: secondsAgo(90 * DAY_SECONDS - 60) };
  writeFileSync(storeFile, JSON.stringify({ code: null, devices: store().devices.map((device: { name: string }) => ({ ...device, lastSeen: lastSeen[device.name] })) }), { mode: 0o600 });
  assert.equal(takeLock(lockFile, "a live run", new Date()).ok, true);
  try {
    const started = Date.now();
    assertBareRefusal(await call(port, { path: "/", headers: { cookie: phone } }), "forgotten, the store held");
    const pairPage = await call(port, { headers: { cookie: phone } });
    assert.deepEqual([pairPage.status, pairPage.headers["set-cookie"]], [200, undefined], "the pair page, as for any device to pair");
    assert.ok(Date.now() - started < 1500, "never waits for the lock");
    assert.deepEqual(deviceNames(), ["phone", "tablet"], "not removed while another run holds the store");
    assert.equal(store().devices[0].lastSeen, lastSeen.phone);
  } finally {
    releaseLock(lockFile);
  }
  // The request of another: a lost phone never comes back.
  const seen = await call(port, { path: "/", headers: { cookie: tablet } });
  assert.equal(seen.status, 200);
  assert.match(String(seen.headers["set-cookie"]), /Max-Age=7776000/);
  assert.deepEqual(deviceNames(), ["tablet"]);
  assert.match(log.join("\n"), /"phone".*90 days/);
  assertBareRefusal(await call(port, { path: "/", headers: { cookie: phone } }), "forgotten, then removed");
});

test("RMT-R6: a forgotten device that can't be removed is refused all the same", { skip: process.getuid?.() === 0 && "root writes everywhere" }, async () => {
  startAgain();
  const { port, log } = await serve();
  const cookie = await pairPhone(port);
  setLastSeen(secondsAgo(91 * DAY_SECONDS));
  chmodSync(folder, 0o500);
  try {
    assertBareRefusal(await call(port, { path: "/", headers: { cookie } }), "a folder that can't be written");
  } finally {
    chmodSync(folder, 0o700);
  }
  assert.deepEqual(deviceNames(), ["phone"]);
  assert.ok(log.join("\n").includes(storeFile), log.join("\n"));
});

test("RMT-R6: nbs ui unpair doesn't know a device not seen for 90 days, and removes it with the one it is asked for", async () => {
  startAgain();
  const { port } = await serve();
  for (const deviceName of ["old", "phone", "tablet"]) await pairPhone(port, { deviceName });
  const [old, ...others] = store().devices;
  writeFileSync(storeFile, JSON.stringify({ code: null, devices: [{ ...old, lastSeen: secondsAgo(91 * DAY_SECONDS) }, ...others] }), { mode: 0o600 });
  const unknown = await unpair("laptop");
  assert.equal(unknown.status, 1);
  assert.match(unknown.errors, /"phone"/);
  assert.doesNotMatch(unknown.errors, /"old"/);
  assert.equal((await unpair("phone")).status, 0);
  assert.deepEqual(deviceNames(), ["tablet"]);
});

test("RMT-R6: the name of a device not seen for 90 days is free for another", async () => {
  startAgain();
  const { port } = await serve();
  const old = await pairPhone(port);
  setLastSeen(secondsAgo(91 * DAY_SECONDS));
  const cookie = await pairPhone(port);
  assert.deepEqual(deviceNames(), ["phone"]);
  assert.deepEqual([await statusOf(port, cookie), await statusOf(port, old)], [200, 403]);
});

test("RMT-R5, RMT-R6: devices removed while another is seen: neither change is lost", { timeout: 60000 }, async () => {
  startAgain();
  const { port } = await serve();
  const tablet = await pairPhone(port, { deviceName: "tablet" });
  const names = Array.from({ length: 4 }, (_, index) => `phone-${index}`);
  for (const deviceName of names) await pairPhone(port, { deviceName });
  const source = `const { unpairDevice } = await import(${JSON.stringify(new URL("./ui-pairing-io.ts", import.meta.url).href)}); const done = await unpairDevice(process.argv[1], process.argv[2], () => new Date()); if (!done.ok) console.error(done.why); process.exit(done.ok ? 0 : 1);`;
  let removing = names.length;
  const removals = names.map(
    (name) =>
      new Promise<number | null>((resolve) => {
        spawn(process.execPath, ["--input-type=module", "-e", source, folder, name], { stdio: ["ignore", "ignore", "inherit"] }).on("close", (status) => {
          removing -= 1;
          resolve(status);
        });
      }),
  );
  const { id } = store().devices[0];
  let last = "";
  while (removing > 0) {
    const now = new Date();
    if ((await recordSeen(folder, id, now)).ok) last = now.toISOString();
    // Long enough, on a slow disk too, to leave the lock to the others.
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.deepEqual(await Promise.all(removals), names.map(() => 0));
  assert.ok(last, "the other device was seen meanwhile");
  assert.deepEqual(deviceNames(), ["tablet"]);
  assert.equal(store().devices[0].lastSeen, last);
  assert.equal(await statusOf(port, tablet), 200);
});

test("RMT-R5, RMT-R6: with a store held, stuck or unreadable, nbs ui unpair removes nothing and says why", { timeout: 60000 }, async () => {
  startAgain();
  await pairPhone((await serve()).port);
  const before = readFileSync(storeFile, "utf8");
  assert.equal(takeLock(lockFile, "a live run", new Date()).ok, true);
  try {
    const held = await unpair("phone");
    assert.equal(held.status, 1);
    assert.match(held.errors, /a live run/);
    assert.match((await list()).text, /^phone /m, "the list needs no lock");
  } finally {
    releaseLock(lockFile);
  }
  const dead = JSON.stringify({ bootId: "gone", pid: 1, start: "1", what: "a dead run", started: "x" });
  writeFileSync(lockFile, dead);
  writeFileSync(`${lockFile}.break`, dead);
  const stuck = await unpair("phone");
  assert.equal(stuck.status, 1);
  assert.ok(stuck.errors.includes(`${lockFile}.break`), stuck.errors);
  assert.match(stuck.errors, /no nbs ui pair or unpair runs/);
  for (const path of [lockFile, `${lockFile}.break`]) rmSync(path);
  assert.equal(readFileSync(storeFile, "utf8"), before);
  writeFileSync(storeFile, '{"code":', { mode: 0o600 });
  for (const refused of [await unpair("phone"), await list()]) {
    assert.deepEqual([refused.status, refused.text], [1, ""]);
    assert.ok(refused.errors.includes(storeFile), refused.errors);
  }
  assert.equal(readFileSync(storeFile, "utf8"), '{"code":');
});

test("RMT-R6, LAY-R6: while the user's state has no folder of its own, no device is listed, removed or written as seen", async () => {
  const root = join(scratch, "root");
  const instance = join(root, "nbs-instance");
  const split = { ...config, root, libvirtPool: "nbs", layout: "split" };
  const splitStore = join(instance, "state", "ui", "devices.json");
  for (const refused of [await list(split), await unpair("phone", split)]) {
    assert.equal(refused.status, 1);
    assert.match(refused.errors, /run install-host/);
  }
  assert.equal(existsSync(root), false, "nothing is made in its place");
  mkdirSync(instance, { recursive: true });
  const { port, log } = await serve(split);
  const paired = await post(port, (await pair({ deviceName: "phone" }, split)).code);
  const cookie = String(paired.headers["set-cookie"]?.[0]).split("; ")[0];
  const acting = await post(port, (await pair({ deviceName: "tablet", actions: true }, split)).code);
  const tablet = String(acting.headers["set-cookie"]?.[0]).split("; ")[0];
  const written = JSON.parse(readFileSync(splitStore, "utf8"));
  writeFileSync(splitStore, JSON.stringify({ ...written, devices: [{ ...written.devices[0], lastSeen: secondsAgo(61) }, written.devices[1]] }), { mode: 0o600 });
  // A link in the folder's place: the store can still be read through it, and must not be written.
  renameSync(instance, join(root, "elsewhere"));
  symlinkSync(join(root, "elsewhere"), instance);
  const before = readFileSync(splitStore, "utf8");
  const seen = await call(port, { headers: { cookie } });
  assert.deepEqual([seen.status, seen.headers["set-cookie"]], [303, undefined]);
  assert.match(log.join("\n"), /is a link/);
  for (const refused of [await list(split), await unpair("phone", split)]) {
    assert.deepEqual([refused.status, refused.text], [1, ""]);
    assert.match(refused.errors, /is a link/);
  }
  assert.equal(readFileSync(splitStore, "utf8"), before);
  const files = () => readdirSync(join(instance, "state", "ui")).map((name) => [name, readFileSync(join(instance, "state", "ui", name), "utf8")]);
  const filesBefore = files();
  assertBareRefusal(await post(port, "CCCCC-DDDDD"), "its refusal not to be logged (RMT-R8)");
  const home = await call(port, { path: "/", headers: { cookie: tablet } });
  const token = home.body.match(/name="token" value="([^"]+)"><input type="hidden" name="action" value="factory-update"/)?.[1] ?? "";
  const act = await call(port, { method: "POST", path: "/run", body: new URLSearchParams({ token, action: "factory-update" }).toString(), headers: { ...SAME_ORIGIN, cookie: tablet } });
  assert.equal(act.status, 409, "nor an act that can't start");
  assert.deepEqual(files(), filesBefore);
  const forgotten = before.replace(/"lastSeen":"[^"]+"/, `"lastSeen":"${secondsAgo(91 * DAY_SECONDS)}"`);
  writeFileSync(splitStore, forgotten, { mode: 0o600 });
  assertBareRefusal(await call(port, { path: "/", headers: { cookie } }), "forgotten, its store not to be written");
  assert.equal(readFileSync(splitStore, "utf8"), forgotten);
});

test("RMT-R6: a last-seen time that can't be written doesn't stop the page", { skip: process.getuid?.() === 0 && "root writes everywhere" }, async () => {
  startAgain();
  const { port } = await serve();
  const cookie = await pairPhone(port);
  setLastSeen(secondsAgo(61));
  chmodSync(folder, 0o500);
  try {
    const seen = await call(port, { path: "/", headers: { cookie } });
    assert.deepEqual([seen.status, seen.headers["set-cookie"]], [200, undefined]);
  } finally {
    chmodSync(folder, 0o700);
  }
});

test("RMT-R12: ten unknown device cookies lock their login, the pair page included, its forms unread; a paired device still reads", { timeout: 30000 }, async () => {
  startAgain();
  const { port, log } = await serve();
  const cookie = await pairPhone(port);
  const unknown = { cookie: `${DEVICE}=guessed` };
  const first = await call(port, { path: "/", headers: unknown });
  for (let index = 0; index < 12; index += 1) assert.equal((await call(port, { headers: unknown })).status, 200, "the pair page doesn't count");
  for (let index = 2; index <= 10; index += 1) assertBareRefusal(await call(port, { path: "/", headers: unknown }), `unknown cookie ${index}`);
  const locked = await call(port);
  assertBareRefusal(locked, "the pair page under a lock");
  assert.deepEqual(said(locked), said(first));
  // A form announced and never sent: the answer comes all the same.
  const unread = await new Promise<number>((resolve, reject) => {
    const sent = request({ host: ADDRESS, port, method: "POST", path: "/pair", agent: false, headers: { host: NAME, "tailscale-user-login": LOGIN, ...SAME_ORIGIN, "content-length": "40" } }, (response) => {
      resolve(response.statusCode ?? 0);
      sent.destroy();
    });
    sent.on("error", reject);
    sent.flushHeaders();
  });
  assert.equal(unread, 403);
  assert.equal((await call(port, { path: "/", headers: { cookie } })).status, 200);
  assert.equal((await call(port, { headers: { "tailscale-user-login": "first@example.com" } })).status, 200, "the other login");
  assert.equal(log.filter((line) => /locked/.test(line)).length, 1, log.join("\n"));
  assert.ok(!log.join("\n").includes("guessed"));
});

test("RMT-R6, RMT-R12: requests sent together while a device is being forgotten don't undo the lock they cause", { timeout: 30000 }, async () => {
  startAgain();
  const { port } = await serve();
  await pairPhone(port);
  setLastSeen(secondsAgo(91 * DAY_SECONDS));
  const asked = `GET / HTTP/1.1\r\nHost: ${NAME}\r\nTailscale-User-Login: ${LOGIN}\r\nCookie: ${DEVICE}=guessed\r\n\r\n`;
  await new Promise<void>((resolve, reject) => {
    const socket = connect(port, ADDRESS, () => socket.write(asked.repeat(12)));
    socket.on("error", reject).on("close", () => resolve()).resume();
  });
  assertBareRefusal(await call(port), "the login is locked, the pair page included");
});

test("RMT-R4: the log names the Host of a request for another address, once a minute, and never the address asked", async (t) => {
  const { port, log } = await serve();
  const ask = async (host: string) => assert.equal((await call(port, { path: "/?key=abc", headers: { host } })).status, 421);
  const logged = () => log.flatMap((line) => line.match(/421.*"(\w+\.example)"/)?.[1] ?? []);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await ask("evil.example");
  await ask("other.example");
  assert.deepEqual(logged(), ["evil.example"], log.join("\n"));
  t.mock.timers.tick(60_001);
  await ask("third.example");
  assert.deepEqual(logged(), ["evil.example", "third.example"], log.join("\n"));
  assert.ok(!log.join("\n").includes("abc") && !log.join("\n").includes("other.example"));
});

test("RMT-R12: a lock lasts by time passed, not by the host's clock", async (t) => {
  startAgain();
  const { port } = await serve();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  for (let index = 0; index < 10; index += 1) assertBareRefusal(await call(port, { path: "/", headers: { cookie: `${DEVICE}=guessed` } }), "an unknown device");
  t.mock.timers.tick(11 * 60_000);
  assertBareRefusal(await call(port), "the clock moved, the ten minutes didn't pass");
});

test("RMT-R4: the log still names a misdirected request's Host after the clock is set back", async (t) => {
  const { port, log } = await serve();
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now });
  await call(port, { headers: { host: "before.example" } });
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: now - 60 * 60_000 });
  await call(port, { headers: { host: "after.example" } });
  assert.ok(log.some((line) => line.includes("after.example")), log.join("\n"));
});

test("RMT-R11: with ui.remote the server still listens on its own loopback address only", async () => {
  const { port } = await serve();
  const code = await new Promise((resolve) => {
    const sent = request({ host: "127.0.0.1", port, agent: false }, () => resolve("answered"));
    sent.on("error", (error: NodeJS.ErrnoException) => resolve(error.code));
    sent.end();
  });
  assert.equal(code, "ECONNREFUSED");
});
