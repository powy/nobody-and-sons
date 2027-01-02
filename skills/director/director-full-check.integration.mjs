// Integration (CHK-D6): `nbs-director full-check` against a scratch home: a project's checkout, a worktree of it, the
// director's folder with its settings. Run through the launcher, as a session does.
// Prerequisite: node, git, bash and sh. Run: node --test skills/director/director-full-check.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reusablePassTime } from "./lib/check-passes.mjs";
import { readRuns, startRun } from "./lib/check-runs.mjs";

const launcher = new URL("nbs-director", import.meta.url).pathname;
const helper = new URL("director-full-check.mjs", import.meta.url).pathname;
const scratch = mkdtempSync(join(tmpdir(), "nbs-session-check-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("DIRECTOR_") && key !== "COMPOSE_PROJECT_NAME"));
const gitEnv = { ...cleanEnv, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t.invalid" };

const git = (cwd, ...args) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnv });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};

/** A home: ~/shop with one commit, ~/director/shop with these settings. */
const makeHome = (name, settings) => {
  const home = join(scratch, name);
  const shop = join(home, "shop");
  mkdirSync(shop, { recursive: true });
  mkdirSync(join(home, "director", "shop"), { recursive: true });
  mkdirSync(join(home, "tmp"));
  git(shop, "init", "-q", "-b", "main");
  writeFileSync(join(shop, "README.md"), "shop\n");
  git(shop, "add", ".");
  git(shop, "commit", "-qm", "init");
  writeFileSync(join(home, "director", "shop", "settings.json"), JSON.stringify(settings));
  return { home, shop, passes: join(home, "director", "shop", "check-passes") };
};
const envOf = (home) => ({ ...gitEnv, HOME: home, TMPDIR: join(home, "tmp"), NBS_NODE: process.execPath, NBS_DIRECTOR_FULL_CHECK: helper, DIRECTOR_TASK: "a" });
const run = (home, cwd, args = []) => spawnSync("bash", [launcher, "full-check", ...args], { cwd, encoding: "utf8", env: envOf(home), timeout: 60_000 });
const waitFor = (condition, what) => {
  for (let index = 0; index < 100; index += 1) {
    if (condition()) return;
    spawnSync("sleep", ["0.1"]);
  }
  assert.fail(`timed out waiting for ${what}`);
};

test("CHK-R4, CHK-D6: run in a worktree, the project's command runs in a clean copy of HEAD, and its pass is recorded for that commit", () => {
  const command = 'test ! -e leftover.txt && test -f work.txt && test -z "$DIRECTOR_TASK" && pwd > "$HOME/copy-path" && echo suite: 3 passing';
  const { home, shop, passes } = makeHome("pass", { fullCheckCommand: command });
  const worktree = join(home, "shop-tasks", "a");
  git(shop, "worktree", "add", "-q", "-b", "feat/a", worktree);
  writeFileSync(join(worktree, "work.txt"), "a\n");
  git(worktree, "add", ".");
  git(worktree, "commit", "-qm", "feat: a");
  writeFileSync(join(worktree, "leftover.txt"), "uncommitted\n");
  const result = run(home, worktree);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /suite: 3 passing/, "the session sees the check's output");
  assert.match(result.stderr, /uncommitted changes/, "said: they are not in what was checked");
  const commit = git(worktree, "rev-parse", "HEAD");
  assert.deepEqual(readdirSync(passes), [`${commit}.json`]);
  const recorded = readFileSync(join(passes, `${commit}.json`), "utf8");
  assert.notEqual(reusablePassTime(recorded, { commit, command, now: new Date() }), null);
  assert.ok(Number.isInteger(JSON.parse(recorded).seconds), "how long it took");
  const copy = readFileSync(join(home, "copy-path"), "utf8").trim();
  assert.notEqual(copy, worktree);
  assert.equal(existsSync(copy), false, "the copy is removed");
  assert.equal(git(shop, "worktree", "list").split("\n").length, 2, "its record is pruned");
});

test("CHK-R5, CHK-D6: a failing check records nothing and gives the command's own exit status", () => {
  for (const code of [1, 75]) {
    const { home, shop, passes } = makeHome(`fail-${code}`, { fullCheckCommand: `echo broken; exit ${code}` });
    const result = run(home, shop);
    assert.equal(result.status, code);
    assert.match(result.stdout, /broken/);
    assert.equal(existsSync(passes), false);
    assert.deepEqual(readdirSync(join(home, "tmp")), [], "the copy is removed");
  }
});

test("CHK-D6: a commit that passed, then fails, has no pass left", () => {
  const { home, shop, passes } = makeHome("then-fails", { fullCheckCommand: 'test ! -e "$HOME/broken"' });
  assert.equal(run(home, shop).status, 0);
  assert.equal(readdirSync(passes).length, 1);
  writeFileSync(join(home, "broken"), "");
  assert.equal(run(home, shop).status, 1);
  assert.deepEqual(readdirSync(passes), []);
});

