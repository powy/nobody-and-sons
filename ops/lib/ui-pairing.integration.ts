// Integration test of pairing (spec docs/specs/RMT-remote-interface.md, RMT-R5, RMT-R12): the command's run and the
// real server on a free port of its loopback address, with a scratch state folder, and processes that try a code at
// the same time. Requests carry the headers Tailscale Serve adds: nothing here joins a tailnet.
// Prerequisite: node. Run: node --test ops/lib/ui-pairing.integration.ts
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, scryptSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./commands/ui.ts";
import { releaseLock, takeLock } from "./pool-lock.mjs";
import { makeCode, pairDevice } from "./ui-pairing-io.ts";
import { normalizeCode } from "./ui-pairing.ts";
import { serveUi } from "./ui-server.mjs";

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

const pair = async (fields: object = {}, given: object = config) => {
  const out: string[] = [];
  const errors: string[] = [];
  const commandLine = { command: "ui", action: "pair", actions: false, deviceName: null, ...fields };
  const status = await run({ config: given as typeof config, commandLine, say: (line) => out.push(line), complain: (line) => errors.push(line), hostName: "secret-host", dryRun: false });
  const text = out.join("\n");
  return { status, text, errors: errors.join("\n"), code: text.match(/\b[A-Z0-9]{5}-[A-Z0-9]{5}\b/)?.[0] ?? "" };
};

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, ADDRESS, () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

type Answer = { status: number; body: string; headers: IncomingHttpHeaders };
const serve = async (given: object = config): Promise<{ port: number; secret: string; log: string[] }> => {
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
    serveUi(given, { port, say, complain: (line: string) => log.push(line), handleSignals: false, onReady }).then(reject, reject);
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
          const source = `const { pairDevice } = await import(${JSON.stringify(new URL("./ui-pairing-io.ts", import.meta.url).href)}); const tried = await pairDevice(${JSON.stringify(folder)}, { code: ${JSON.stringify(code)}, login: ${JSON.stringify(LOGIN)} }, () => new Date()); console.log(tried.ok ? "paired" : tried.why);`;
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
  assert.equal((await pairDevice(folder, { code: made.code, login: LOGIN }, clock)).ok, false, "the fifth wrong try ended it");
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
