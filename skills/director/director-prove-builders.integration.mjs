// Integration (DIR-R16): `nbs-director prove-builders`, the request for a builders' proof, director-checks-at-once,
// which runs the checks of a proof for the loop, and the notes of the full checks' runs (DIR-D25), against a scratch
// home. The request goes through the launcher, as from the host.
// Prerequisite: node, bash and sh. Run: node --test skills/director/director-prove-builders.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readRuns, startRun } from "./lib/check-runs.mjs";

const at = (name) => new URL(name, import.meta.url).pathname;
const scratch = mkdtempSync(join(tmpdir(), "nbs-prove-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const makeHome = (name, settings) => {
  const home = join(scratch, name);
  const folder = join(home, "director", "shop");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "settings.json"), typeof settings === "string" ? settings : JSON.stringify(settings));
  return { home, request: join(folder, ".nbs-prove-builders") };
};
const ask = (home, ...args) =>
  spawnSync("bash", [at("nbs-director"), "prove-builders", ...args], { encoding: "utf8", env: { ...process.env, HOME: home, NBS_NODE: process.execPath, NBS_DIRECTOR_PROVE_BUILDERS: at("director-prove-builders.mjs") } });

test("DIR-R16: the request is written for the loop, and what will run is printed", () => {
  const { home, request } = makeHome("ask", { fullCheckCommand: "npm test", maxConcurrentTasks: 1 });
  const result = ask(home, "shop", "3");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(request, "utf8"), "3\n");
  assert.match(result.stdout, /once alone, then 3 times at the same moment.*: npm test$/m);
  assert.match(result.stdout, /maxConcurrentTasks stays 1/, "a proof never changes the setting");
  assert.match(result.stdout, /^builders proof asked: 3$/m);
});

test("DIR-R16: --dry-run prints the same and writes nothing", () => {
  const { home, request } = makeHome("dry", { fullCheckCommand: "npm test" });
  const result = ask(home, "shop", "2", "--dry-run");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /then 2 times at the same moment/);
  assert.match(result.stdout, /^builders proof planned: 2$/m);
  assert.equal(existsSync(request), false);
});

test("DIR-R16: refused, nothing written: a number out of 2 to 8, no full check, settings it can't read, an unknown project", () => {
  for (const [name, settings, args, why] of [
    ["one", { fullCheckCommand: "true" }, ["shop", "1"], /from 2 to 8/],
    ["nine", { fullCheckCommand: "true" }, ["shop", "9"], /from 2 to 8/],
    ["none", { fullCheckCommand: "true" }, ["shop"], /usage/],
    ["unset", {}, ["shop", "2"], /fullCheckCommand is not set/],
    ["broken", "{ half", ["shop", "2"], /not valid JSON/],
    ["other", { fullCheckCommand: "true" }, ["cart", "2"], /no director's folder/],
  ]) {
    const { home, request } = makeHome(name, settings);
    const result = ask(home, ...args);
    assert.equal(result.status, 2, `${name}: ${result.stdout}`);
    assert.match(result.stderr, why, name);
    assert.equal(existsSync(request), false, name);
  }
});

/** The checks of a proof run together by director-checks-at-once: its answer. */
const together = (home, commands, { timeoutMs = 20_000, groupsFd } = {}) => {
  const cwd = join(home, "copy");
  mkdirSync(cwd, { recursive: true });
  const checks = commands.map((command, index) => ({ command, cwd, log: join(home, `${index}.log`), composeProject: `proof-${index}` }));
  const result = spawnSync(process.execPath, [at("director-checks-at-once.mjs"), JSON.stringify({ checks, timeoutMs, stopFile: join(home, "stop"), groupsFd })], { encoding: "utf8", env: { ...process.env, HOME: home }, timeout: 40_000 });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
};

test("DIR-R16: each check's result, time and log, whatever the others do; the big tests are one more check beside them", () => {
  const { home } = makeHome("at-once", {});
  // Each one waits for the others' start: they meet only when run together.
  const meet = (own, status) => `touch "$HOME/started-${own}"; for i in $(seq 100); do [ $(ls "$HOME" | grep -c '^started-') -eq 3 ] && { echo "met $COMPOSE_PROJECT_NAME"; exit ${status}; }; sleep 0.1; done; exit 1`;
  const answer = together(home, [meet("a", 0), meet("b", 0), meet("suite", 75)]);
  assert.deepEqual(answer.runs.map(({ result, exit }) => [result, exit]), [["pass", 0], ["pass", 0], ["fail", 75]]);
  answer.runs.forEach(({ log, seconds }, index) => assert.ok(readFileSync(log, "utf8").includes(`met proof-${index}`) && seconds >= 0));
  assert.equal(answer.stopped, false);
  assert.ok(answer.lowestFreeMemoryBytes > 0 && answer.highestLoad >= 0);
});

test("DIR-R16: a check whose log can't be opened is a failed run; the others go on to their end", () => {
  const { home } = makeHome("no-log", {});
  mkdirSync(join(home, "0.log"));
  const { runs } = together(home, ["true", "sleep 1"]);
  assert.deepEqual(runs.map(({ result, exit }) => [result, exit]), [["fail", null], ["pass", 0]]);
});

test("DIR-R16: a check whose process group can't be told to the loop still runs to its own result", () => {
  const { home } = makeHome("no-group", {});
  // No such file descriptor in the runner.
  const { runs } = together(home, ["true"], { groupsFd: 99 });
  assert.deepEqual(runs.map(({ result, exit }) => [result, exit]), [["pass", 0]]);
});

test("DIR-R16: a run whose end can't be noted leaves no note that it still runs", () => {
  const { home } = makeHome("no-note", {});
  const end = startRun(home, { commit: "a".repeat(40), command: "true" });
  assert.equal(readRuns(home).length, 1);
  // Where writeWhole writes before its rename.
  mkdirSync(join(home, `.nbs-write-${process.pid}.tmp`));
  end("pass");
  assert.deepEqual(readRuns(home), []);
});

test("DIR-R16: a check past the time limit fails, with what it started ended; a stop ends them all", () => {
  const { home } = makeHome("cut", {});
  const late = together(home, ["true", 'sleep 30 & echo $! > "$HOME/child"; wait'], { timeoutMs: 1_000 });
  assert.deepEqual(late.runs.map((run) => run.result), ["pass", "fail"]);
  assert.equal(existsSync(`/proc/${readFileSync(join(home, "child"), "utf8").trim()}`), false);
  const startedAt = Date.now();
  const stopped = together(home, ['touch "$HOME/stop"; sleep 30', "sleep 30"]);
  assert.equal(stopped.stopped, true);
  assert.ok(Date.now() - startedAt < 20_000);
});
