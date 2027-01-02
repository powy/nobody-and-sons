// Integration test of the actions of a paired device (spec docs/specs/RMT-remote-interface.md, RMT-R7), and of the
// link to the manifest in every page of the remote name (RMT-R10): the real server on a free port of its loopback
// address, a scratch state folder, and a stub in place of ops/nbs.mjs that prints its arguments. Requests carry the
// headers Tailscale Serve adds: nothing here joins a tailnet.
// Prerequisite: node. Run: node --test ops/lib/ui-remote-actions.integration.ts
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { ClientRequest, IncomingHttpHeaders, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveUi } from "./ui-server.mjs";
import { manifestAddress } from "./ui-static.ts";

const ADDRESS = "127.8.7.38";
const NAME = "box.tail1234.ts.net";
const LOGIN = "me@example.com";
const SAME_ORIGIN = { origin: `https://${NAME}`, "sec-fetch-site": "same-origin" };
const scratch = mkdtempSync(join(tmpdir(), "nbs-ui-remote-actions-"));
const runs = join(scratch, "runs");
const storeFile = join(scratch, "nbs", "ui", "devices.json");
/** While it exists, the stub's commands don't end. */
const hold = join(scratch, "hold");
const stateBefore = process.env.XDG_STATE_HOME;
const project = (name: string) => ({ name, owner: "me", repo: name, vm: { memoryGiB: 1 } });
const stub = join(scratch, "nbs-stub.mjs");
const servers: Server[] = [];
let port = 0;
let launchCookie = "";

const cookieOf = (name: string) => `__Host-nbs-device=${name}-secret`;
const device = (name: string, rights: string, lastSeen = new Date().toISOString()) => ({ id: `id-${name}`, name, login: LOGIN, rights, secretHash: createHash("sha256").update(`${name}-secret`).digest("hex"), created: lastSeen, lastSeen });
const writeStore = (...devices: object[]) => writeFileSync(storeFile, JSON.stringify({ code: null, devices }), { mode: 0o600 });
const runFiles = () => (existsSync(runs) ? readdirSync(runs).filter((name) => name.endsWith(".log")) : []);

const serve = async (): Promise<{ port: number; launchCookie: string }> => {
  const free = await new Promise<number>((resolve) => {
    const probe = createServer().listen(0, ADDRESS, () => {
      const { port: found } = probe.address() as AddressInfo;
      probe.close(() => resolve(found));
    });
  });
  const config = { hostName: "box", root: join(scratch, "srv"), libvirtPool: "none", projects: [project("shop"), project("blog")], ui: { remote: { name: NAME, logins: [LOGIN] } } };
  return new Promise((resolve, reject) => {
    let key = "";
    const say = (line: string) => {
      key = line.match(/key=(\S+)/)?.[1] ?? key;
    };
    const onReady = (listening: Server) => {
      servers.push(listening);
      resolve({ port: free, launchCookie: `nbs_ui_${free}=${key}` });
    };
    serveUi(config, { port: free, say, complain: () => {}, nbsScript: stub, runs, handleSignals: false, onReady }).then(reject, reject);
  });
};

before(async () => {
  process.env.XDG_STATE_HOME = scratch;
  mkdirSync(join(scratch, "nbs", "ui"), { recursive: true });
  writeFileSync(stub, `import { existsSync } from "node:fs";
console.log("stub nbs: " + process.argv.slice(2).join(" "));
const wait = () => existsSync(${JSON.stringify(hold)}) && setTimeout(wait, 20);
wait();
`);
  ({ port, launchCookie } = await serve());
});
after(() => {
  rmSync(hold, { force: true });
  for (const server of servers) server.close();
  if (stateBefore === undefined) delete process.env.XDG_STATE_HOME;
  else process.env.XDG_STATE_HOME = stateBefore;
  rmSync(scratch, { recursive: true, force: true });
});
beforeEach(() => writeStore(device("phone", "actions"), device("tablet", "actions"), device("reader", "read")));

