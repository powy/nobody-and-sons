// Integration test of the bundle wrappers' core (ADR-0015, PRM-S0) on scratch repos: factory's side run as the current
// user (no sudo: the wrappers' sudo and the drops' owners are the test host's, PRM-R10).
// Prerequisites: git on the PATH. Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workspacePaths } from "./layout.mjs";
import { bundleBranches, takeMain } from "./bundle-wrappers-io.mjs";

let scratch;
let config;
let count = 0;
// The test's own git never sees GIT_* variables (the last test sets hostile ones for the code under test only).
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();
const ref = (gitDir, name) => git(scratch, `--git-dir=${gitDir}`, "rev-parse", name);
const refs = (gitDir) => git(scratch, `--git-dir=${gitDir}`, "for-each-ref", "--format=%(refname) %(objectname)");

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-bundles-"));
  const names = Array.from({ length: 20 }, (_, index) => ({ name: `p${index}` }));
  config = { hostName: "box", root: join(scratch, "old"), workspacesRoot: join(scratch, "work"), libvirtPool: "scald", projects: [...names, { name: "empty" }] };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A fresh project: its drops, a mailbox at "first", and the user's checkout with origin/main one commit ahead. */
const fresh = () => {
  const project = `p${count++}`;
  const paths = workspacePaths(config, project);
  for (const folder of [paths.userDrop, paths.factoryDrop]) mkdirSync(folder, { recursive: true });
  const checkout = join(scratch, `checkout-${project}`);
  mkdirSync(checkout);
  git(checkout, "init", "-q", "-b", "main");
  git(checkout, "commit", "-q", "--allow-empty", "-m", "first");
  git(scratch, "clone", "-q", "--bare", checkout, paths.mailbox);
  git(checkout, "commit", "-q", "--allow-empty", "-m", "second");
  git(checkout, "update-ref", "refs/remotes/origin/main", "HEAD");
  return { project, paths, checkout };
};
const writeMainBundle = ({ checkout, paths }, ...refNames) => git(checkout, "bundle", "create", "-q", paths.mainBundle, ...(refNames.length ? refNames : ["refs/remotes/origin/main"]));

/** origin/main moved to a commit fsck refuses (an author without an email), a fast-forward of the checkout's HEAD. */
const malformedMain = ({ checkout }) => {
  const head = git(checkout, "rev-parse", "HEAD");
  const tree = git(checkout, "rev-parse", "HEAD^{tree}");
  const body = `tree ${tree}\nparent ${head}\nauthor nobody 1700000000 +0000\ncommitter nobody 1700000000 +0000\n\nbad\n`;
  const file = join(checkout, ".git", "bad-commit");
  writeFileSync(file, body);
  const bad = git(checkout, "hash-object", "--literally", "-t", "commit", "-w", file);
  git(checkout, "update-ref", "refs/remotes/origin/main", bad);
};

test("ADR-0015: take-main fetches the user's main.bundle into the mailbox's main, fast-forward; a second run is a no-op", () => {
  const p = fresh();
  writeMainBundle(p);
  const result = takeMain(config, p.project);
  assert.equal(result.ok, true, result.error);
  assert.equal(ref(p.paths.mailbox, "refs/heads/main"), git(p.checkout, "rev-parse", "HEAD"));
  assert.equal(takeMain(config, p.project).ok, true, "already up to date");
});

