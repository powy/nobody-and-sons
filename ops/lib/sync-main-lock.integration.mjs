// From the review of FLW-S1, on scratch repos: one sync of a project at a time (the timer's and nbs pr's share
// origin/main and main.bundle), and the user's core.sshCommand kept by the unattended run.
// Prerequisites: git on the PATH. Run: node --test ops/lib/sync-main-lock.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkoutPath, workspacePaths } from "./layout.mjs";
import { takeMain } from "./bundle-wrappers-io.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";
import { SYNC_LOCK } from "./pr-sync-plan.mjs";
import { runSync } from "./pr-sync-io.mjs";

let scratch;
let config;
let count = 0;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-sync-lock-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 4 }, (_, i) => ({ name: `p${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** GitHub one commit ahead of the mailbox; the checkout cloned from GitHub. */
const behind = () => {
  const project = `p${count++}`;
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  const origin = join(scratch, `origin-${project}.git`);
  for (const folder of [paths.userDrop, paths.factoryDrop]) mkdirSync(folder, { recursive: true });
  const seed = join(scratch, `seed-${project}`);
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  git(seed, "commit", "-q", "--allow-empty", "-m", "chore: first");
  git(scratch, "clone", "-q", "--bare", seed, origin);
  git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  git(seed, "commit", "-q", "--allow-empty", "-m", "Merge pull request #1 from me/feat/a");
  git(seed, "push", "-q", origin, "main");
  git(scratch, "clone", "-q", origin, checkout);
  const takes = [];
  const options = { dryRun: false, unattended: true, take: () => (takes.push(project), takeMain(config, project)), say: () => {} };
  return { project, paths, checkout, options, takes };
};

test("FLW-R1: a sync that finds the project's lock held changes nothing and says it is busy; the lock is released after a run", () => {
  const p = behind();
  const lockPath = join(p.paths.userDrop, SYNC_LOCK);
  assert.equal(takeLock(lockPath, "a test's sync", new Date()).ok, true);
  try {
    const busy = runSync(config, p.project, p.options);
    assert.deepEqual([busy.ok, busy.busy], [false, true]);
    assert.match(busy.error, /another sync of p\d is running/);
    assert.deepEqual(p.takes, []);
    assert.equal(existsSync(p.paths.mainBundle), false);
  } finally {
    releaseLock(lockPath);
  }
  const result = runSync(config, p.project, p.options);
  assert.deepEqual([result.ok, result.moved], [true, true], result.error);
  assert.equal(existsSync(lockPath), false, "released");
});

test("FLW-R1: the unattended fetch uses the user's core.sshCommand, never a batch-mode ssh over it", () => {
  const p = behind();
  const marker = join(scratch, `ssh-used-${p.project}`);
  const fakeSsh = join(scratch, `fake-ssh-${p.project}`);
  writeFileSync(fakeSsh, `#!/bin/sh\necho "$@" > ${marker}\nexit 1\n`);
  chmodSync(fakeSsh, 0o755);
  git(p.checkout, "remote", "set-url", "origin", "ssh://example.invalid/me/repo.git");
  git(p.checkout, "config", "core.sshCommand", fakeSsh);
  const declared = { ...config, projects: config.projects.map((project) => (project.name === p.project ? { name: p.project } : project)) };
  const result = runSync(declared, p.project, p.options);
  assert.equal(result.ok, false);
  assert.ok(existsSync(marker), "the user's ssh command ran");
});