type Answer = { status: number; body: string; headers: IncomingHttpHeaders };
type Sent = { method?: string; path?: string; headers?: Record<string, string>; to?: number };
const open = ({ method = "GET", path = "/", headers = {}, to = port }: Sent, onAnswer: (answer: Answer) => void, onFirst: () => void = () => {}): ClientRequest =>
  request({ host: ADDRESS, port: to, method, path, agent: false, headers: { host: NAME, "tailscale-user-login": LOGIN, ...headers } }, (response) => {
    let body = "";
    response.once("data", onFirst);
    response.on("data", (chunk) => (body += chunk));
    response.on("end", () => onAnswer({ status: response.statusCode ?? 0, body, headers: response.headers }));
  });
const call = (sent: Sent, body = ""): Promise<Answer> => new Promise((resolve, reject) => open(sent, resolve).on("error", reject).end(body));
type Fields = Record<string, string>;
const formHeaders = (name: string, headers: Record<string, string> = {}) => ({ cookie: cookieOf(name), "content-type": "application/x-www-form-urlencoded", ...SAME_ORIGIN, ...headers });
const post = (name: string, fields: Fields, headers: Record<string, string> = {}) => call({ method: "POST", path: "/run", headers: formHeaders(name, headers) }, new URLSearchParams(fields).toString());
const homeOf = (name: string) => call({ headers: { cookie: cookieOf(name) } });

/** The fields a page's form sends: the one of an action and its project, or the one of the real run it offers. */
const formIn = (page: Answer, wanted: Fields): Fields => {
  const forms = (page.body.match(/<form[\s\S]*?<\/form>/g) ?? []).map((form) => Object.fromEntries([...form.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value])));
  const found = forms.find((form) => Object.entries(wanted).every(([name, value]) => form[name] === value));
  assert.ok(found, `${JSON.stringify(wanted)} in ${page.body}`);
  return found;
};
const STOP_SHOP = { action: "stop", target: "shop" };
const stopForm = async (name: string) => formIn(await homeOf(name), STOP_SHOP);
const realForm = (page: Answer): Fields => {
  const real = page.body.match(/name="real" value="([^"]+)"/)?.[1];
  assert.ok(real, page.body);
  return formIn(page, { real });
};
/** All an answer says, but for the time it was given. */
const said = ({ status, body, headers: { date: _date, ...headers } }: Answer) => ({ status, body, headers });
/** The bare refusal: the very one a caller without any device gets (RMT-D12). */
const assertRefused = async (answer: Answer, what: string) => {
  assert.deepEqual([answer.status, answer.body], [403, ""], what);
  assert.deepEqual(said(answer), said(await call({})), what);
};

test("RMT-R7: a device paired to act runs a command from its page: the dry run first, then the real run, once", { timeout: 30000 }, async () => {
  const dry = await post("phone", await stopForm("phone"));
  assert.equal(dry.status, 200);
  assert.match(dry.body, /stub nbs: stop shop --dry-run --host box/);
  const offered = realForm(dry);
  const real = await post("phone", offered);
  assert.equal(real.status, 200);
  assert.match(real.body, /stub nbs: stop shop --host box/);
  assert.doesNotMatch(real.body, /name="real"/);
  assert.ok(runFiles().some((name) => name.endsWith("_stop_shop_real.log")));
  const again = await post("phone", offered);
  assert.equal(again.status, 403);
  assert.match(again.body, /already started/, "the device's own form, past every check: the page says why, as on the host");
});

test("RMT-R7, PRV-D10: prepare review runs at once from a device too", { timeout: 30000 }, async () => {
  const page = await post("phone", formIn(await homeOf("phone"), { action: "review-prepare", target: "shop" }));
  assert.match(page.body, /stub nbs: review prepare shop --host box/);
  assert.doesNotMatch(page.body, /--dry-run/);
});

