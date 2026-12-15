// Integration test of FLW-R15 (FLW-S8), the host's side: factory's wrapper retires merged branches from the mailbox.
// Run as the current user (who owns the scratch mailbox, as factory owns the real one); no sudo.
// Prerequisites: git 2.38 or later on the PATH. Run: node --test ops/lib/retire.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workspacePaths } from "./layout.mjs";
import { retireMerged } from "./retire-io.mjs";

let scratch;
let config;
let count = 0;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();
const has = (mailbox, branch) => spawnSync("git", ["--git-dir", mailbox, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { env: cleanEnv() }).status === 0;

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-retire-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 16 }, (_, i) => ({ name: `p${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A mailbox with main; the seed plays the VM (branches) and GitHub (main's merges). */
const fresh = () => {
  const project = `p${count++}`;
  const paths = workspacePaths(config, project);
  mkdirSync(join(paths.mailbox, ".."), { recursive: true });
  const seed = join(scratch, `seed-${project}`);
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  writeFileSync(join(seed, "README.md"), "shop\n");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "chore: first");
  git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  return { project, mailbox: paths.mailbox, seed };
};
const work = (p, branch, file, from = "main") => {
  git(p.seed, "checkout", "-q", "-B", branch, from);
  writeFileSync(join(p.seed, file), `${branch}\n`);
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", `feat: ${branch}`);
  git(p.seed, "push", "-q", p.mailbox, branch);
  return git(p.seed, "rev-parse", "HEAD");
};
/** The PR merged on GitHub, main brought into the mailbox (S1). */
const mergeIntoMain = (p, ref) => {
  git(p.seed, "checkout", "-q", "main");
  git(p.seed, "merge", "-q", "--no-ff", "-m", "Merge pull request #1", ref);
  git(p.seed, "push", "-q", p.mailbox, "main");
};

test("FLW-R15: a merged branch is retired from the mailbox, said; main and unmerged branches stay", () => {
  const p = fresh();
  const tip = work(p, "feat/a", "a.txt");
  work(p, "feat/b", "b.txt");
  mergeIntoMain(p, "feat/a");
  const result = retireMerged(config, p.project);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.retired, [{ branch: "feat/a", tip }]);
  assert.equal(has(p.mailbox, "feat/a"), false);
  assert.equal(has(p.mailbox, "feat/b"), true);
  assert.equal(has(p.mailbox, "main"), true);
  assert.deepEqual(retireMerged(config, p.project).retired, [], "nothing left to retire");
});

test("FLW-D17: a branch refreshed after it was sent, then merged at its earlier tip, is retired", () => {
  const p = fresh();
  const sent = work(p, "feat/a", "a.txt");
  work(p, "feat/news", "news.txt");
  mergeIntoMain(p, "feat/news");
  git(p.seed, "checkout", "-q", "feat/a");
  git(p.seed, "merge", "-q", "-m", "Merge branch 'main' into feat/a", "main");
  git(p.seed, "push", "-q", p.mailbox, "feat/a");
  mergeIntoMain(p, sent);
  const result = retireMerged(config, p.project);
  assert.equal(result.ok, true, result.error);
  assert.ok(result.retired.some((entry) => entry.branch === "feat/a"));
  assert.equal(has(p.mailbox, "feat/a"), false);
});

test("FLW-D17: a merged branch with new work since, or a merge carrying its own change, is kept with the reason", () => {
  const p = fresh();
  const sent = work(p, "feat/a", "a.txt");
  mergeIntoMain(p, sent);
  work(p, "feat/a", "more.txt", "feat/a");
  const kept = retireMerged(config, p.project);
  assert.equal(has(p.mailbox, "feat/a"), true);
  assert.match(kept.kept.find((entry) => entry.branch === "feat/a").reason, /not a merge: new work/);

  const q = fresh();
  const qSent = work(q, "feat/c", "c.txt");
  mergeIntoMain(q, qSent);
  git(q.seed, "checkout", "-q", "feat/c");
  work(q, "feat/news", "news.txt");
  mergeIntoMain(q, "feat/news");
  git(q.seed, "checkout", "-q", "feat/c");
  git(q.seed, "merge", "-q", "--no-ff", "--no-commit", "main");
  writeFileSync(join(q.seed, "extra.txt"), "slipped in\n");
  git(q.seed, "add", ".");
  git(q.seed, "commit", "-q", "-m", "Merge branch 'main' into feat/c");
  git(q.seed, "push", "-q", q.mailbox, "feat/c");
  const result = retireMerged(config, q.project);
  assert.equal(has(q.mailbox, "feat/c"), true);
  assert.match(result.kept.find((entry) => entry.branch === "feat/c").reason, /changes more than the merge of its parents/);
});

test("FLW-R15: a stack's lower branch merged is retired; the upper branch, unmerged, stays", () => {
  const p = fresh();
  const aTip = work(p, "feat/a", "a.txt");
  work(p, "feat/b", "b.txt", "feat/a");
  mergeIntoMain(p, aTip);
  const result = retireMerged(config, p.project);
  assert.deepEqual(result.retired.map((entry) => entry.branch), ["feat/a"]);
  assert.equal(has(p.mailbox, "feat/b"), true);
});

test("FLW-R15: a mailbox with only main: nothing retired, no error", () => {
  const p = fresh();
  const result = retireMerged(config, p.project);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.retired, []);
});
