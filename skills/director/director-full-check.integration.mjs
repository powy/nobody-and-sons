// Integration (CHK-D6): `nbs-director full-check` against a scratch home: a project's checkout, a worktree of it, the
// director's folder with its settings. Run through the launcher, as a session does.
// Prerequisite: node, git, bash and sh. Run: node --test skills/director/director-full-check.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reusablePassTime } from "./lib/check-passes.mjs";

const launcher = new URL("nbs-director", import.meta.url).pathname;
const helper = new URL("director-full-check.mjs", import.meta.url).pathname;
const scratch = mkdtempSync(join(tmpdir(), "nbs-session-check-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("DIRECTOR_")));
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
const run = (home, cwd, args = []) =>
  spawnSync("bash", [launcher, "full-check", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...gitEnv, HOME: home, TMPDIR: join(home, "tmp"), NBS_NODE: process.execPath, NBS_DIRECTOR_FULL_CHECK: helper, DIRECTOR_TASK: "a" },
    timeout: 60_000,
  });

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
  const text = readFileSync(launcher, "utf8");
  assert.ok(text.includes("${NBS_DIRECTOR_FULL_CHECK:-$HOME/.claude/skills/director/director-full-check.mjs}"));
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