test("RMT-R7: a form not sent by the device's own page, or from a device that only reads, runs nothing and gets the bare refusal", { timeout: 30000 }, async () => {
  const form = await stopForm("phone");
  const tablets = await stopForm("tablet");
  const offer = realForm(await post("phone", form));
  const tabletOffer = realForm(await post("tablet", tablets));
  const localForm = formIn(await call({ headers: { host: `${ADDRESS}:${port}`, cookie: launchCookie } }), STOP_SHOP);
  const kept = runFiles().length;
  const { token: _token, ...withoutToken } = form;
  const refused: [string, Promise<Answer>][] = [
    ["a device that only reads", post("reader", form)],
    ["no token", post("phone", withoutToken)],
    ["the token of another form", post("phone", { ...form, target: "blog" })],
    ["the token of another action", post("phone", { ...form, action: "start" })],
    ["another device's form", post("phone", tablets)],
    ["the local page's form", post("phone", localForm)],
    ["another device's real run", post("phone", tabletOffer)],
    ["another device's real run, with its own real run's token", post("phone", { ...tabletOffer, token: offer.token })],
    ["a real run with the token of a dry run", post("phone", { ...offer, token: form.token })],
    ["a form too long", post("phone", { ...form, more: "x".repeat(5000) })],
    ["another site", post("phone", form, { "sec-fetch-site": "same-site" })],
    ["another origin", post("phone", form, { origin: "https://other.tail1234.ts.net" })],
    ["another path", call({ method: "POST", path: "/", headers: formHeaders("phone") }, new URLSearchParams(form).toString())],
    ["an address", call({ path: `/run?${new URLSearchParams(form)}`, headers: { cookie: cookieOf("phone") } })],
  ];
  for (const [what, answer] of refused) await assertRefused(await answer, what);
  for (const missing of ["origin", "sec-fetch-site"]) {
    const headers = Object.fromEntries(Object.entries(formHeaders("phone")).filter(([name]) => name !== missing));
    await assertRefused(await call({ method: "POST", path: "/run", headers }, new URLSearchParams(form).toString()), `no ${missing}`);
  }
  assert.equal(runFiles().length, kept, "nothing ran");
  assert.equal((await post("phone", offer)).status, 200, "no refusal used the offer up");
});

test("RMT-R7: the address typed in project init is checked as on the host, and the page says what is wrong with it", { timeout: 30000 }, async () => {
  const init = formIn(await homeOf("phone"), { action: "project-init" });
  const kept = runFiles().length;
  const wrong = await post("phone", { ...init, target: "not an address" });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body, /not a GitHub address/);
  assert.equal(runFiles().length, kept);
  assert.match((await post("phone", { ...init, target: "me/new-site" })).body, /stub nbs: project init me\/new-site --dry-run/);
});

test("RMT-R7: a form of a server that stopped is refused by the next one", async () => {
  const form = await stopForm("phone");
  const { port: next } = await serve();
  await assertRefused(await call({ method: "POST", path: "/run", headers: formHeaders("phone"), to: next }, new URLSearchParams(form).toString()), "an earlier server's form");
});

test("RMT-R7: a device that only reads gets no form", async () => {
  assert.doesNotMatch((await homeOf("reader")).body, /<form|<button|name="token"/);
});

test("RMT-R7, RMT-R11: a device's form is refused on the local address, where the page's own still works", { timeout: 30000 }, async () => {
  const local = { host: `${ADDRESS}:${port}`, cookie: launchCookie, origin: `http://${ADDRESS}:${port}` };
  const kept = runFiles().length;
  assert.equal((await post("phone", await stopForm("phone"), local)).status, 403);
  assert.equal(runFiles().length, kept);
  const page = await call({ headers: local });
  assert.match((await post("phone", formIn(page, STOP_SHOP), local)).body, /stub nbs: stop shop --dry-run/);
});

test("RMT-R7, UI-R9: one command at a time, whoever asks: another device gets the page that names it", { timeout: 30000 }, async () => {
  const [form, other] = [await stopForm("phone"), await stopForm("tablet")];
  writeFileSync(hold, "");
  try {
    const running = new Promise<void>((resolve, reject) => {
      open({ method: "POST", path: "/run", headers: formHeaders("phone") }, () => {}, resolve).on("error", reject).end(new URLSearchParams(form).toString());
    });
    await running;
    const busy = await post("tablet", other);
    assert.equal(busy.status, 409);
    assert.match(busy.body, /nbs stop shop --dry-run/);
    await assertRefused(await post("tablet", { ...other, target: "blog" }), "another form's token: nothing is said of what runs");
  } finally {
    rmSync(hold, { force: true });
  }
  const freed = async () => (await post("tablet", other)).status;
  while ((await freed()) === 409) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await freed(), 200);
});