test("CHK-D6: without the test overrides, the launcher runs the image's Node and the installed helper", () => {
  const line = readFileSync(launcher, "utf8").split("\n").find((each) => each.includes("NBS_DIRECTOR_FULL_CHECK")) ?? "";
  for (const path of ["${NBS_NODE:-/opt/nbs/node/bin/node}", "${NBS_DIRECTOR_FULL_CHECK:-$HOME/.claude/skills/director/director-full-check.mjs}"]) assert.ok(line.includes(path), path);
});

test("CHK-D6: a second run in the same checkout is refused while one goes on, which keeps its copy and its pass; a dead run's lock is taken over", async () => {
  const { home, shop, passes } = makeHome("overlap", { fullCheckCommand: 'touch "$HOME/started"; while [ ! -f "$HOME/go" ]; do sleep 0.1; done; test -f README.md' });
  const first = spawn("bash", [launcher, "full-check"], { cwd: shop, env: envOf(home), stdio: "ignore" });
  const ended = once(first, "exit");
  try {
    waitFor(() => existsSync(join(home, "started")), "the first run");
    // Were it not refused, the second run would end at once too, once told to go: it gets a time limit instead.
    const second = spawnSync("bash", [launcher, "full-check"], { cwd: shop, encoding: "utf8", env: envOf(home), timeout: 5_000 });
    assert.equal(second.status, 2, second.stderr);
    assert.match(second.stderr, /already runs here \(pid \d+\)/);
    assert.equal(existsSync(passes), false);
  } finally {
    writeFileSync(join(home, "go"), "");
  }
  assert.deepEqual(await ended, [0, null]);
  assert.equal(readdirSync(passes).length, 1);
  assert.deepEqual(readdirSync(join(home, "tmp")), [], "neither the copy nor the lock is left");
  // The lock of a run killed: its process is gone, or its pid is another's now.
  rmSync(join(home, "go"));
  rmSync(join(home, "started"));
  const killed = spawn("bash", [launcher, "full-check"], { cwd: shop, env: envOf(home), stdio: "ignore", detached: true });
  const gone = once(killed, "exit");
  waitFor(() => existsSync(join(home, "started")), "the run to kill");
  process.kill(-killed.pid, "SIGKILL");
  await gone;
  assert.notDeepEqual(readdirSync(join(home, "tmp")), [], "it left its lock and copy");
  writeFileSync(join(home, "go"), "");
  assert.equal(run(home, shop).status, 0);
  assert.deepEqual(readdirSync(join(home, "tmp")), []);
});

test("CHK-D6: a run that fails leaves no pass of its commit, one recorded meanwhile from another checkout included", () => {
  const command = 'mkdir -p "$HOME/director/shop/check-passes"; echo "{}" > "$HOME/director/shop/check-passes/$(git rev-parse HEAD).json"; exit 1';
  const { home, shop, passes } = makeHome("meanwhile", { fullCheckCommand: command });
  assert.equal(run(home, shop).status, 1);
  assert.deepEqual(readdirSync(passes), []);
});

test("CHK-D6: a time limit that is no whole number of milliseconds still runs the check", () => {
  const { home, shop, passes } = makeHome("fraction", { taskHours: 1.1, fullCheckCommand: "true" });
  const result = run(home, shop);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readdirSync(passes).length, 1);
});

test("CHK-D6: a check cut off by its time limit is no pass, even when the command then exits 0", () => {
  const { home, shop, passes } = makeHome("cut-off", { taskHours: 0.0003, fullCheckCommand: "trap 'exit 0' TERM; while :; do sleep 0.1; done" });
  const result = run(home, shop);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /cut off/);
  assert.equal(existsSync(passes), false);
});

test("CHK-D6: a copy no longer at the commit when the command ends records nothing", () => {
  const { home, shop, passes } = makeHome("moved", { fullCheckCommand: "git commit -q --allow-empty -m moved" });
  const result = run(home, shop);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not recorded/);
  assert.equal(existsSync(passes), false);
});

test("CHK-R3, CHK-D6: no command set, invalid settings, a folder of no project, an argument: said, exit 2, nothing recorded", () => {
  const unset = makeHome("unset", {});
  const wrong = makeHome("wrong", { fullCheckCommand: "" });
  const stray = makeHome("stray", { fullCheckCommand: "true" });
  rmSync(join(stray.home, "director"), { recursive: true });
  const outside = makeHome("outside", { fullCheckCommand: "true" });
  const extra = makeHome("extra", { fullCheckCommand: "true" });
  for (const [result, why] of [
    [run(unset.home, unset.shop), /fullCheckCommand is not set/],
    [run(wrong.home, wrong.shop), /fullCheckCommand must be/],
    [run(stray.home, stray.shop), /no director's folder/],
    [run(outside.home, outside.home), /not a git/],
    [run(extra.home, extra.shop, ["shop"]), /usage: nbs-director full-check/],
  ]) {
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, why);
  }
  for (const each of [unset, wrong, outside, extra]) assert.equal(existsSync(each.passes), false);
});

