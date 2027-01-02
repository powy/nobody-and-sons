// Integration test of nbs pr --sync (PRM-S2, PRM-R3, R9, R10) on scratch repos: GitHub stood in for by a local bare
// `origin`, ADR-0015's take-main wrapper by a call to takeMain as the current user (tests can't use sudo).
// Prerequisites: git on the PATH. Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkoutPath, workspacePaths } from "./layout.mjs";
import { takeMain } from "./bundle-wrappers-io.mjs";
import { runSync } from "./pr-sync-io.mjs";

let scratch;
let config;
let count = 0;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();
const maybeRef = (gitDir, name) => {
  try {
    return git(scratch, `--git-dir=${gitDir}`, "rev-parse", "--verify", "--quiet", name);
  } catch {
    return null;
  }
};

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-sync-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 20 }, (_, i) => ({ name: `p${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** origin (GitHub) with main two commits ahead of the mailbox's; the user's checkout cloned before the second. */
const fresh = ({ emptyMailbox = false } = {}) => {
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
  if (emptyMailbox) git(scratch, "init", "-q", "--bare", paths.mailbox);
  else git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  git(scratch, "clone", "-q", origin, checkout);
  git(seed, "commit", "-q", "--allow-empty", "-m", "Merge pull request #1 from me/feat/a");
  git(seed, "push", "-q", origin, "main");
  const options = { dryRun: false, take: () => takeMain(config, project), say: () => {} };
  return { project, paths, checkout, origin, seed, options };
};

test("PRM-R3: GitHub's main comes into the checkout's origin/main, then into the mailbox's main, fast-forward", () => {
  const p = fresh();
  const localMain = maybeRef(join(p.checkout, ".git"), "refs/heads/main");
  const result = runSync(config, p.project, p.options);
  assert.equal(result.ok, true, result.error);
  const github = maybeRef(p.origin, "refs/heads/main");
  assert.equal(maybeRef(join(p.checkout, ".git"), "refs/remotes/origin/main"), github);
  assert.equal(maybeRef(p.paths.mailbox, "refs/heads/main"), github);
  assert.equal(maybeRef(join(p.checkout, ".git"), "refs/heads/main"), localMain, "the user's own main is not touched");
  assert.equal(runSync(config, p.project, p.options).ok, true, "a second run: already up to date");
});

test("PRM-R3: a new project's first main: the empty mailbox gets GitHub's main", () => {
  const p = fresh({ emptyMailbox: true });
  assert.equal(runSync(config, p.project, p.options).ok, true);
  assert.equal(maybeRef(p.paths.mailbox, "refs/heads/main"), maybeRef(p.origin, "refs/heads/main"));
});

test("PRM-R3, ADR-0015: main.bundle holds only origin/main, is a regular file readable by group factory, not by others", () => {
  const p = fresh();
  assert.equal(runSync(config, p.project, p.options).ok, true);
  assert.deepEqual(git(scratch, "bundle", "list-heads", p.paths.mainBundle).split("\n").map((line) => line.split(" ")[1]), ["refs/remotes/origin/main"]);
  const mode = statSync(p.paths.mainBundle).mode & 0o777;
  assert.equal(mode, 0o640);
});

test("PRM-R3: a mailbox main GitHub doesn't have: factory's take refuses it, the error is said, nothing else changes", () => {
  const p = fresh();
  const tip = git(scratch, `--git-dir=${p.paths.mailbox}`, "commit-tree", "-p", "HEAD", "-m", "local only", git(scratch, `--git-dir=${p.paths.mailbox}`, "rev-parse", "HEAD^{tree}"));
  git(scratch, `--git-dir=${p.paths.mailbox}`, "update-ref", "refs/heads/main", tip);
  const result = runSync(config, p.project, p.options);
  assert.equal(result.ok, false);
  assert.match(result.error, /fast-forward/);
  assert.equal(maybeRef(p.paths.mailbox, "refs/heads/main"), tip);
});

test("PRM-R3: the take failing (sudo refused) stops with its error", () => {
  const p = fresh();
  const result = runSync(config, p.project, { ...p.options, take: () => ({ ok: false, error: "sudo: 3 incorrect password attempts" }) });
  assert.equal(result.ok, false);
  assert.match(result.error, /incorrect password/);
});

test("PRM-R3: no checkout, no origin, or no workspaces stops before factory is asked", () => {
  const p = fresh();
  let asked = 0;
  const options = { ...p.options, take: () => ((asked += 1), { ok: true }) };
  git(p.checkout, "remote", "remove", "origin");
  assert.match(runSync(config, p.project, options).error, /origin/);
  rmSync(p.checkout, { recursive: true });
  assert.match(runSync(config, p.project, options).error, /checkout/);
  assert.match(runSync({ ...config, layout: undefined }, p.project, options).error, /needs the split layout/);
  assert.equal(asked, 0);
});

test("PRM-R9: the dry run changes nothing: no fetch, no bundle, no take", () => {
  const p = fresh();
  let asked = false;
  const said = [];
  const before = maybeRef(join(p.checkout, ".git"), "refs/remotes/origin/main");
  const result = runSync(config, p.project, { dryRun: true, take: () => ((asked = true), { ok: true }), say: (line) => said.push(line) });
  assert.equal(result.ok, true, result.error);
  assert.equal(asked, false);
  assert.equal(existsSync(p.paths.mainBundle), false);
  assert.equal(maybeRef(join(p.checkout, ".git"), "refs/remotes/origin/main"), before);
  assert.match(said.join("\n"), /nbs-take-main/);
});

test("PRM-R3: the take is printed before it runs", () => {
  const p = fresh();
  const said = [];
  let printedBefore = false;
  const take = () => {
    printedBefore = said.some((line) => line.includes("nbs-take-main"));
    return takeMain(config, p.project);
  };
  assert.equal(runSync(config, p.project, { ...p.options, take, say: (line) => said.push(line) }).ok, true);
  assert.equal(printedBefore, true);
});

test("PRM-D13, ADR-0015: origin not the host file's GitHub repo stops before any fetch; factory is not asked", () => {
  const p = fresh();
  const withRepo = { ...config, projects: config.projects.map((project) => (project.name === p.project ? { ...project, owner: "me", repo: "shop" } : project)) };
  git(p.checkout, "config", "remote.origin.url", "git@github.com:someone/shop.git");
  const before = maybeRef(join(p.checkout, ".git"), "refs/remotes/origin/main");
  let asked = 0;
  const result = runSync(withRepo, p.project, { ...p.options, take: () => ((asked += 1), { ok: true }) });
  assert.equal(result.ok, false);
  assert.match(result.error, /someone\/shop/);
  assert.equal(asked, 0);
  assert.equal(maybeRef(join(p.checkout, ".git"), "refs/remotes/origin/main"), before);
  git(p.checkout, "config", "remote.origin.url", "https://someone:s3cret@github.com/me/shop.git");
  const held = runSync(withRepo, p.project, { ...p.options, take: () => assert.fail("factory is not asked") });
  assert.equal(held.ok, false);
  assert.ok(held.error.includes("origin is https://…@github.com/me/shop.git, not github.com/me/shop"), held.error);
  assert.doesNotMatch(held.error, /s3cret/);
});

test("PRM-R3: a failed fetch never leads to a take, so an older main.bundle left in the drop is never taken", () => {
  const p = fresh();
  assert.equal(runSync(config, p.project, p.options).ok, true);
  const tip = maybeRef(p.paths.mailbox, "refs/heads/main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "Merge pull request #2 from me/feat/b");
  git(p.seed, "push", "-q", p.origin, "main");
  git(p.checkout, "config", "remote.origin.url", join(scratch, "no-such-origin.git"));
  let asked = 0;
  const result = runSync(config, p.project, { ...p.options, take: () => ((asked += 1), takeMain(config, p.project)) });
  assert.equal(result.ok, false);
  assert.equal(asked, 0);
  assert.equal(maybeRef(p.paths.mailbox, "refs/heads/main"), tip);
});

test("review: main.bundle is given to factory's group; a group the account isn't in stops, saying to log in again", () => {
  const p = fresh();
  assert.equal(runSync(config, p.project, { ...p.options, factoryGid: process.getgid() }).ok, true);
  assert.equal(statSync(p.paths.mainBundle).gid, process.getgid());
  const p2 = fresh();
  let asked = 0;
  const result = runSync(config, p2.project, { ...p2.options, factoryGid: 0, take: () => ((asked += 1), { ok: true }) });
  if (process.getgroups().includes(0)) return; // a test account in group root can give the file to it
  assert.equal(result.ok, false);
  assert.match(result.error, /log in again/);
  assert.equal(asked, 0);
  assert.equal(existsSync(`${p2.paths.mainBundle}.new`), false);
});

test("review: once the mailbox's main is known (the staging repo), the bundle holds only the new commits", () => {
  const p = fresh();
  assert.equal(runSync(config, p.project, p.options).ok, true);
  // The user's staging repo knows the mailbox's main (as nbs pr leaves it).
  git(scratch, "init", "-q", "--bare", p.paths.staging);
  git(scratch, `--git-dir=${p.paths.staging}`, "fetch", "-q", p.paths.mailbox, "refs/heads/main:refs/heads/main");
  const known = maybeRef(p.paths.mailbox, "refs/heads/main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "Merge pull request #3 from me/feat/c");
  git(p.seed, "push", "-q", p.origin, "main");
  assert.equal(runSync(config, p.project, p.options).ok, true);
  // Its header names the known main as a prerequisite: everything before it stays out.
  assert.match(readFileSync(p.paths.mainBundle).subarray(0, 4096).toString("latin1"), new RegExp(`\\n-${known}`));
  assert.equal(maybeRef(p.paths.mailbox, "refs/heads/main"), maybeRef(p.origin, "refs/heads/main"));
});

test("review: the dry run runs the read-only checks too: no checkout stops it", () => {
  const p = fresh();
  rmSync(p.checkout, { recursive: true });
  assert.match(runSync(config, p.project, { ...p.options, dryRun: true }).error, /checkout/);
});

test("review: a mailbox rebuilt since (it lacks the main the staging repo remembers) gets one full bundle, then main", () => {
  const p = fresh();
  assert.equal(runSync(config, p.project, p.options).ok, true);
  git(scratch, "init", "-q", "--bare", p.paths.staging);
  git(scratch, `--git-dir=${p.paths.staging}`, "fetch", "-q", p.paths.mailbox, "refs/heads/main:refs/heads/main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "Merge pull request #4 from me/feat/d");
  git(p.seed, "push", "-q", p.origin, "main");
  rmSync(p.paths.mailbox, { recursive: true });
  git(scratch, "init", "-q", "--bare", p.paths.mailbox);
  const said = [];
  const result = runSync(config, p.project, { ...p.options, say: (line) => said.push(line) });
  assert.equal(result.ok, true, result.error);
  assert.match(said.join("\n"), /whole history once/);
  assert.equal(maybeRef(p.paths.mailbox, "refs/heads/main"), maybeRef(p.origin, "refs/heads/main"));
});

test("SND-R6: a sync that never waits: git told never to ask, no password prompt for the take, an origin without an answer stops it", () => {
  const p = fresh();
  const said = [];
  const brought = runSync(config, p.project, { ...p.options, promptless: true, timeoutMs: 60_000, say: (line) => said.push(line) });
  assert.equal(brought.ok, true, brought.error);
  assert.equal(maybeRef(p.paths.mailbox, "refs/heads/main"), maybeRef(p.origin, "refs/heads/main"));
  assert.ok(said.some((line) => line.startsWith("+ sudo -n -u factory ")), said.join("\n"));
  const seen = join(scratch, `ssh-env-${p.project}`);
  const ssh = join(scratch, `slow-ssh-${p.project}`);
  writeFileSync(ssh, `#!/bin/sh\nenv > '${seen}'\nexec sleep 30\n`, { mode: 0o755 });
  git(p.checkout, "remote", "set-url", "origin", "ssh://git@example.invalid/shop.git");
  git(p.checkout, "config", "core.sshCommand", ssh);
  const started = Date.now();
  const { ok, error } = runSync(config, p.project, { ...p.options, promptless: true, timeoutMs: 2000, take: () => assert.fail("factory is not asked") });
  assert.ok(Date.now() - started < 20_000, "it doesn't wait for the answer");
  assert.equal(ok, false);
  assert.match(error, /GitHub's main can't be fetched: no answer in 2 s/);
  assert.equal(existsSync(join(p.paths.userDrop, "sync.lock")), false);
  const env = readFileSync(seen, "utf8").split("\n");
  for (const setting of ["GIT_TERMINAL_PROMPT=0", "GIT_ASKPASS=", "SSH_ASKPASS_REQUIRE=never"]) assert.ok(env.includes(setting), setting);
});

test("SND-R6, PRM-R9: the dry run of a sync that never waits shows the take without a password prompt", () => {
  const p = fresh();
  const said = [];
  assert.equal(runSync(config, p.project, { ...p.options, dryRun: true, promptless: true, timeoutMs: 60_000, take: () => assert.fail("factory is not asked"), say: (line) => said.push(line) }).ok, true);
  assert.match(said.join("\n"), /sudo -n -u factory .*nbs-take-main/);
});

test("SND-R6: every network command of a sync that never waits gets the time limit: ls-remote and the fetch", () => {
  const p = fresh();
  const network = [];
  const real = childProcess.spawnSync;
  childProcess.spawnSync = (command, args, options) => {
    const word = ["ls-remote", "fetch"].find((name) => args.includes(name));
    if (word) network.push([word, options.timeout]);
    return real(command, args, options);
  };
  syncBuiltinESMExports();
  try {
    assert.equal(runSync(config, p.project, { ...p.options, promptless: true, timeoutMs: 60_000 }).ok, true);
  } finally {
    childProcess.spawnSync = real;
    syncBuiltinESMExports();
  }
  assert.deepEqual(network, [["ls-remote", 60_000], ["fetch", 60_000], ["ls-remote", 60_000]]);
});
