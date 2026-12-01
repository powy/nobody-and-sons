// Integration test of the pre-receive hook against real Git (HOST-R9, HOST-D1).
// Prerequisite: git on the PATH. Works in a scratch folder under the system temp dir; never touches /srv/nbs.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hookFileContent } from "./hook-file.mjs";

let scratch, bare, work;

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const push = (...args) => spawnSync("git", ["push", "origin", ...args], { cwd: work, encoding: "utf8" });
const commit = (message) => {
  writeFileSync(join(work, "file.txt"), `${message}\n`);
  git(work, "add", "file.txt");
  git(work, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", message);
};

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-hook-"));
  bare = join(scratch, "project.git");
  work = join(scratch, "work");
  git(scratch, "init", "-q", "--bare", "--initial-branch=main", bare);
  git(bare, "config", "receive.denyDeletes", "true");
  git(bare, "config", "receive.denyNonFastForwards", "true");
  const source = readFileSync(new URL("./pre-receive.mjs", import.meta.url), "utf8");
  writeFileSync(join(bare, "hooks", "pre-receive"), hookFileContent(source, process.execPath), { mode: 0o755 });
  git(scratch, "clone", "-q", bare, work);
  commit("first");
});

after(() => rmSync(scratch, { recursive: true, force: true }));

test("HOST-R9: a new feat branch is accepted", () => {
  const result = push("HEAD:refs/heads/feat/first-task");
  assert.equal(result.status, 0, result.stderr);
});

test("HOST-R9: a fast-forward of that branch is accepted", () => {
  commit("second");
  const result = push("HEAD:refs/heads/feat/first-task");
  assert.equal(result.status, 0, result.stderr);
});

test("HOST-R9: main is refused, with the hook's message", () => {
  const result = push("HEAD:refs/heads/main");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /factory: refused: refs\/heads\/main/);
});

test("HOST-R9: a branch outside the types is refused", () => {
  const result = push("HEAD:refs/heads/wip");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /<type>\/<slug>/);
});

test("HOST-R9: a tag is refused", () => {
  git(work, "tag", "v1");
  const result = push("refs/tags/v1");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /tags are not accepted/);
});

test("HOST-R9: a force-push that rewrites history is refused", () => {
  git(work, "reset", "-q", "--hard", "HEAD~1");
  commit("rewritten");
  const result = push("--force", "HEAD:refs/heads/feat/first-task");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /rewriting history/);
});

test("HOST-R9: a deletion is refused", () => {
  const result = push("--delete", "feat/first-task");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /deleting a branch/);
});

test("HOST-R9: one refused ref refuses the whole push", () => {
  const result = push("HEAD:refs/heads/fix/fine", "HEAD:refs/heads/main");
  assert.notEqual(result.status, 0);
  assert.equal(spawnSync("git", ["rev-parse", "--verify", "-q", "refs/heads/fix/fine"], { cwd: bare }).status, 1);
});

test("HOST-D1: with the hook removed, Git's settings still refuse deletions and rewrites", () => {
  rmSync(join(bare, "hooks", "pre-receive"));
  const deletion = push("--delete", "feat/first-task");
  assert.notEqual(deletion.status, 0);
  assert.match(deletion.stderr, /deletion prohibited/);
  const rewrite = push("--force", "HEAD:refs/heads/feat/first-task");
  assert.notEqual(rewrite.status, 0);
  assert.match(rewrite.stderr, /non-fast-forward/);
});
