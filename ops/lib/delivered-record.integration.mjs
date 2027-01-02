// Integration (ROL-S9: ROL-R4): the host's readers of the director's state, on a state copy that holds delivered records,
// and nbs correct's script on a director's folder that holds one.
// Prerequisites: git, bash, base64. Changes nothing outside the scratch folder.
// Run: node --test ops/lib/delivered-record.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run as runReport } from "./commands/report.ts";
import { correctionWritten, writeCorrectionScript } from "./correct-plan.mjs";
import { workspacePaths } from "./layout.mjs";
import { prepareReview } from "./review-io.mjs";
import { readVmWork } from "./state-copy-io.ts";

let scratch;
let config;
let count = 0;
before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-delivered-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "nbs", projects: Array.from({ length: 16 }, (_, i) => ({ name: `d${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

const [A, B, C] = ["a", "b", "c"].map((digit) => digit.repeat(40));
const ended = (endedAt) => [{ startedAt: "2026-12-08T07:00:00.000Z", endedAt, result: "done" }];
const task = (id, fields = {}) => ({ id, branch: `feat/${id}`, state: "done", tip: A, base: "main", attempts: ended("2026-12-08T08:00:00.000Z"), ...fields });
const record = (id, fields = {}) => ({ id, branch: `feat/${id}`, tip: A, base: "main", pushedAt: "2026-12-08T08:00:00.000Z", ...fields });

// One date for every file: tasks that started together are listed by their files' dates, which two worlds must share.
const COPIED = new Date("2026-12-08T11:00:00Z");

/** A project whose state copy holds these files of tasks/ and delivered/, by id. */
const world = ({ tasks = {}, delivered = null }) => {
  const project = `d${count++}`;
  const { state, staging } = workspacePaths(config, project);
  const put = (folder, files) => {
    mkdirSync(join(state, folder), { recursive: true });
    for (const [id, value] of Object.entries(files)) {
      const path = join(state, folder, `${id}.json`);
      writeFileSync(path, JSON.stringify(value));
      utimesSync(path, COPIED, COPIED);
    }
  };
  put("tasks", tasks);
  if (delivered !== null) put("delivered", delivered);
  return { project, state, staging };
};
const reportOf = ({ project }) => {
  const result = prepareReview(config, project, { dryRun: false, now: "2026-12-08T12:00:00Z", reportsDir: join(scratch, "reports"), say: () => {} });
  assert.equal(result.ok, true, result.error);
  return readFileSync(result.report, "utf8").replaceAll(project, "PROJECT");
};
const timesOf = async ({ project }) => {
  const said = [];
  const commandLine = { command: "report", action: "times", target: project, since: null, json: true };
  assert.equal(await runReport({ config, commandLine, say: (line) => said.push(line), complain: (line) => said.push(line), hostName: "box", dryRun: false }), 0);
  return said.join("\n").replaceAll(project, "PROJECT");
};
const outputsOf = async (w, branches) => [reportOf(w), await timesOf(w), readVmWork(config, w.project, branches)];

const LIFE = {
  reviewTime: "about 10 minutes",
  notFollowing: { base: "main", reason: "conflict in app.txt", question: "Which label?" },
  upkeep: { state: "due" },
  corrections: [{ file: "20261208T090000Z-cart.md", receivedAt: "2026-12-08T09:00:00Z", endedAt: "2026-12-08T09:30:00Z", result: "done", summary: "renamed", tip: B }],
};

test("ROL-R4: the same fields in the record or in the task file give the same report, times and work in the VM", async () => {
  const branches = ["feat/cart", "feat/pay"];
  const pay = task("pay", { state: "blocked", question: "Which provider?" });
  const inTask = await outputsOf(world({ tasks: { cart: task("cart", LIFE), pay } }), branches);
  const empty = await outputsOf(world({ tasks: { cart: task("cart", LIFE), pay }, delivered: {} }), branches);
  const inRecord = await outputsOf(world({ tasks: { cart: { ...task("cart"), tip: C, base: "feat/gone" }, pay }, delivered: { cart: record("cart", LIFE) } }), branches);
  assert.match(inTask[0], /renamed \(tip bbbbbbbbbbbb\)/);
  assert.match(inTask[0], /can't follow main: conflict in app\.txt/);
  assert.match(inTask[0], /about 10 minutes/);
  assert.equal(inTask[2].vmWork.get("feat/cart").length, 2);
  assert.deepEqual(empty, inTask);
  assert.deepEqual(inRecord, inTask);
});

test("ROL-R4, REV-R4: after a correction the review order follows the record's push time", () => {
  const tasks = { cart: task("cart"), pay: task("pay", { attempts: ended("2026-12-08T09:00:00.000Z") }) };
  const order = (w) => {
    const text = reportOf(w);
    const waiting = text.slice(text.indexOf("## Waiting for review"), text.indexOf("## To settle"));
    return ["cart", "pay"].sort((a, b) => waiting.indexOf(`feat/${a}`) - waiting.indexOf(`feat/${b}`));
  };
  assert.deepEqual(order(world({ tasks })), ["cart", "pay"]);
  assert.deepEqual(order(world({ tasks, delivered: { cart: record("cart", { pushedAt: "2026-12-08T10:00:00.000Z" }) } })), ["pay", "cart"]);
});

test("ROL-R4, REV-R7: a blocked correction's question waits for the user; a long review time or question names the record", () => {
  const long = "x".repeat(400);
  const text = reportOf(
    world({
      tasks: { cart: task("cart"), pay: task("pay"), old: task("old", { reviewTime: long }), key: task("key", { state: "blocked", question: `Which key? ${long}` }) },
      delivered: { cart: record("cart", { corrections: [{ file: "20261208T090000Z-cart.md", result: "blocked", question: `Which label? ${long}` }] }), pay: record("pay", { reviewTime: long }), key: record("key") },
    }),
  );
  assert.match(text, /feat\/cart: Which label\? x+ …[^\n]*delivered\/cart\.json/);
  assert.match(text, /cut: the whole in delivered\/pay\.json/);
  assert.match(text, /cut: the whole in tasks\/old\.json/);
  // Until ROL-S12 a correction is an attempt of its task: blocked, its question is in the task file.
  assert.match(text, /feat\/key: Which key\? x+ …[^\n]*tasks\/key\.json/);
});

test("ROL-R4, SND-R9: a branch retired in its record has no work left in the VM", () => {
  const upkeep = { state: "due" };
  const w = world({ tasks: { cart: task("cart", { upkeep }) }, delivered: { cart: record("cart", { merged: "2026-12-08T10:00:00.000Z", upkeep }) } });
  assert.deepEqual(readVmWork(config, w.project, ["feat/cart"]), { vmWork: new Map(), tasksUnread: false });
});

test("ROL-R4, REV-R4: a branch is merged when main has the record's tip", () => {
  const w = world({ tasks: { cart: task("cart") }, delivered: {} });
  const git = (...args) => {
    const done = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { encoding: "utf8" });
    assert.equal(done.status, 0, done.stderr);
    return done.stdout.trim();
  };
  const seed = join(scratch, "seed");
  git("init", "-q", "-b", "main", seed);
  git("-C", seed, "commit", "-q", "--allow-empty", "-m", "chore: first");
  git("clone", "-q", "--bare", seed, w.staging);
  assert.match(reportOf(w), /Waiting for review \(1\)/);
  writeFileSync(join(w.state, "delivered", "cart.json"), JSON.stringify(record("cart", { tip: git("-C", seed, "rev-parse", "HEAD") })));
  assert.doesNotMatch(reportOf(w), /feat\/cart/);
});

test("ROL-R4, REV-R8: a record that can't be read is said, and its task file is read alone", () => {
  const w = world({ tasks: { cart: task("cart", { reviewTime: "from the task file" }) }, delivered: {} });
  const path = join(w.state, "delivered", "cart.json");
  const cases = [
    [() => writeFileSync(path, "{"), /delivered\/cart\.json not read: .*not JSON/],
    [() => writeFileSync(path, JSON.stringify(record("pay"))), /delivered\/cart\.json not read: its id is not its file's name/],
    [() => writeFileSync(path, " ".repeat(64 * 1024 + 1)), /delivered\/cart\.json not read: over 64 KiB/],
    [() => symlinkSync("../tasks/cart.json", path), /delivered\/cart\.json not read: a link/],
  ];
  for (const [put, said] of cases) {
    rmSync(path, { force: true });
    put();
    const text = reportOf(w);
    assert.match(text, said);
    assert.match(text, /from the task file/);
    assert.equal(readVmWork(config, w.project, ["feat/cart"]).tasksUnread, true);
  }
});

test("ROL-R4, REV-R8: a record or a task file nested too deep to be written again is noted; nothing fails", async () => {
  const deep = (value) => JSON.stringify(value).replace('"DEEP"', () => "[".repeat(30_000) + "]".repeat(30_000));
  for (const [inTask, inRecord] of [[{}, { stack: "DEEP" }], [{ other: "DEEP" }, {}]]) {
    const w = world({ tasks: { cart: {} }, delivered: { cart: {} } });
    writeFileSync(join(w.state, "tasks", "cart.json"), deep(task("cart", { reviewTime: "from the task file", ...inTask })));
    writeFileSync(join(w.state, "delivered", "cart.json"), deep(record("cart", inRecord)));
    const text = reportOf(w);
    assert.match(text, /delivered\/cart\.json not read: it or its task file is nested too deep; tasks\/cart\.json read alone/);
    assert.match(text, /from the task file/);
    assert.match(await timesOf(w), /"id": "cart"/);
    assert.equal(readVmWork(config, w.project, ["feat/cart"]).tasksUnread, true);
  }
});

test("ROL-R4, FLW-D20: a correction listed once is not listed again after its record couldn't be read for a while", () => {
  const w = world({ tasks: { cart: task("cart") }, delivered: { cart: record("cart", LIFE) } });
  const path = join(w.state, "delivered", "cart.json");
  const whole = readFileSync(path, "utf8");
  assert.match(reportOf(w), /Corrections since the last report \(1\)/);
  writeFileSync(path, "{");
  reportOf(w);
  writeFileSync(path, whole);
  assert.doesNotMatch(reportOf(w), /Corrections since the last report/);
});

test("ROL-R4, REV-R8: a list cut at 20 entries names delivered/ too, once a record was read", () => {
  const blocked = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`b${i}`, task(`b${i}`, { state: "blocked", question: "Which?", notFollowing: { base: "main" } })]));
  const waiting = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`w${i}`, task(`w${i}`)]));
  const cuts = (delivered) => [...reportOf(world({ tasks: { ...blocked, ...waiting }, delivered })).matchAll(/^- … \+\d+ more: see (.*)$/gm)].map(([, where]) => where);
  assert.deepEqual(cuts({}), ["tasks/ and reviews/ in the hourly copy", "tasks/, reviews/, suggestions.md and status.json in the hourly copy", "tasks/ in the hourly copy"]);
  assert.deepEqual(cuts({ w0: record("w0") }), ["tasks/, delivered/ and reviews/ in the hourly copy", "tasks/, delivered/, reviews/, suggestions.md and status.json in the hourly copy", "tasks/ and delivered/ in the hourly copy"]);
});

test("ROL-R4, REV-R8: past 500 task files, one whose record changed lately is among those read", () => {
  const ids = Array.from({ length: 501 }, (_, i) => `a${String(i).padStart(3, "0")}`);
  const tasks = Object.fromEntries(ids.map((id) => [id, task(id, { state: "waiting", tip: undefined })]));
  const w = world({ tasks: { ...tasks, a000: task("a000") }, delivered: { a000: record("a000", { reviewTime: "the oldest, corrected" }) } });
  ids.forEach((id, i) => utimesSync(join(w.state, "tasks", `${id}.json`), 1_700_000_000 + i, 1_700_000_000 + i));
  const text = reportOf(w);
  assert.match(text, /the oldest, corrected/);
  assert.match(text, /1 older task files not read.*tasks\/a001\.json/);
});

// nbs correct reads the director's folder itself, in the VM.
const NAME = "20261215T100203Z-login.md";
const correct = (files) => {
  const home = mkdtempSync(join(scratch, "home-"));
  const folder = join(home, "director", "shop");
  for (const [path, value] of Object.entries(files)) {
    mkdirSync(join(folder, path, ".."), { recursive: true });
    writeFileSync(join(folder, path), typeof value === "string" ? value : JSON.stringify(value, null, 2));
  }
  // A login shell may print before the script, and redefine what it prints with.
  writeFileSync(join(home, ".bash_profile"), "echo welcome\nprintf() { echo hijacked; }\ncat() { echo hijacked; }\n");
  const script = writeCorrectionScript("shop", { id: "login", name: NAME, bytes: Buffer.from("Rename it.\n") }, folder);
  const result = spawnSync("bash", ["-lic", script], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home } });
  assert.equal(result.status, 0, result.stderr);
  return correctionWritten(NAME, "login", result.stdout);
};
const WRITTEN = `correction written: corrections/${NAME} for login`;

test("ROL-R4, FLW-R7: nbs correct sees in the record that a task is merged, or what its blocked correction asks", () => {
  const login = task("login");
  const withRecord = (fields) => correct({ "tasks/login.json": login, "delivered/login.json": record("login", fields) });
  assert.equal(correct({ "tasks/login.json": login }), `${WRITTEN} (done): the director runs it at its next step`);
  assert.equal(withRecord({}), `${WRITTEN} (done): the director runs it at its next step`);
  assert.equal(withRecord({ merged: "2026-12-15T09:00:00.000Z" }), `${WRITTEN}: login is merged: the correction is new work on a new branch`);
  assert.equal(withRecord({ corrections: [{ file: "20261214T100203Z-login.md", result: "blocked", question: "Which label?" }] }), `${WRITTEN} (blocked): it answers: Which label?`);
});

test("ROL-R4, FLW-R7: a record nbs correct can't read leaves the state unknown, never taken from the task file alone", () => {
  for (const broken of ["{", "", record("other")]) assert.equal(correct({ "tasks/login.json": task("login"), "delivered/login.json": broken }), `${WRITTEN} (state unknown): the director reads it at its next step`);
});
