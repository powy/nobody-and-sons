// Integration test of a project's bare-repo settings against real Git (HOST-R8, PRM-S6), in a scratch folder.
// Prerequisite: git and sh on the PATH. No network: nothing here reaches GitHub.
// The settings are applied with plain git here; add-project applies the same ones as `factory` (needs root).
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desiredGitConfig, obsoleteGitKeys } from "./add-project-plan.mjs";
import { parseGitConfigList } from "./system-files.mjs";

const shop = { name: "shop", owner: "someone", repo: "shop-app" };
let scratch, bare;

const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", HOME: "/nonexistent" };
const git = (...args) => execFileSync("git", args, { cwd: bare, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const configFile = () => join(bare, "config");
const current = () => parseGitConfigList(git("config", "--file", configFile(), "--list"));

// PRM-S6: a mailbox as ADR-0003's add-project left it, then the settings add-project now plans, applied with plain git
// as add-project applies them as factory (setGitConfig: --replace-all; unsetGitConfig: --unset-all).
before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-project-"));
  bare = join(scratch, "shop.git");
  execFileSync("git", ["init", "--quiet", "--bare", "--shared=0640", "--initial-branch=main", bare], { env });
  const legacy = [
    ["remote.origin.url", "https://project@github.com/someone/shop-app.git"],
    ["remote.origin.pushurl", "nbs-push-disabled://origin-is-fetch-only"],
    ["remote.origin.fetch", "refs/heads/main:refs/heads/main"],
    ["remote.backup.url", "https://backup@github.com/someone/shop-nbs-backup.git"],
    ["credential.https://github.com.helper", "!f() { :; }; f"],
  ];
  for (const [key, value] of legacy) git("config", "--file", configFile(), "--replace-all", key, value);
  for (const [key, value] of desiredGitConfig(shop)) git("config", "--file", configFile(), "--replace-all", key, value);
  for (const key of obsoleteGitKeys(current())) git("config", "--file", configFile(), "--unset-all", key);
});

after(() => rmSync(scratch, { recursive: true, force: true }));

test("HOST-R6: the settings read back exactly as planned, so a second run plans nothing", () => {
  const settings = current();
  for (const [key, value] of desiredGitConfig(shop)) assert.deepEqual(settings.get(key), [value], key);
  assert.deepEqual(obsoleteGitKeys(settings), []);
});

test("PRM-S6: the old remotes and the credential helper (a URL in its name) are gone from the real config", () => {
  assert.equal([...current().keys()].some((key) => /^(remote|credential)\./.test(key)), false);
  const remotes = spawnSync("git", ["--git-dir", bare, "remote"], { env, encoding: "utf8" });
  assert.equal(remotes.stdout.trim(), "");
});

test("PRM-S6: with no remote, the mailbox can't fetch from or push to GitHub by name", () => {
  for (const args of [["fetch", "origin"], ["ls-remote", "backup"]]) {
    const result = spawnSync("git", ["--git-dir", bare, ...args], { env, encoding: "utf8" });
    assert.notEqual(result.status, 0, args.join(" "));
    // Refused locally for want of a remote, never by GitHub or the network.
    assert.match(result.stderr, /'(origin|backup)' does not appear to be a git repository/, args.join(" "));
  }
});

test("HOST-R8: git init --shared=0640 gives the mode add-project expects (2750)", () => {
  assert.equal((statSync(bare).mode & 0o7777).toString(8), "2750");
});

test("LAY-S2 (review): git init --bare inside exchange/<project>/ (2750, setgid) makes the mailbox 2750", () => {
  const exchange = join(scratch, "exchange", "shop");
  mkdirSync(exchange, { recursive: true });
  execFileSync("chmod", ["2750", exchange]);
  const made = join(exchange, "mailbox.git");
  execFileSync("git", ["init", "--quiet", "--bare", "--shared=0640", "--initial-branch=main", made], { env });
  assert.equal((statSync(made).mode & 0o7777).toString(8), "2750");
  assert.equal(execFileSync("git", ["--git-dir", made, "rev-parse", "--is-bare-repository"], { env, encoding: "utf8" }).trim(), "true");
});
