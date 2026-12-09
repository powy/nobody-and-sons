// Integration test of nbs project remove's two checks (spec docs/specs/PRN-pruning.md, PRN-R11, PRN-D17, PRN-S8), on
// scratch repos:
// - the VM's side: vmBranchesScript run in bash with HOME set to a scratch folder holding a checkout ~/shop, its
//   answer read by parseVmBranches; a failed read never ends with the marker;
// - the host's side: a scratch mailbox read only as ADR-0015 allows, through factory's branches.bundle (the wrapper
//   stood in for by bundleBranches as the current user: tests can't use sudo; factory's uid by the current user's)
//   into the user's staging repo, where each VM tip is checked against the branch of the same name.
// Prerequisites: git and bash on the PATH. Changes nothing outside the scratch folder.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workspacePaths } from "./layout.mjs";
import { bundleBranches } from "./bundle-wrappers-io.mjs";
import { parseUnpulled, parseVmBranches, unpulledScript, vmBranchesScript } from "./project-remove-plan.mjs";
import { mailboxChecks } from "./project-remove.mjs";

let scratch;
let config;
let count = 0;
const cleanEnv = (extra = {}) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))), ...extra });
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-remove-"));
  config = { hostName: "box", root: join(scratch, "old"), workspacesRoot: join(scratch, "work"), libvirtPool: "scald", projects: [] };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

// --- The VM's side -------------------------------------------------------------------------------------------------

/** A scratch home with ~/shop: main and feat/x, a linked worktree ~/shop-wt on feat/y. */
const vmHome = () => {
  const home = join(scratch, `home-${count++}`);
  const repo = join(home, "shop");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q");
  git(repo, "commit", "-q", "--allow-empty", "-m", "first");
  git(repo, "branch", "feat/x");
  git(repo, "worktree", "add", "-q", "-b", "feat/y", join(home, "shop-wt"));
  return { home, repo, tree: join(home, "shop-wt") };
};
/** What a run of the script must leave as it found: refs, status, stashes, worktrees. */
const snapshot = (repo) => [["for-each-ref"], ["status", "--porcelain"], ["stash", "list"], ["worktree", "list", "--porcelain"]].map((args) => git(repo, ...args));
const askVm = (home) => spawnSync("bash", ["-c", vmBranchesScript("shop")], { encoding: "utf8", env: cleanEnv({ HOME: home }), timeout: 30_000 });

test("PRN-R11 (B3): the script's answer, read: each branch with its tip, nothing else when all is clean", () => {
  const vm = vmHome();
  const answer = askVm(vm.home);
  assert.equal(answer.status, 0, answer.stderr);
  const tip = git(vm.repo, "rev-parse", "HEAD");
  assert.deepEqual(parseVmBranches(answer.stdout), {
    ok: true,
    checkout: true,
    branches: [
      { name: "feat/x", sha: tip },
      { name: "feat/y", sha: tip },
      { name: "main", sha: tip },
    ],
    dirty: [],
    detached: [],
    stash: false,
  });
});

test("PRN-D17 (B3, B4): untracked work in a linked worktree, a stash, detached HEADs on and off a branch: all reported", () => {
  const vm = vmHome();
  writeFileSync(join(vm.tree, "notes.txt"), "not committed\n");
  writeFileSync(join(vm.repo, "a.txt"), "stashed\n");
  git(vm.repo, "add", "a.txt");
  git(vm.repo, "stash", "-q");
  git(vm.repo, "switch", "-q", "--detach", "main");
  git(vm.repo, "commit", "-q", "--allow-empty", "-m", "on no branch");
  const offBranch = git(vm.repo, "rev-parse", "HEAD");
  const third = join(vm.home, "shop-wt2");
  git(vm.repo, "worktree", "add", "-q", "--detach", third, "feat/x");
  const onBranch = git(third, "rev-parse", "HEAD");
  const taken = snapshot(vm.repo);
  const answer = parseVmBranches(askVm(vm.home).stdout);
  assert.equal(answer.ok, true, answer.error);
  assert.deepEqual(snapshot(vm.repo), taken, "the script only reads: refs, status, stashes and worktrees unchanged");
  assert.deepEqual(answer.dirty, [vm.tree]);
  assert.equal(answer.stash, true);
  assert.deepEqual(answer.detached, [
    { tree: vm.repo, sha: offBranch, onBranch: false },
    { tree: third, sha: onBranch, onBranch: true },
  ]);
});

test("PRN-R11 (B3): no checkout: said, with the marker", () => {
  const home = join(scratch, `home-${count++}`);
  mkdirSync(home);
  assert.deepEqual(parseVmBranches(askVm(home).stdout), { ok: true, checkout: false, branches: [], dirty: [], detached: [], stash: false });
});

test("PRN-R11 (B3): a read that fails (a worktree's folder gone, a broken ref) never gives an answer read as complete", () => {
  const gone = vmHome();
  rmSync(gone.tree, { recursive: true, force: true });
  const first = askVm(gone.home);
  assert.equal(parseVmBranches(first.stdout).ok, false, first.stdout);
  const broken = vmHome();
  writeFileSync(join(broken.repo, ".git", "refs", "heads", "bad"), "not a commit id\n");
  const second = askVm(broken.home);
  assert.equal(parseVmBranches(second.stdout).ok, false, second.stdout);
});

// Added after the risk review (new tests; the approved ones are unchanged).

