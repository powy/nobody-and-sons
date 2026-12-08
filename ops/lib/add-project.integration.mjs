// Integration test of a project's bare-repo settings against real Git (HOST-R10, HOST-D4), in a scratch folder.
// Prerequisite: git and sh on the PATH. No network: nothing here reaches GitHub.
// The settings are applied with plain git here; add-project applies the same ones as `factory` (needs root).
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desiredGitConfig } from "./add-project-plan.mjs";
import { parseGitConfigList } from "./system-files.mjs";

const shop = { name: "shop", owner: "someone", repo: "shop-app" };
let scratch, bare, tokens;

const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", HOME: "/nonexistent" };
const git = (...args) => execFileSync("git", args, { cwd: bare, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const credentialFor = (username) =>
  spawnSync("git", ["credential", "fill"], { cwd: bare, env, encoding: "utf8", input: `protocol=https\nhost=github.com\nusername=${username}\n\n` });

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-project-"));
  bare = join(scratch, "shop.git");
  tokens = join(scratch, "tokens");
  execFileSync("git", ["init", "--quiet", "--bare", "--shared=0640", "--initial-branch=main", bare], { env });
  for (const [key, value] of desiredGitConfig(shop, tokens)) git("config", "--file", join(bare, "config"), "--replace-all", key, value);
  mkdirSync(tokens);
  writeFileSync(join(tokens, "shop-project"), "project-token\n", { mode: 0o600 });
  writeFileSync(join(tokens, "shop-backup"), "backup-token\n", { mode: 0o600 });
});

after(() => rmSync(scratch, { recursive: true, force: true }));

test("HOST-R6: the settings read back exactly as planned, so a second run plans nothing", () => {
  const current = parseGitConfigList(git("config", "--file", join(bare, "config"), "--list"));
  for (const [key, value] of desiredGitConfig(shop, tokens)) assert.deepEqual(current.get(key), [value], key);
});

test("HOST-D4: the project remote gets the project token", () => {
  const result = credentialFor("project");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^password=project-token$/m);
});

test("HOST-D4: the backup remote gets the backup token", () => {
  assert.match(credentialFor("backup").stdout, /^password=backup-token$/m);
});

test("HOST-D4: any other user name gets no token", () => {
  for (const username of ["someone", "../../etc/passwd", "project;id"]) {
    const result = credentialFor(username);
    assert.notEqual(result.status, 0, username);
    assert.doesNotMatch(result.stdout, /password=/, username);
  }
});

test("HOST-R10: pushing to origin fails locally, before any network access", () => {
  const emptyTree = execFileSync("git", ["--git-dir", bare, "hash-object", "-t", "tree", "-w", "--stdin"], { env, input: "", encoding: "utf8" }).trim();
  const commit = execFileSync("git", ["--git-dir", bare, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit-tree", "-m", "x", emptyTree], { env, encoding: "utf8" }).trim();
  git("update-ref", "refs/heads/main", commit);
  const result = spawnSync("git", ["--git-dir", bare, "push", "origin", "main:refs/heads/attempt"], { env, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /nbs-push-disabled/);
});

test("HOST-R8: git init --shared=0640 gives the mode add-project expects (2750)", () => {
  assert.equal((statSync(bare).mode & 0o7777).toString(8), "2750");
});

test("HOST-F6: an unreadable token fails the helper instead of sending an empty password", () => {
  rmSync(join(tokens, "shop-backup"));
  const result = credentialFor("backup");
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /password=/);
});

test("WS-S2b: git init --bare in an empty folder root made (the workspace's mailbox) keeps 2750", () => {
  const made = join(scratch, "shop-ws", "development-buffer.git");
  mkdirSync(made, { recursive: true, mode: 0o2750 });
  execFileSync("chmod", ["2750", made]);
  execFileSync("git", ["init", "--quiet", "--bare", "--shared=0640", "--initial-branch=main", made], { env });
  assert.equal((statSync(made).mode & 0o7777).toString(8), "2750");
  assert.equal(execFileSync("git", ["--git-dir", made, "rev-parse", "--is-bare-repository"], { env, encoding: "utf8" }).trim(), "true");
});
