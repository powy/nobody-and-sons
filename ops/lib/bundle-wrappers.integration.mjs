// Integration test of the bundle wrappers' core (ADR-0015, PRM-S0) on scratch repos: factory's side run as the current
// user (no sudo: the wrappers' sudo and the drops' owners are the test host's, PRM-R10).
// Prerequisites: git on the PATH. Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workspacePaths } from "./layout.mjs";
import { bundleBranches, takeMain } from "./bundle-wrappers-io.mjs";

let scratch;
let config;
let paths;
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8" }).trim();
const ref = (gitDir, name) => git(scratch, `--git-dir=${gitDir}`, "rev-parse", name);

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-bundles-"));
  config = { hostName: "box", root: join(scratch, "old"), workspacesRoot: join(scratch, "work"), libvirtPool: "scald", projects: [{ name: "shop" }] };
  paths = workspacePaths(config, "shop");
  for (const folder of [paths.userDrop, paths.factoryDrop]) mkdirSync(folder, { recursive: true });
  // GitHub stood in for by a checkout with origin/main; the mailbox with main one commit behind.
  const checkout = join(scratch, "checkout");
  mkdirSync(checkout);
  git(checkout, "init", "-q", "-b", "main");
  git(checkout, "commit", "-q", "--allow-empty", "-m", "first");
  git(scratch, "clone", "-q", "--bare", checkout, paths.mailbox);
  git(checkout, "commit", "-q", "--allow-empty", "-m", "second");
  git(checkout, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(checkout, "bundle", "create", "-q", paths.mainBundle, "refs/remotes/origin/main");
  config.checkout = checkout;
});
after(() => rmSync(scratch, { recursive: true, force: true }));

test("ADR-0015: take-main fetches the user's main.bundle into the mailbox's main, fast-forward, objects checked", () => {
  const result = takeMain(config, "shop");
  assert.equal(result.ok, true, result.error);
  assert.equal(ref(paths.mailbox, "refs/heads/main"), git(config.checkout, "rev-parse", "HEAD"));
  assert.equal(takeMain(config, "shop").ok, true, "a second run: already up to date");
});

test("ADR-0015: a main.bundle that isn't a fast-forward is refused, main unchanged", () => {
  const before = ref(paths.mailbox, "refs/heads/main");
  const other = join(scratch, "other");
  mkdirSync(other);
  git(other, "init", "-q", "-b", "main");
  git(other, "commit", "-q", "--allow-empty", "-m", "unrelated");
  git(other, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(other, "bundle", "create", "-q", paths.mainBundle, "refs/remotes/origin/main");
  const result = takeMain(config, "shop");
  assert.equal(result.ok, false);
  assert.match(result.error, /fast-forward|rejected/);
  assert.equal(ref(paths.mailbox, "refs/heads/main"), before);
});

test("ADR-0015: a main.bundle that is a link, missing, or not a file is refused before git reads anything", () => {
  const target = join(scratch, "secret");
  writeFileSync(target, "not for factory\n");
  rmSync(paths.mainBundle, { force: true });
  assert.match(takeMain(config, "shop").error, /no .*main\.bundle/);
  symlinkSync(target, paths.mainBundle);
  assert.match(takeMain(config, "shop").error, /not a regular file/);
  rmSync(paths.mainBundle);
  mkdirSync(paths.mainBundle);
  assert.match(takeMain(config, "shop").error, /not a regular file/);
  rmSync(paths.mainBundle, { recursive: true });
});

test("ADR-0015: bundle-branches writes every ref of the mailbox into branches.bundle (640), replaced whole", () => {
  git(scratch, `--git-dir=${paths.mailbox}`, "update-ref", "refs/heads/feat/x", ref(paths.mailbox, "refs/heads/main"));
  const result = bundleBranches(config, "shop");
  assert.equal(result.ok, true, result.error);
  const heads = git(scratch, "bundle", "list-heads", paths.branchesBundle);
  assert.match(heads, /refs\/heads\/main$/m);
  assert.match(heads, /refs\/heads\/feat\/x$/m);
  assert.equal(statSync(paths.branchesBundle).mode & 0o777, 0o640);
  assert.equal(bundleBranches(config, "shop").ok, true, "a second run replaces it");
});

test("ADR-0015: an empty mailbox gives no bundle and says why", () => {
  const empty = { ...config, projects: [{ name: "empty" }] };
  const emptyPaths = workspacePaths(empty, "empty");
  mkdirSync(emptyPaths.factoryDrop, { recursive: true });
  git(scratch, "init", "-q", "--bare", emptyPaths.mailbox);
  const result = bundleBranches(empty, "empty");
  assert.equal(result.ok, false);
  assert.match(result.error, /no branch/);
});
