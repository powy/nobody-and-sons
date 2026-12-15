// Integration test of FLW-R14 (FLW-S7) on scratch repos: a branch on GitHub follows its mailbox tip when the tip adds
// only the director's merges. GitHub is stood in for by a local bare `origin`, ADR-0015's bundle wrapper by a call to
// bundleBranches as the current user (tests can't use sudo), factory's uid by the current user's.
// Prerequisites: git 2.38 or later on the PATH. Run: node --test ops/lib/pr-follow.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkoutPath, workspacePaths } from "./layout.mjs";
import { bundleBranches } from "./bundle-wrappers-io.mjs";
import { followOpenPrs } from "./pr-follow-io.mjs";

let scratch;
let config;
let count = 0;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();
const ref = (gitDir, name) => {
  try {
    return git(scratch, `--git-dir=${gitDir}`, "rev-parse", "--verify", "--quiet", name);
  } catch {
    return null;
  }
};

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-pr-follow-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 32 }, (_, i) => ({ name: `p${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** origin (GitHub) and the mailbox with main; the user's checkout cloned from origin; the seed plays the VM and GitHub. */
const fresh = () => {
  const project = `p${count++}`;
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  const origin = join(scratch, `origin-${project}.git`);
  for (const folder of [paths.userDrop, paths.factoryDrop]) mkdirSync(folder, { recursive: true });
  const seed = join(scratch, `seed-${project}`);
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  writeFileSync(join(seed, "README.md"), "shop\n");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "chore: first");
  git(scratch, "clone", "-q", "--bare", seed, origin);
  git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  git(scratch, "clone", "-q", origin, checkout);
  let bundles = 0;
  const said = [];
  const options = { dryRun: false, unattended: true, bundle: () => ((bundles += 1), bundleBranches(config, project)), factoryUid: process.getuid(), say: (line) => said.push(line) };
  return { project, paths, checkout, origin, seed, options, said, bundles: () => bundles };
};

const commitFile = (p, file, text, message) => {
  writeFileSync(join(p.seed, file), text);
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", message);
  return git(p.seed, "rev-parse", "HEAD");
};
/** The agent's work on a branch, pushed to the mailbox and sent to GitHub by nbs pr (an open PR). */
const sentBranch = (p, branch, file, from = "main") => {
  git(p.seed, "checkout", "-q", "-B", branch, from);
  const tip = commitFile(p, file, `${branch}\n`, `feat: ${branch}`);
  git(p.seed, "push", "-q", p.paths.mailbox, branch);
  git(p.seed, "push", "-q", p.origin, branch);
  return tip;
};
/** main moves on GitHub, and S1 brings it into the mailbox. */
const moveMain = (p, file) => {
  git(p.seed, "checkout", "-q", "main");
  commitFile(p, file, "main\n", `feat: main gets ${file}`);
  git(p.seed, "push", "-q", p.origin, "main");
  git(p.seed, "push", "-q", p.paths.mailbox, "main");
};
/** The director's refresh (FLW-R4): the base merged into the branch, pushed to the mailbox only. */
const refresh = (p, branch, base = "main") => {
  git(p.seed, "checkout", "-q", branch);
  git(p.seed, "merge", "-q", "--no-edit", "-m", `Merge branch '${base}' into ${branch}`, base);
  git(p.seed, "push", "-q", p.paths.mailbox, branch);
  return git(p.seed, "rev-parse", "HEAD");
};

test("FLW-R14: a sent branch refreshed with main in the mailbox: its branch on GitHub (its open PR) gets the new tip, said", () => {
  const p = fresh();
  sentBranch(p, "feat/cart", "cart.txt");
  moveMain(p, "news.txt");
  const tip = refresh(p, "feat/cart");
  const result = followOpenPrs(config, p.project, p.options);
  assert.equal(result.ok, true, result.error);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), tip);
  assert.deepEqual(result.pushed.map((entry) => entry.branch), ["feat/cart"]);
  assert.match(p.said.join("\n"), /feat\/cart on GitHub brought up to/);
  // Nothing new: nothing pushed again.
  const again = followOpenPrs(config, p.project, p.options);
  assert.deepEqual(again.pushed, []);
});

test("FLW-R14: new work on a sent branch is never pushed by the timer: it waits for nbs pr", () => {
  const p = fresh();
  const sent = sentBranch(p, "feat/cart", "cart.txt");
  git(p.seed, "checkout", "-q", "feat/cart");
  commitFile(p, "more.txt", "more\n", "feat: more cart");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const result = followOpenPrs(config, p.project, p.options);
  assert.equal(result.ok, true, result.error);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), sent, "GitHub unchanged");
  assert.match(result.held.find((entry) => entry.branch === "feat/cart").reason, /not a merge: new work/);
});

test("FLW-R14: a merge commit carrying a change of its own is held (the VM is not trusted)", () => {
  const p = fresh();
  const sent = sentBranch(p, "feat/cart", "cart.txt");
  moveMain(p, "news.txt");
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "merge", "-q", "--no-commit", "main");
  writeFileSync(join(p.seed, ".github-workflow.yml"), "steal: secrets\n");
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", "Merge branch 'main' into feat/cart");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const result = followOpenPrs(config, p.project, p.options);
  assert.equal(result.ok, true, result.error);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), sent);
  assert.match(result.held[0].reason, /changes more than the merge of its parents/);
});

test("FLW-R14: a merge that resolved a conflict is held", () => {
  const p = fresh();
  const sent = sentBranch(p, "feat/cart", "README.md");
  moveMain(p, "README.md");
  git(p.seed, "checkout", "-q", "feat/cart");
  try {
    git(p.seed, "merge", "-q", "--no-edit", "main");
  } catch {}
  writeFileSync(join(p.seed, "README.md"), "resolved\n");
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "--no-edit");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const result = followOpenPrs(config, p.project, p.options);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), sent);
  assert.match(result.held[0].reason, /resolved a conflict/);
});

test("FLW-R14: a stack follows in one run: the lower branch's refresh, then the upper one's merge of it", () => {
  const p = fresh();
  sentBranch(p, "feat/a", "a.txt");
  sentBranch(p, "feat/b", "b.txt", "feat/a");
  moveMain(p, "news.txt");
  const aTip = refresh(p, "feat/a");
  const bTip = refresh(p, "feat/b", "feat/a");
  const result = followOpenPrs(config, p.project, p.options);
  assert.equal(result.ok, true, result.error);
  assert.equal(ref(p.origin, "refs/heads/feat/a"), aTip);
  assert.equal(ref(p.origin, "refs/heads/feat/b"), bTip);
});

test("FLW-R14: a branch merged on GitHub, a branch GitHub never had, and a branch GitHub has ahead are left alone", () => {
  const p = fresh();
  const merged = sentBranch(p, "feat/old", "old.txt");
  git(p.seed, "checkout", "-q", "main");
  git(p.seed, "merge", "-q", "--no-ff", "-m", "Merge pull request #1", "feat/old");
  git(p.seed, "push", "-q", p.origin, "main");
  git(p.seed, "push", "-q", p.paths.mailbox, "main");
  refresh(p, "feat/old");
  git(p.seed, "checkout", "-q", "-B", "feat/local", "main");
  commitFile(p, "local.txt", "x\n", "feat: local");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/local");
  const ahead = sentBranch(p, "feat/ahead", "ahead.txt");
  git(p.seed, "checkout", "-q", "feat/ahead");
  commitFile(p, "host.txt", "x\n", "fix: made on the host");
  git(p.seed, "push", "-q", p.origin, "feat/ahead");
  const result = followOpenPrs(config, p.project, p.options);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.pushed, []);
  assert.equal(ref(p.origin, "refs/heads/feat/old"), merged);
  assert.equal(ref(p.origin, "refs/heads/feat/local"), null);
  assert.notEqual(ref(p.origin, "refs/heads/feat/ahead"), ahead, "GitHub's own commit kept");
  assert.match(result.held.find((entry) => entry.branch === "feat/ahead").reason, /GitHub's .* isn't in the mailbox's|ahead/);
});

test("FLW-R14: with no branch on GitHub but main, nothing is bundled", () => {
  const p = fresh();
  const result = followOpenPrs(config, p.project, p.options);
  assert.equal(result.ok, true, result.error);
  assert.equal(p.bundles(), 0, "factory not asked");
});

test("FLW-R14: the dry run says its steps and changes nothing", () => {
  const p = fresh();
  const sent = sentBranch(p, "feat/cart", "cart.txt");
  moveMain(p, "news.txt");
  refresh(p, "feat/cart");
  const result = followOpenPrs(config, p.project, { ...p.options, dryRun: true });
  assert.equal(result.ok, true, result.error);
  assert.equal(p.bundles(), 0);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), sent);
  assert.match(p.said.join("\n"), /git push/);
});
