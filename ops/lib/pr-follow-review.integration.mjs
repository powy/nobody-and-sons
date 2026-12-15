// Integration test of the FLW-S7 review's fixes on scratch repos (FLW-R14, FLW-D16): a crafted commit never stops the
// run, only the director's exact form is pushed, a held branch is said once per tip. Same stand-ins as
// pr-follow.integration.mjs: a local bare `origin` for GitHub, bundleBranches as the current user for the wrapper.
// Prerequisites: git 2.38 or later on the PATH. Run: node --test ops/lib/pr-follow-review.integration.mjs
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
const ref = (gitDir, name) => git(scratch, `--git-dir=${gitDir}`, "rev-parse", "--verify", "--quiet", name);

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-pr-follow-review-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 8 }, (_, i) => ({ name: `p${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

const fresh = () => {
  const project = `p${count++}`;
  const paths = workspacePaths(config, project);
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
  git(scratch, "clone", "-q", origin, checkoutPath(config, project));
  const said = [];
  let bundles = 0;
  const options = { dryRun: false, unattended: true, bundle: () => ((bundles += 1), bundleBranches(config, project)), factoryUid: process.getuid(), say: (line) => said.push(line) };
  return { project, paths, origin, seed, options, said, bundles: () => bundles };
};
const commitFile = (p, file, message) => {
  writeFileSync(join(p.seed, file), `${file}\n`);
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", message);
  return git(p.seed, "rev-parse", "HEAD");
};
/** feat/cart sent to GitHub (an open PR), then main moved on GitHub and in the mailbox. */
const sentThenMainMoved = (p) => {
  git(p.seed, "checkout", "-q", "-b", "feat/cart");
  const sent = commitFile(p, "cart.txt", "feat: cart");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  git(p.seed, "push", "-q", p.origin, "feat/cart");
  git(p.seed, "checkout", "-q", "main");
  commitFile(p, "news.txt", "feat: news");
  git(p.seed, "push", "-q", p.origin, "main");
  git(p.seed, "push", "-q", p.paths.mailbox, "main");
  git(p.seed, "checkout", "-q", "feat/cart");
  return sent;
};
const toMailbox = (p) => git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");

test("FLW-R14 (review): a merge with an unrelated history is held, said, and never stops the run", () => {
  const p = fresh();
  const sent = sentThenMainMoved(p);
  git(p.seed, "checkout", "-q", "--orphan", "stray");
  commitFile(p, "stray.txt", "chore: stray");
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "merge", "-q", "--allow-unrelated-histories", "-m", "Merge branch 'main' into feat/cart", "stray");
  toMailbox(p);
  const result = followOpenPrs(config, p.project, p.options);
  assert.equal(result.ok, true, result.error);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), sent);
  assert.equal(result.held.length, 1);
  assert.match(p.said.join("\n"), /feat\/cart not brought up to date: .*send it with nbs pr/);
});

test("FLW-D16: a clean merge whose message carries more than the director's line is held", () => {
  const p = fresh();
  const sent = sentThenMainMoved(p);
  git(p.seed, "merge", "-q", "-m", "Merge branch 'main' into feat/cart", "-m", "Fixes #1", "main");
  toMailbox(p);
  const result = followOpenPrs(config, p.project, p.options);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), sent);
  assert.match(result.held[0].reason, /message isn't the director's/);
});

test("FLW-D16: a clean merge by someone other than the sent commit's committer is held", () => {
  const p = fresh();
  const sent = sentThenMainMoved(p);
  git(p.seed, "-c", "user.name=someone", "-c", "user.email=someone@else.invalid", "merge", "-q", "-m", "Merge branch 'main' into feat/cart", "main");
  toMailbox(p);
  const result = followOpenPrs(config, p.project, p.options);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), sent);
  assert.match(result.held[0].reason, /is not by t <t@t\.invalid>/);
});

test("FLW-R14 (by: user): a held branch is said once per tip, again when its tip moves; judged again without a bundle", () => {
  const p = fresh();
  sentThenMainMoved(p);
  commitFile(p, "more.txt", "feat: more");
  toMailbox(p);
  followOpenPrs(config, p.project, p.options);
  const second = followOpenPrs(config, p.project, p.options);
  const heldLines = () => p.said.filter((line) => line.includes("not brought up to date")).length;
  assert.equal(heldLines(), 1);
  assert.equal(p.bundles(), 1);
  assert.match(second.held[0].reason, /not a merge: new work/);
  commitFile(p, "again.txt", "feat: again");
  toMailbox(p);
  followOpenPrs(config, p.project, p.options);
  assert.equal(heldLines(), 2);
  assert.equal(p.bundles(), 2);
});