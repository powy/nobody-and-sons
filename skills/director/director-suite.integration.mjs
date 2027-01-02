// Integration (CHK-D12): `nbs-director suite`, the request for a project's big tests, through the launcher as from the host,
// on a scratch home: a project cloned from its mailbox, and its director's folder.
// Prerequisite: node, bash and git. Run: node --test skills/director/director-suite.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSuiteRequest, SUITE_REQUEST } from "./lib/suite-request.mjs";

const at = (name) => new URL(name, import.meta.url).pathname;
const scratch = mkdtempSync(join(tmpdir(), "nbs-suite-request-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd, ...args) => {
  const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};
const put = (path, value) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
};

/** A home with feat/a, feat/b on it, and feat/z on main, all delivered with their full check's pass; `suites`: id → its big tests' state. */
const makeHome = (name, { settings = { suiteCommand: "npm run big" }, suites = {}, tasks = {} } = {}) => {
  const home = join(scratch, name);
  const [mailbox, checkout, folder] = [join(home, "shop.git"), join(home, "shop"), join(home, "director", "shop")];
  mkdirSync(home, { recursive: true });
  git(home, "init", "-q", "--bare", "-b", "main", mailbox);
  git(home, "clone", "-q", mailbox, checkout);
  const commit = (branch, from) => {
    git(checkout, "switch", "-q", ...(from === undefined ? ["--orphan", branch] : ["-c", branch, from]));
    put(join(checkout, `${branch.replace("/", "-")}.txt`), branch);
    git(checkout, "add", "-A");
    git(checkout, "commit", "-q", "-m", `feat: ${branch}`);
    git(checkout, "push", "-q", "origin", branch);
    return git(checkout, "rev-parse", "HEAD");
  };
  commit("main");
  put(join(folder, "settings.json"), typeof settings === "string" ? settings : { fullCheckCommand: "true", ...settings });
  const bases = { a: "main", b: "feat/a", z: "main" };
  Object.entries(bases).forEach(([id, base], index) => {
    const branch = `feat/${id}`;
    const tip = commit(branch, base);
    put(join(folder, "tasks", `${id}.json`), { id, branch, base, tip, workTip: tip, state: "done", attempts: [{ startedAt: `2027-01-02T10:0${index}:00.000Z` }], ...tasks[id] });
    put(join(folder, "checks", "feat", `${id}.json`), { sha: tip, level: "full", result: "pass" });
    if (suites[id]) put(join(folder, "suites", "feat", `${id}.json`), { sha: tip, state: suites[id], at: "2027-01-02T11:00:00.000Z" });
  });
  const requests = () => readdirSync(folder).filter((file) => file.startsWith(SUITE_REQUEST)).map((file) => parseSuiteRequest(readFileSync(join(folder, file), "utf8"), new Date()));
  const ask = (...args) =>
    spawnSync("bash", [at("nbs-director"), "suite", ...args], { encoding: "utf8", env: { ...process.env, HOME: home, NBS_NODE: process.execPath, NBS_DIRECTOR_SUITE: at("director-suite.mjs") } });
  return { ask, requests, checkout };
};
const lastLine = ({ stdout }) => stdout.trimEnd().split("\n").at(-1);

test("CHK-D12: without a branch, the request is for every stack, and what will run is printed: each stack that lacks a pass", () => {
  const { ask, requests } = makeHome("every", { suites: { z: "passed" } });
  const result = ask("shop");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /npm run big/);
  assert.match(result.stdout, /^feat\/b, for its stack \(feat\/a, feat\/b\)$/m);
  assert.doesNotMatch(result.stdout, /feat\/z/);
  assert.equal(lastLine(result), "big tests asked");
  const [request, ...others] = requests();
  assert.deepEqual([request.branch, others], [undefined, []]);
  assert.ok(Math.abs(Date.parse(request.at) - Date.now()) < 60_000);
});

test("CHK-D12: with a branch, the request names it, and its stack up to it is printed; asked twice, two requests", () => {
  const { ask, requests } = makeHome("branch");
  const result = ask("shop", "feat/a");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^feat\/a$/m);
  assert.doesNotMatch(result.stdout, /feat\/[bz]/);
  assert.equal(ask("shop", "feat/a").status, 0);
  assert.deepEqual(requests().map(({ branch }) => branch), ["feat/a", "feat/a"]);
});

test("CHK-D12: --dry-run prints the same stacks and writes nothing, with or without a branch", () => {
  const { ask, requests } = makeHome("dry");
  const every = ask("shop", "--dry-run");
  assert.equal(every.status, 0, every.stderr);
  for (const line of [/^feat\/b, for its stack \(feat\/a, feat\/b\)$/m, /^feat\/z$/m]) assert.match(every.stdout, line);
  assert.equal(lastLine(every), "big tests planned");
  assert.equal(lastLine(ask("shop", "feat/b", "--dry-run")), "big tests planned");
  assert.deepEqual(requests(), []);
});

test("CHK-D12: when everything asked for has its pass, it is said and nothing is asked", () => {
  const { ask, requests } = makeHome("passed", { suites: { b: "passed", z: "passed" } });
  for (const args of [["shop"], ["shop", "feat/b"]]) {
    const result = ask(...args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(lastLine(result), "big tests: nothing to run");
  }
  assert.deepEqual(requests(), []);
});

test("CHK-D12: a branch whose correction runs is asked for all the same, and it is said that it waits", () => {
  const { ask, requests } = makeHome("correcting", { tasks: { z: { state: "running" } } });
  const result = ask("shop", "feat/z");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^feat\/z: waits/m);
  assert.equal(requests().length, 1);
});

test("CHK-D12: a request for every stack counts a delivered branch whose correction runs", () => {
  const { ask, requests } = makeHome("correcting-every", { suites: { b: "passed" }, tasks: { z: { state: "running" } } });
  const result = ask("shop");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^feat\/z: waits/m);
  assert.equal(lastLine(result), "big tests asked");
  assert.equal(requests().length, 1);
});

test("CHK-D12: a checkout whose branches can't be read is refused, never taken for nothing to run", () => {
  const { ask, requests, checkout } = makeHome("unread");
  rmSync(checkout, { recursive: true });
  for (const args of [["shop"], ["shop", "feat/a"]]) {
    const result = ask(...args);
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /can't be read/);
  }
  assert.deepEqual(requests(), []);
});

test("CHK-D12: refused, nothing written: no suiteCommand (how to set one is said), a branch the director doesn't know or didn't deliver, settings it can't read, an unknown project", () => {
  for (const [name, options, args, why] of [
    ["unset", { settings: {} }, ["shop"], /"suiteCommand": "<.*>".*settings\.json/],
    ["unknown", {}, ["shop", "feat/nope"], /feat\/nope.*no task/],
    ["undelivered", { tasks: { z: { state: "running", tip: undefined } } }, ["shop", "feat/z"], /not delivered yet/],
    ["retired", { tasks: { z: { merged: "2027-01-02T10:00:00.000Z" } } }, ["shop", "feat/z"], /merged/],
    ["blocked", { tasks: { z: { state: "blocked" } } }, ["shop", "feat/z"], /blocked/],
    ["broken", { settings: "{ half" }, ["shop"], /not valid JSON/],
    ["other", {}, ["cart"], /no director's folder/],
    ["usage", {}, ["shop", "feat/a", "feat/b"], /usage/],
  ]) {
    const { ask, requests } = makeHome(name, options);
    const result = ask(...args);
    assert.equal(result.status, 2, `${name}: ${result.stdout}`);
    assert.match(result.stderr, why, name);
    assert.deepEqual(requests(), [], name);
  }
});