test("PRN-R11 (review M1): in the VM's login shell (bash -lic) with hostile dotfiles (set -e, a git alias and function, noise), the same answer", () => {
  const vm = vmHome();
  writeFileSync(join(vm.home, ".bash_profile"), "set -e\ngit() { echo fake-git-function; }\nalias git='echo fake-git'\necho dotfiles noise\n");
  git(vm.repo, "switch", "-q", "--detach", "main");
  const tip = git(vm.repo, "rev-parse", "HEAD");
  const answer = spawnSync("bash", ["-lic", vmBranchesScript("shop")], { encoding: "utf8", env: cleanEnv({ HOME: vm.home }), timeout: 30_000 });
  const read = parseVmBranches(answer.stdout);
  assert.equal(read.ok, true, `${answer.stdout}\n${answer.stderr}`);
  assert.deepEqual(read.branches.map((branch) => branch.name), ["feat/x", "feat/y", "main"]);
  assert.deepEqual(read.detached, [{ tree: vm.repo, sha: tip, onBranch: true }]);
});

test("PRN-R11 (review M2, M3): a worktree path with a newline is a read not made, and the reason reaches stderr", () => {
  const vm = vmHome();
  mkdirSync(join(vm.home, "a"));
  git(join(vm.home, "a"), "init", "-q");
  git(vm.repo, "worktree", "add", "-q", "-b", "feat/z", join(vm.home, "a\nb"));
  const answer = askVm(vm.home);
  assert.equal(parseVmBranches(answer.stdout).ok, false, answer.stdout);
  assert.match(answer.stderr, /nbs-remove: an unexpected line in the worktree list/);
});

test("PRN-D17 (review B3): the files pull-vm-logs would leave, listed: a link and a file over the cap; none in a clean home", () => {
  const home = join(scratch, `home-${count++}`);
  const logs = join(home, ".agent-workflow", "logs", "shop");
  const projects = join(home, ".claude", "projects", "x");
  mkdirSync(logs, { recursive: true });
  mkdirSync(projects, { recursive: true });
  mkdirSync(join(home, "director", "shop"), { recursive: true });
  writeFileSync(join(logs, "small.log"), "fine\n");
  const ask = () => parseUnpulled(spawnSync("bash", ["-c", unpulledScript("shop")], { encoding: "utf8", env: cleanEnv({ HOME: home }), timeout: 30_000 }).stdout);
  assert.deepEqual(ask(), { ok: true, paths: [] });
  const big = openSync(join(projects, "big.jsonl"), "w");
  ftruncateSync(big, 201 * 1024 * 1024); // sparse: no disk used
  closeSync(big);
  symlinkSync("/etc/hostname", join(home, "director", "shop", "link"));
  assert.deepEqual(ask().paths.sort(), [".claude/projects/x/big.jsonl", "director/shop/link"]);
});

// --- The host's side (ADR-0015) ------------------------------------------------------------------------------------

/** A project's workspace: a mailbox with main and feat/x, its drops; the "VM"'s own clone with more work. */
const workspace = () => {
  const project = `w${count++}`;
  config.projects.push({ name: project });
  const paths = workspacePaths(config, project);
  for (const folder of [paths.userDrop, paths.factoryDrop]) mkdirSync(folder, { recursive: true });
  const seed = join(scratch, `seed-${project}`);
  mkdirSync(seed);
  git(seed, "init", "-q");
  git(seed, "commit", "-q", "--allow-empty", "-m", "first");
  git(seed, "switch", "-q", "-c", "feat/x");
  git(seed, "commit", "-q", "--allow-empty", "-m", "one");
  git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  const options = { bundle: () => bundleBranches(config, project), factoryUid: process.getuid() };
  return { project, paths, seed, options };
};

test("PRN-R11 (B5): each VM tip checked in staging, refreshed from factory's bundle: contained, behind, missing, another name", () => {
  const w = workspace();
  const pushed = git(w.seed, "rev-parse", "HEAD");
  const main = git(w.seed, "rev-parse", "main");
  git(w.seed, "commit", "-q", "--allow-empty", "-m", "two, not pushed");
  const ahead = git(w.seed, "rev-parse", "HEAD");
  const result = mailboxChecks(w.paths, [
    { name: "main", sha: main },
    { name: "feat/x", sha: pushed },
    { name: "feat/behind", sha: ahead },
    { name: "feat/only-in-vm", sha: pushed },
  ], w.options);
  assert.deepEqual(result.staging, { ok: true });
  assert.deepEqual(result.checks.map(({ name, contained }) => [name, contained]), [
    ["main", true],
    ["feat/x", true],
    ["feat/behind", false],
    ["feat/only-in-vm", false], // the same commit on another branch name doesn't count (R11: branch by branch)
  ]);
  const behind = mailboxChecks(w.paths, [{ name: "feat/x", sha: ahead }], w.options);
  assert.equal(behind.checks[0].contained, false, "a commit the mailbox doesn't have");
});

test("PRN-R11 (B5): a mailbox with no branch, or a bundle that can't be had, is a check not made (staging not ok), never a yes or a no", () => {
  const w = workspace();
  const empty = join(scratch, `empty-${count++}.git`);
  git(scratch, "init", "-q", "--bare", empty);
  rmSync(w.paths.mailbox, { recursive: true, force: true });
  git(scratch, "clone", "-q", "--bare", empty, w.paths.mailbox);
  const none = mailboxChecks(w.paths, [{ name: "main", sha: "a".repeat(40) }], w.options);
  assert.equal(none.staging.ok, false);
  assert.match(none.staging.error, /no branch yet/);
  assert.deepEqual(none.checks, []);
  const refused = mailboxChecks(w.paths, [{ name: "main", sha: "a".repeat(40) }], { ...w.options, bundle: () => ({ ok: false, error: "sudo: a password is required" }) });
  assert.equal(refused.staging.ok, false);
  assert.match(refused.staging.error, /password is required/);
});
