// Integration (VM-R12): provision-vm's default goals.md step, run by bash on a scratch home.
// Prerequisite: bash, base64. Run: node --test ops/lib/director-goals.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultGoals, initDirectorRepoScript, writeDefaultGoalsScript } from "./director-goals.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-goals-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
// As provision-vm runs it: a login shell (bash -lic) of a scratch home.
const run = (script) => spawnSync("bash", ["-lic", script], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: scratch } });

test("VM-R12: written when missing, folder made; run again, the user's text stays", () => {
  const folder = join(scratch, "fresh", "director", "shop");
  const goals = join(folder, "goals.md");
  assert.equal(run(writeDefaultGoalsScript("shop", folder)).status, 0);
  assert.equal(readFileSync(goals, "utf8"), defaultGoals("shop"));
  assert.equal(statSync(goals).mode & 0o777, 0o600);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  writeFileSync(goals, "# mine\n");
  const again = run(writeDefaultGoalsScript("shop", folder));
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /exists/);
  assert.equal(readFileSync(goals, "utf8"), "# mine\n");
  assert.deepEqual(readdirSync(folder), ["goals.md"], "no temporary file left");
});

test("VM-R12: never written through a link, even one to nothing", () => {
  const folder = join(scratch, "linked", "director", "shop");
  mkdirSync(folder, { recursive: true });
  const target = join(scratch, "linked", "elsewhere.md");
  symlinkSync(target, join(folder, "goals.md"));
  assert.notEqual(run(writeDefaultGoalsScript("shop", folder)).status, 0);
  assert.equal(existsSync(target), false);
  assert.ok(lstatSync(join(folder, "goals.md")).isSymbolicLink(), "the link left as it was");
  // A folder by that name: never written inside it.
  const other = join(scratch, "folder", "director", "shop");
  mkdirSync(join(other, "goals.md"), { recursive: true });
  assert.notEqual(run(writeDefaultGoalsScript("shop", other)).status, 0);
  assert.deepEqual(readdirSync(join(other, "goals.md")), []);
});

// VM-R14: the director's folder becomes a git repo (no global git config here: the scratch home has none).
const git = (folder, ...args) => spawnSync("git", args, { cwd: folder, encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: scratch } });

test("VM-R14: the folder becomes a repo whose first commit holds goals.md, by the director; run again, nothing changes", () => {
  const folder = join(scratch, "repo", "director", "shop");
  assert.equal(run(writeDefaultGoalsScript("shop", folder)).status, 0);
  writeFileSync(join(folder, "progress.md"), "# progress\n");
  const first = run(initDirectorRepoScript("shop", folder));
  assert.equal(first.status, 0, first.stderr);
  const log = git(folder, "log", "--format=%an|%s").stdout.trim().split("\n");
  assert.equal(log.length, 1, log.join("\n"));
  assert.match(log[0], /^director \(nbs-shop\)\|.*VM-R14/);
  assert.deepEqual(git(folder, "ls-files").stdout.trim().split("\n").sort(), ["goals.md", "progress.md"]);
  assert.equal(git(folder, "status", "--porcelain").stdout, "", "everything committed");
  assert.equal(run(initDirectorRepoScript("shop", folder)).status, 0);
  assert.equal(git(folder, "rev-list", "--count", "HEAD").stdout.trim(), "1", "a second run makes no commit");
});

test("VM-R14: a .git already there (the user's own repo) is left as it is", () => {
  const folder = join(scratch, "theirs", "director", "shop");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "goals.md"), "# mine\n");
  assert.equal(git(folder, "init", "-q").status, 0);
  assert.equal(run(initDirectorRepoScript("shop", folder)).status, 0);
  assert.equal(git(folder, "rev-list", "--count", "--all").stdout.trim(), "0", "no commit added");
  assert.equal(git(folder, "config", "--local", "--get", "user.name").status, 1, "no identity set");
});

test("VM-R14: inside a home that is itself a git repo, the folder still gets its own", () => {
  const home = join(scratch, "home-repo");
  const folder = join(home, "director", "shop");
  mkdirSync(folder, { recursive: true });
  assert.equal(git(home, "init", "-q").status, 0);
  writeFileSync(join(folder, "goals.md"), "# goals\n");
  assert.equal(run(initDirectorRepoScript("shop", folder)).status, 0);
  assert.ok(existsSync(join(folder, ".git")));
  assert.equal(git(folder, "rev-parse", "--show-toplevel").stdout.trim(), folder);
});

test("VM-R14: a run cut off before the repo was complete leaves no repo to skip: the next run makes it whole", () => {
  const folder = join(scratch, "cut", "director", "shop");
  mkdirSync(join(folder, ".git.nbs-new", "objects"), { recursive: true });
  writeFileSync(join(folder, ".git.nbs-new", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(folder, "goals.md"), "# goals\n");
  const result = run(initDirectorRepoScript("shop", folder));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(folder, ".git.nbs-new")), false, "the cut-off run's leftover is gone");
  assert.deepEqual(git(folder, "log", "--format=%an").stdout.trim().split("\n"), ["director (nbs-shop)"]);
  assert.deepEqual(git(folder, "ls-files").stdout.trim().split("\n"), ["goals.md"]);
  assert.equal(git(folder, "config", "--local", "--get", "core.worktree").status, 1, "no worktree path recorded (the copy on the host reads it too)");
});

test("VM-R14 (review): a cut-off goals.md write's temporary file and a .git link to nothing: neither committed nor replaced", () => {
  const folder = join(scratch, "leftovers", "director", "shop");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "goals.md"), "# goals\n");
  writeFileSync(join(folder, ".goals.AbC123"), "half");
  assert.equal(run(initDirectorRepoScript("shop", folder)).status, 0);
  assert.deepEqual(git(folder, "ls-files").stdout.trim().split("\n"), ["goals.md"]);
  assert.equal(git(folder, "config", "--local", "--get", "commit.gpgsign").stdout.trim(), "false", "later commits never sign");
  const linked = join(scratch, "linked-git", "director", "shop");
  mkdirSync(linked, { recursive: true });
  symlinkSync(join(scratch, "nowhere"), join(linked, ".git"));
  assert.equal(run(initDirectorRepoScript("shop", linked)).status, 0);
  assert.ok(lstatSync(join(linked, ".git")).isSymbolicLink(), "the link left as it was");
});
