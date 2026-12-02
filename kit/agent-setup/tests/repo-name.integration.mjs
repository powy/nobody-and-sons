// Integration: repoName against real git checkouts in a scratch directory.
// Prerequisite: git on PATH. Run: node --test kit/agent-setup/tests/repo-name.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repoName } from "../core/bin/repo-name.mjs";

const scratch = mkdtempSync(join(tmpdir(), "repo-name-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "ignore" });
const main = join(scratch, "workspace", "factory");
const worktree = join(scratch, "workspace", "worktrees", "fix-x");
mkdirSync(main, { recursive: true });
git(main, "init", "-q");
git(main, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init");
git(main, "worktree", "add", "-q", "-b", "fix/x", worktree);

test("without origin: the main checkout and its worktree share the main checkout's name", () => {
  assert.equal(repoName(main), "factory");
  assert.equal(repoName(worktree), "factory");
});

test("with origin: the main checkout and its worktree are named after the remote", () => {
  git(main, "remote", "add", "origin", "git@github.com:o/shop.git");
  assert.equal(repoName(main), "shop");
  assert.equal(repoName(worktree), "shop");
});

test("outside a repo: the folder's own name", () => {
  const plain = join(scratch, "plain");
  mkdirSync(plain);
  assert.equal(repoName(plain), "plain");
});