test("ADR-0015: a main.bundle that isn't a fast-forward is refused, main unchanged", () => {
  const p = fresh();
  const before = ref(p.paths.mailbox, "refs/heads/main");
  const other = join(scratch, `other-${p.project}`);
  mkdirSync(other);
  git(other, "init", "-q", "-b", "main");
  git(other, "commit", "-q", "--allow-empty", "-m", "unrelated");
  git(other, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(other, "bundle", "create", "-q", p.paths.mainBundle, "refs/remotes/origin/main");
  const result = takeMain(config, p.project);
  assert.equal(result.ok, false);
  assert.match(result.error, /fast-forward|rejected/);
  assert.equal(ref(p.paths.mailbox, "refs/heads/main"), before);
});

test("ADR-0015: the objects are checked: a malformed commit in a fast-forward bundle is refused, main unchanged", () => {
  const p = fresh();
  const before = ref(p.paths.mailbox, "refs/heads/main");
  malformedMain(p);
  writeMainBundle(p);
  assert.equal(takeMain(config, p.project).ok, false);
  assert.equal(ref(p.paths.mailbox, "refs/heads/main"), before);
});

test("ADR-0015: only main comes in: other branches and tags of the bundle stay out; a bundle without origin/main is refused", () => {
  const p = fresh();
  const before = refs(p.paths.mailbox);
  git(p.checkout, "branch", "evil");
  git(p.checkout, "tag", "t");
  writeMainBundle(p, "refs/remotes/origin/main", "refs/heads/evil", "refs/tags/t");
  const result = takeMain(config, p.project);
  assert.equal(result.ok, true, result.error);
  const head = git(p.checkout, "rev-parse", "HEAD");
  assert.equal(refs(p.paths.mailbox), before.replace(/^refs\/heads\/main \S+$/m, `refs/heads/main ${head}`));
  writeMainBundle(p, "refs/heads/evil");
  assert.equal(takeMain(config, p.project).ok, false);
});

test("ADR-0015: a main.bundle that is a link, missing, or not a file is refused before git reads anything", () => {
  const p = fresh();
  const target = join(scratch, `secret-${p.project}`);
  writeFileSync(target, "not for factory\n");
  assert.match(takeMain(config, p.project).error, /no .*main\.bundle/);
  symlinkSync(target, p.paths.mainBundle);
  assert.match(takeMain(config, p.project).error, /not a regular file/);
  rmSync(p.paths.mainBundle);
  mkdirSync(p.paths.mainBundle);
  assert.match(takeMain(config, p.project).error, /not a regular file/);
});

test("ADR-0015: the user's drop missing, or a link to a folder holding a valid main.bundle, is refused", () => {
  const p = fresh();
  const before = ref(p.paths.mailbox, "refs/heads/main");
  rmSync(p.paths.userDrop, { recursive: true });
  assert.match(takeMain(config, p.project).error, /drop/);
  const elsewhere = join(scratch, `elsewhere-${p.project}`);
  mkdirSync(elsewhere);
  git(p.checkout, "bundle", "create", "-q", join(elsewhere, "main.bundle"), "refs/remotes/origin/main");
  symlinkSync(elsewhere, p.paths.userDrop);
  assert.equal(takeMain(config, p.project).ok, false);
  assert.equal(ref(p.paths.mailbox, "refs/heads/main"), before);
});

test("ADR-0015: factory's drop missing or swapped for a link: nothing is written through it, bundle-branches refuses", () => {
  const p = fresh();
  writeMainBundle(p);
  const elsewhere = join(scratch, `target-${p.project}`);
  mkdirSync(elsewhere);
  renameSync(p.paths.factoryDrop, join(scratch, `aside-${p.project}`));
  symlinkSync(elsewhere, p.paths.factoryDrop);
  takeMain(config, p.project);
  const branches = bundleBranches(config, p.project);
  assert.equal(branches.ok, false);
  assert.match(branches.error, /development-buffer-drop/);
  assert.deepEqual(readdirSync(elsewhere), []);
  rmSync(p.paths.factoryDrop);
  assert.equal(bundleBranches(config, p.project).ok, false);
  assert.equal(existsSync(p.paths.factoryDrop), false);
});

test("ADR-0015: bundle-branches writes every ref of the mailbox into branches.bundle (640), replaced whole", () => {
  const p = fresh();
  git(scratch, `--git-dir=${p.paths.mailbox}`, "update-ref", "refs/heads/feat/x", ref(p.paths.mailbox, "refs/heads/main"));
  const result = bundleBranches(config, p.project);
  assert.equal(result.ok, true, result.error);
  const heads = git(scratch, "bundle", "list-heads", p.paths.branchesBundle);
  assert.match(heads, /refs\/heads\/main$/m);
  assert.match(heads, /refs\/heads\/feat\/x$/m);
  assert.equal(statSync(p.paths.branchesBundle).mode & 0o777, 0o640);
  assert.equal(bundleBranches(config, p.project).ok, true, "a second run replaces it");
  assert.deepEqual(readdirSync(p.paths.factoryDrop), ["branches.bundle"]);
});

test("ADR-0015: an empty mailbox gives no bundle and says why", () => {
  const paths = workspacePaths(config, "empty");
  mkdirSync(paths.factoryDrop, { recursive: true });
  git(scratch, "init", "-q", "--bare", paths.mailbox);
  const result = bundleBranches(config, "empty");
  assert.equal(result.ok, false);
  assert.match(result.error, /no branch/);
});

test("ADR-0015: never from the environment: hostile GIT_* variables change neither the repo acted on nor the checks", () => {
  const p = fresh();
  const decoy = join(scratch, `decoy-${p.project}.git`);
  git(scratch, "init", "-q", "--bare", decoy);
  const globalConfig = join(scratch, `gitconfig-${p.project}`);
  writeFileSync(globalConfig, "[fetch]\n\tfsckObjects = false\n[transfer]\n\tfsckObjects = false\n");
  const hostile = { GIT_DIR: decoy, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "fetch.fsckObjects", GIT_CONFIG_VALUE_0: "false" };
  const saved = Object.fromEntries(Object.keys(hostile).map((key) => [key, process.env[key]]));
  Object.assign(process.env, hostile);
  try {
    const before = ref(p.paths.mailbox, "refs/heads/main");
    malformedMain(p);
    writeMainBundle(p);
    assert.equal(takeMain(config, p.project).ok, false, "objects still checked");
    assert.equal(ref(p.paths.mailbox, "refs/heads/main"), before);
    const result = bundleBranches(config, p.project);
    assert.equal(result.ok, true, result.error);
    assert.match(git(scratch, "bundle", "list-heads", p.paths.branchesBundle), /refs\/heads\/main$/m);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("review, ADR-0015: a mailbox swapped for a repo with hooks: no hook runs as factory; a mailbox that is a link is refused", () => {
  const p = fresh();
  writeMainBundle(p);
  const marker = join(scratch, `hook-ran-${p.project}`);
  const aside = join(scratch, `real-mailbox-${p.project}`);
  renameSync(p.paths.mailbox, aside);
  git(scratch, "init", "-q", "--bare", p.paths.mailbox);
  for (const hook of ["reference-transaction", "post-index-change"]) {
    writeFileSync(join(p.paths.mailbox, "hooks", hook), `#!/bin/sh\necho ran > '${marker}'\n`, { mode: 0o755 });
  }
  git(scratch, `--git-dir=${p.paths.mailbox}`, "config", "core.hooksPath", join(p.paths.mailbox, "hooks"));
  takeMain(config, p.project);
  bundleBranches(config, p.project);
  assert.equal(existsSync(marker), false, "a hook ran");
  rmSync(p.paths.mailbox, { recursive: true });
  symlinkSync(aside, p.paths.mailbox);
  assert.match(takeMain(config, p.project).error, /not a folder/);
  assert.match(bundleBranches(config, p.project).error, /not a folder/);
});

test("review: a main.bundle with a second name (a hard link) is refused", () => {
  const p = fresh();
  writeMainBundle(p);
  const before = ref(p.paths.mailbox, "refs/heads/main");
  execFileSync("ln", [p.paths.mainBundle, join(scratch, `second-name-${p.project}`)]);
  assert.match(takeMain(config, p.project).error, /hard link/);
  assert.equal(ref(p.paths.mailbox, "refs/heads/main"), before);
});

test("review of PRM-S2: taking a main the mailbox already has indexes nothing (no pack per run)", () => {
  const p = fresh();
  writeMainBundle(p);
  assert.equal(takeMain(config, p.project).ok, true);
  const packs = () => readdirSync(join(p.paths.mailbox, "objects", "pack")).filter((name) => name.endsWith(".pack")).length;
  const before = packs();
  assert.equal(takeMain(config, p.project).ok, true);
  assert.equal(packs(), before);
});
