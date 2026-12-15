// Integration test of FLW-R1 on scratch repos: GitHub's main into the mailbox does nothing when main hasn't moved, and a
// failed fetch is said with nothing changed. GitHub is stood in for by a local bare `origin`, ADR-0015's take-main
// wrapper by a call to takeMain as the current user (tests can't use sudo).
// Prerequisites: git on the PATH. Run: node --test ops/lib/sync-main.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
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
const ref = (gitDir, name) => git(scratch, `--git-dir=${gitDir}`, "rev-parse", "--verify", "--quiet", name);

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-sync-main-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 8 }, (_, i) => ({ name: `p${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** origin (GitHub) and the mailbox at the same main; the user's checkout cloned from origin; takes counted. */
const current = () => {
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
  git(scratch, "clone", "-q", origin, checkout);
  const takes = [];
  const options = { dryRun: false, unattended: true, take: () => (takes.push(project), takeMain(config, project)), say: () => {} };
  return { project, paths, checkout, origin, seed, options, takes };
};

test("FLW-R1: main not moved on GitHub: nothing is bundled and factory is not asked", () => {
  const p = current();
  const result = runSync(config, p.project, p.options);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.moved, false);
  assert.deepEqual(p.takes, [], "no sudo call");
  assert.equal(existsSync(p.paths.mainBundle), false, "no bundle written");
});

test("FLW-R1: main moved on GitHub: the mailbox gets it, and the run says the new main", () => {
  const p = current();
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "Merge pull request #2 from me/feat/b");
  git(p.seed, "push", "-q", p.origin, "main");
  const result = runSync(config, p.project, p.options);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.moved, true);
  assert.equal(result.sha, ref(p.origin, "refs/heads/main"));
  assert.equal(ref(p.paths.mailbox, "refs/heads/main"), result.sha);
  assert.deepEqual(p.takes, [p.project]);
  const again = runSync(config, p.project, p.options);
  assert.deepEqual([again.ok, again.moved, p.takes.length], [true, false, 1], "the next run finds nothing to do");
});

test("FLW-R1: the mailbox's main packed (git gc): still read, still nothing to do", () => {
  const p = current();
  git(scratch, `--git-dir=${p.paths.mailbox}`, "pack-refs", "--all");
  const result = runSync(config, p.project, p.options);
  assert.deepEqual([result.ok, result.moved, p.takes.length], [true, false, 0]);
});

test("FLW-R1: GitHub unreachable: the run fails saying why, and nothing changes", () => {
  const p = current();
  const before = ref(p.paths.mailbox, "refs/heads/main");
  renameSync(p.origin, `${p.origin}.away`);
  const result = runSync(config, p.project, p.options);
  assert.equal(result.ok, false);
  assert.match(result.error, /GitHub's main can't be fetched/);
  assert.deepEqual(p.takes, []);
  assert.equal(ref(p.paths.mailbox, "refs/heads/main"), before);
});