test("RMT-R6, RMT-R7: a device removed while its form is being sent runs nothing", { timeout: 30000 }, async () => {
  const body = new URLSearchParams(await stopForm("phone")).toString();
  const kept = runFiles().length;
  const answer = await new Promise<Answer>((resolve, reject) => {
    const sent = open({ method: "POST", path: "/run", headers: { ...formHeaders("phone"), "content-length": String(body.length) } }, resolve);
    sent.on("error", reject);
    sent.write(body.slice(0, 5));
    // Long enough for the server to have recognized the device from the headers.
    setTimeout(() => {
      writeStore(device("tablet", "actions"));
      sent.end(body.slice(5));
    }, 300);
  });
  await assertRefused(answer, "removed meanwhile");
  assert.equal(runFiles().length, kept);
});

test("RMT-R6, RMT-R7: an action taken counts as a visit of its device; a form refused doesn't", { timeout: 30000 }, async () => {
  const form = await stopForm("phone");
  const old = new Date(Date.now() - 61_000).toISOString();
  const lastSeen = () => JSON.parse(readFileSync(storeFile, "utf8")).devices[0].lastSeen;
  writeStore(device("phone", "actions", old));
  await assertRefused(await post("phone", { ...form, target: "blog" }), "another form's token");
  assert.equal(lastSeen(), old);
  const taken = await post("phone", form);
  assert.match(String(taken.headers["set-cookie"]), /^__Host-nbs-device=phone-secret; .*Max-Age=7776000$/);
  assert.notEqual(lastSeen(), old);
});

test("RMT-R10: every HTML page sent on the remote name links the manifest, once; none of the local address does", { timeout: 30000 }, async () => {
  const local = { host: `${ADDRESS}:${port}`, cookie: launchCookie };
  const phone = { cookie: cookieOf("phone") };
  const missingRun = "/runs/2026-12-04T10-00-00-000Z_start_shop_dry-run.log";
  const postLocal = (fields: Fields) => call({ method: "POST", path: "/run", headers: { ...local, "content-type": "application/x-www-form-urlencoded" } }, new URLSearchParams(fields).toString());
  const wrongInit = (home: Answer): Fields => ({ ...formIn(home, { action: "project-init" }), target: "not an address" });
  const [phoneHome, localHome] = [await homeOf("phone"), await call({ headers: local })];
  const remotePages = {
    pair: await call({ path: "/pair" }),
    home: phoneHome,
    "home, read only": await homeOf("reader"),
    devices: await call({ path: "/devices", headers: phone }),
    "no such run": await call({ path: missingRun, headers: phone }),
    run: await post("phone", formIn(phoneHome, STOP_SHOP)),
    "a form that starts nothing": await post("phone", wrongInit(phoneHome)),
  };
  const otherPages = {
    home: localHome,
    devices: await call({ path: "/devices", headers: local }),
    "no such run": await call({ path: missingRun, headers: local }),
    run: await postLocal(formIn(localHome, STOP_SHOP)),
    "a form that starts nothing": await postLocal(wrongInit(localHome)),
    "without the launch cookie": await call({ headers: { host: local.host } }),
    "another address": await call({ headers: { host: "evil.example" } }),
  };
  const assertLinks = (pages: Record<string, Answer>, count: number) => {
    for (const [what, { headers, body }] of Object.entries(pages)) {
      assert.match(String(headers["content-type"]), /text\/html/, what);
      assert.match(body, /<\/html>$/, what);
      assert.equal(body.split(`<link rel="manifest" href="${manifestAddress()}">`).length - 1, count, what);
    }
  };
  assertLinks(remotePages, 1);
  assertLinks(otherPages, 0);
  for (const [what, { body }] of Object.entries(otherPages)) assert.doesNotMatch(body, /rel="(manifest|icon)"/, what);
});