test("DIR-R16: with several builders asked, the check has its own Compose project and its run is noted; failing beside another, it says to run it again first", () => {
  const { home, shop } = makeHome("beside", { maxConcurrentTasks: 2, fullCheckCommand: 'echo "compose=[$COMPOSE_PROJECT_NAME]"; exit 1' });
  const folder = join(home, "director", "shop");
  const alone = run(home, shop);
  assert.match(alone.stdout, /compose=\[[a-z0-9][a-z0-9_-]*\]/);
  assert.doesNotMatch(alone.stderr, /ran beside/);
  const end = startRun(folder, { commit: "b".repeat(40), command: "x" });
  assert.match(run(home, shop).stderr, /another full check ran beside this one: once it has ended, run it again on this commit/);
  end("pass");
  assert.deepEqual(readRuns(folder).map((one) => one.result).sort(), ["fail", "fail", "pass"]);
});

test("CHK-D13: on a task's branch of documents only, the light check is run and recorded; the full one on code, or when the base isn't known", () => {
  const commands = { checkCommand: "echo light ran", fullCheckCommand: "echo full ran" };
  const { home, shop, passes } = makeHome("documents", commands);
  git(shop, "update-ref", "refs/remotes/origin/main", "HEAD");
  const commitFile = (file) => {
    mkdirSync(join(shop, file, ".."), { recursive: true });
    writeFileSync(join(shop, file), "x\n");
    git(shop, "add", ".");
    git(shop, "commit", "-qm", `docs: ${file}`);
  };
  /** Which check ran, and was recorded, at HEAD. */
  const ran = () => {
    const result = run(home, shop);
    assert.equal(result.status, 0, result.stderr);
    const commit = git(shop, "rev-parse", "HEAD");
    const pass = readFileSync(join(passes, `${commit}.json`), "utf8");
    const [light, full] = [commands.checkCommand, commands.fullCheckCommand].map((command) => reusablePassTime(pass, { commit, command, now: new Date() }) !== null);
    assert.deepEqual([/^light ran$/m.test(result.stdout), /^full ran$/m.test(result.stdout)], [light, full]);
    return light ? "light" : "full";
  };
  commitFile("docs/guide.html");
  assert.equal(ran(), "full", "no task file: the base isn't known");
  mkdirSync(join(home, "director", "shop", "tasks"));
  writeFileSync(join(home, "director", "shop", "tasks", "a.json"), JSON.stringify({ id: "a", base: "main" }));
  assert.equal(ran(), "light");
  commitFile("src/cart.js");
  assert.equal(ran(), "full");
});

test("CHK-D13: a base that git doesn't know gives documents the full check; a light check cut off is called so", () => {
  const { home, shop } = makeHome("documents-base", { checkCommand: "trap 'exit 0' TERM; while :; do sleep 0.1; done", fullCheckCommand: "echo full ran", taskHours: 0.0003 });
  git(shop, "update-ref", "refs/remotes/origin/main", "HEAD");
  mkdirSync(join(shop, "docs"));
  writeFileSync(join(shop, "docs", "guide.md"), "x\n");
  git(shop, "add", ".");
  git(shop, "commit", "-qm", "docs: a guide");
  const tasks = join(home, "director", "shop", "tasks");
  mkdirSync(tasks);
  const onBase = (base) => {
    writeFileSync(join(tasks, "a.json"), JSON.stringify({ id: "a", base }));
    return run(home, shop);
  };
  assert.match(onBase("feat/gone").stdout, /^full ran$/m);
  const cut = onBase("main");
  assert.equal(cut.status, 1);
  assert.match(cut.stderr, /the light check was cut off/);
});

test("DIR-R16: a full check killed before its end is no run beside the next ones", async () => {
  const { home, shop } = makeHome("killed", { maxConcurrentTasks: 2, fullCheckCommand: "exit 1" });
  const folder = join(home, "director", "shop");
  const script = `import { startRun } from ${JSON.stringify(new URL("lib/check-runs.mjs", import.meta.url).href)};
startRun(${JSON.stringify(folder)}, { commit: "b".repeat(40), command: "x" });
console.log("started");
setInterval(() => {}, 1000);`;
  const killed = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  const gone = once(killed, "exit");
  await once(killed.stdout, "data");
  const whileItRuns = readRuns(folder).length;
  killed.kill("SIGKILL");
  await gone;
  assert.equal(whileItRuns, 1);
  assert.deepEqual(readRuns(folder), []);
  assert.doesNotMatch(run(home, shop).stderr, /ran beside/);
});
