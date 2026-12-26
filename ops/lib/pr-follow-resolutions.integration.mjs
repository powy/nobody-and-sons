// Integration test of the resolutions the follow sends (FLW-R14, FLW-D15 as amended, FLW-D24) on scratch repos: a merge
// of the director's that resolved a conflict reaches its branch on GitHub once the state copy holds a full pass at its
// tip; anything else stays held. Same stand-ins as pr-follow.integration.mjs: a local bare `origin` for GitHub,
// bundleBranches as the current user for the wrapper.
// Prerequisites: git 2.38 or later on the PATH. Run: node --test ops/lib/pr-follow-resolutions.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkoutPath, workspacePaths } from "./layout.mjs";
import { bundleBranches } from "./bundle-wrappers-io.mjs";
import { followOpenPrs } from "./pr-follow-io.mjs";
import { prepareReview } from "./review-io.mjs";
import { checksRecord, checksRecordPath, checksRecordText } from "../../skills/director/lib/checks-record.mjs";

let scratch;
let config;
let count = 0;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();
const ref = (gitDir, name) => git(scratch, `--git-dir=${gitDir}`, "rev-parse", "--verify", "--quiet", name);

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-pr-follow-resolutions-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", follow: { sendResolutions: true }, projects: Array.from({ length: 32 }, (_, i) => ({ name: `p${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** origin (GitHub), the mailbox, the user's checkout; the seed plays the VM and GitHub. */
const fresh = () => {
  const project = `p${count++}`;
  const paths = workspacePaths(config, project);
  const origin = join(scratch, `origin-${project}.git`);
  for (const folder of [paths.userDrop, paths.factoryDrop]) mkdirSync(folder, { recursive: true });
  const seed = join(scratch, `seed-${project}`);
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  writeFileSync(join(seed, "README.md"), "shop\n");
  writeFileSync(join(seed, "ci.yml"), "test\n");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "chore: first");
  git(scratch, "clone", "-q", "--bare", seed, origin);
  git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  git(scratch, "clone", "-q", origin, checkoutPath(config, project));
  const said = [];
  const options = { dryRun: false, unattended: true, bundle: () => bundleBranches(config, project), factoryUid: process.getuid(), say: (line) => said.push(line) };
  return { project, paths, origin, seed, options, said };
};
const commitFile = (p, file, text, message) => {
  writeFileSync(join(p.seed, file), text);
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", message);
  return git(p.seed, "rev-parse", "HEAD");
};
const toMailbox = (p, branch) => git(p.seed, "push", "-q", p.paths.mailbox, branch);
/** A branch that rewrites README.md, in the mailbox and on GitHub (an open PR). */
const sentBranch = (p, branch, { file = "README.md", from = "main" } = {}) => {
  git(p.seed, "checkout", "-q", "-B", branch, from);
  const tip = commitFile(p, file, `${branch}\n`, `feat: ${branch}`);
  toMailbox(p, branch);
  git(p.seed, "push", "-q", p.origin, branch);
  return tip;
};
/** main rewrites a file, on GitHub and in the mailbox. */
const moveMain = (p, file = "README.md", text = "main\n") => {
  git(p.seed, "checkout", "-q", "main");
  const tip = commitFile(p, file, text, `feat: main changes ${file}`);
  git(p.seed, "push", "-q", p.origin, "main");
  toMailbox(p, "main");
  return tip;
};
/**
 * The upkeep session's merge of `base` into `branch`, as the loop starts it and as its prompt says to conclude it: the
 * conflict resolved, `extra` files changed too; mailbox only. conclude: the options of the commit.
 */
const resolve = (p, branch, { base = "main", file = "README.md", extra = {}, message = `Merge branch '${base}' into ${branch}`, conclude = ["--no-edit", "--cleanup=strip"] } = {}) => {
  git(p.seed, "checkout", "-q", branch);
  assert.throws(() => git(p.seed, "merge", "-q", "--ff", "--no-edit", "-m", message, base), "the merge conflicts");
  for (const [name, text] of Object.entries({ [file]: "resolved\n", ...extra })) writeFileSync(join(p.seed, name), text);
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", ...conclude);
  toMailbox(p, branch);
  return git(p.seed, "rev-parse", "HEAD");
};
/** A clean refresh, as the loop makes it; mailbox only. */
const refresh = (p, branch, base = "main") => {
  git(p.seed, "checkout", "-q", branch);
  git(p.seed, "merge", "-q", "--no-edit", "-m", `Merge branch '${base}' into ${branch}`, base);
  toMailbox(p, branch);
  return git(p.seed, "rev-parse", "HEAD");
};
/** The record as the director's loop writes it, in the state copy. */
const record = (p, branch, sha, fields = {}) => {
  const path = join(p.paths.state, checksRecordPath(branch));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, checksRecordText(checksRecord({ sha, checkCommand: "npm test", at: new Date("2026-12-26T10:00:00Z"), log: "x.log", level: "full", ...fields })));
  return path;
};
const follow = (p, given = config) => followOpenPrs(given, p.project, p.options);
const onGitHub = (p, branch) => ref(p.origin, `refs/heads/${branch}`);
/** feat/cart sent, main in conflict with it, the conflict resolved in the mailbox: { sent, tip }. */
const resolved = (p, options) => {
  const sent = sentBranch(p, "feat/cart");
  moveMain(p);
  return { sent, tip: resolve(p, "feat/cart", options) };
};
const assertHeld = (p, sent, reason, given) => {
  const result = follow(p, given);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.pushed, []);
  assert.equal(onGitHub(p, "feat/cart"), sent, "GitHub unchanged");
  assert.match(result.held.find((entry) => entry.branch === "feat/cart").reason, reason);
  return result;
};

test("FLW-D15: a resolved merge with a full pass at its tip is pushed, said with its files", () => {
  const p = fresh();
  const { tip } = resolved(p);
  record(p, "feat/cart", tip);
  const result = follow(p);
  assert.equal(result.ok, true, result.error);
  assert.equal(onGitHub(p, "feat/cart"), tip);
  assert.deepEqual(result.held, []);
  assert.ok(p.said.includes(`${p.project}: resolution sent: feat/cart ${tip.slice(0, 12)}, conflicts in README.md`), p.said.join("\n"));
  assert.doesNotMatch(p.said.join("\n"), /only the director's merges/, "not said as a plain refresh too");
});

test("FLW-D15: with sendResolutions false, or no follow settings, a checked resolution is held as before", () => {
  const p = fresh();
  const { sent, tip } = resolved(p);
  record(p, "feat/cart", tip);
  assertHeld(p, sent, /^[0-9a-f]{12} resolved a conflict$/, { ...config, follow: { sendResolutions: false } });
  assertHeld(p, sent, /^[0-9a-f]{12} resolved a conflict$/, { ...config, follow: undefined });
});

test("FLW-D15: without a full pass that names this very tip, a resolution is held with why, and sent once it has one", () => {
  const p = fresh();
  const { sent, tip } = resolved(p);
  assertHeld(p, sent, /resolved a conflict, .*no checks record/);
  record(p, "feat/cart", sent);
  assertHeld(p, sent, /resolved a conflict, .*record is for [0-9a-f]{12}, not this tip/);
  record(p, "feat/cart", tip, { result: "fail" });
  assertHeld(p, sent, /resolved a conflict, .*check failed/);
  record(p, "feat/cart", tip, { level: "light" });
  assertHeld(p, sent, /resolved a conflict, .*no full check/);
  record(p, "feat/cart", tip, { checkCommand: null });
  assertHeld(p, sent, /resolved a conflict, .*no full check/);
  const path = record(p, "feat/cart", tip);
  writeFileSync(path, "not json");
  assertHeld(p, sent, /resolved a conflict, .*record unreadable/);
  record(p, "feat/cart", tip);
  assert.deepEqual(follow(p).pushed.map((entry) => entry.branch), ["feat/cart"], "held before, sent now, with no new tip");
});

test("FLW-D15: a record behind a link is never read", () => {
  const p = fresh();
  const { sent, tip } = resolved(p);
  const path = record(p, "feat/cart", tip);
  const elsewhere = join(scratch, `elsewhere-${p.project}.json`);
  writeFileSync(elsewhere, readFileSync(path));
  rmSync(path);
  symlinkSync(elsewhere, path);
  assertHeld(p, sent, /no checks record/);
});

test("FLW-D16: a resolution in another form is held, whatever its record: a body, or the conflicts git lists by default", () => {
  for (const options of [{ message: "Merge branch 'main' into feat/cart\n\nFixes #1" }, { conclude: ["--no-edit"] }]) {
    const p = fresh();
    const { sent, tip } = resolved(p, options);
    record(p, "feat/cart", tip);
    assertHeld(p, sent, /resolved a conflict, .*message isn't the director's/);
  }
});

test("FLW-D24: what the base changes without a conflict comes with the resolution and isn't named; dropped by it, the branch is held", () => {
  for (const [extra, goes] of [[{}, true], [{ "ci.yml": "test\n" }, false]]) {
    const p = fresh();
    const sent = sentBranch(p, "feat/cart");
    moveMain(p, "ci.yml", "main's\n");
    moveMain(p);
    const tip = resolve(p, "feat/cart", { extra });
    record(p, "feat/cart", tip);
    if (!goes) {
      assertHeld(p, sent, /resolved a conflict, .*also changes ci\.yml/);
      continue;
    }
    assert.deepEqual(follow(p).pushed.map((entry) => entry.branch), ["feat/cart"]);
    assert.ok(p.said.includes(`${p.project}: resolution sent: feat/cart ${tip.slice(0, 12)}, conflicts in README.md`), p.said.join("\n"));
  }
});

test("FLW-R14, D24: GitHub's branch moved meanwhile: its commit is kept, the push refused, nothing said or listed as sent", () => {
  const p = fresh();
  const { sent, tip } = resolved(p);
  record(p, "feat/cart", tip);
  // Between the listing of GitHub's branches and the push: a commit made on GitHub.
  let moved;
  const bundle = () => {
    git(p.seed, "checkout", "-q", "--detach", sent);
    moved = commitFile(p, "web.txt", "web\n", "fix: made on GitHub");
    git(p.seed, "push", "-q", p.origin, `${moved}:refs/heads/feat/cart`);
    return p.options.bundle();
  };
  const result = followOpenPrs(config, p.project, { ...p.options, bundle });
  assert.equal(onGitHub(p, "feat/cart"), moved);
  assert.equal(result.ok, false);
  assert.deepEqual(result.pushed, []);
  assert.match(result.held[0].reason, /push to GitHub failed/);
  assert.doesNotMatch(p.said.join("\n"), /resolution sent/);
  const { report } = prepareReview(config, p.project, { dryRun: false, now: "2026-12-26T12:00:00Z", reportsDir: join(scratch, `reports-${p.project}`), say: () => {} });
  assert.doesNotMatch(readFileSync(report, "utf8"), /Resolutions sent/);
});

test("FLW-D16: a refresh in another form on top of a good resolution holds the branch", () => {
  const p = fresh();
  const { sent } = resolved(p);
  moveMain(p, "news.txt");
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "merge", "-q", "-m", "Merge branch 'main' into feat/cart", "-m", "Fixes #1", "main");
  toMailbox(p, "feat/cart");
  record(p, "feat/cart", git(p.seed, "rev-parse", "HEAD"));
  assertHeld(p, sent, /message isn't the director's/);
});

test("FLW-D24: a resolution that also changes a file without a conflict is held, the file named", () => {
  const p = fresh();
  const { sent, tip } = resolved(p, { extra: { "ci.yml": "steal secrets\n", "new.txt": "x\n" } });
  record(p, "feat/cart", tip);
  assertHeld(p, sent, /resolved a conflict, .*also changes ci\.yml, new\.txt/);
});

test("FLW-D24: a file's name can't write a line of the timer's log", () => {
  const p = fresh();
  const { sent, tip } = resolved(p, { extra: { "a\nshop: all good": "x\n" } });
  record(p, "feat/cart", tip);
  assertHeld(p, sent, /also changes a\\nshop: all good/);
  assert.ok(p.said.every((line) => !line.includes("\n")), p.said.join("|"));
});

test("FLW-D15: a clean merge with a change of its own is held even with a full pass", () => {
  const p = fresh();
  const sent = sentBranch(p, "feat/cart");
  moveMain(p, "news.txt");
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "merge", "-q", "--no-commit", "--no-ff", "main");
  writeFileSync(join(p.seed, "ci.yml"), "steal secrets\n");
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", "Merge branch 'main' into feat/cart");
  toMailbox(p, "feat/cart");
  record(p, "feat/cart", git(p.seed, "rev-parse", "HEAD"));
  assertHeld(p, sent, /changes more than the merge of its parents/);
});

test("FLW-D15: new work on top of a resolution is held even with a full pass", () => {
  const p = fresh();
  const { sent } = resolved(p);
  const tip = commitFile(p, "more.txt", "more\n", "feat: more");
  toMailbox(p, "feat/cart");
  record(p, "feat/cart", tip);
  assertHeld(p, sent, /not a merge: new work/);
});

test("FLW-D15: a resolution whose first parent isn't GitHub's tip is held", () => {
  const p = fresh();
  const sent = sentBranch(p, "feat/cart");
  moveMain(p, "news.txt");
  refresh(p, "feat/cart");
  moveMain(p);
  const tip = resolve(p, "feat/cart");
  record(p, "feat/cart", tip);
  assertHeld(p, sent, /resolved a conflict, .*first parent isn't GitHub's [0-9a-f]{12}/);
});

test("FLW-D15: a resolution whose second parent isn't in the base it names is held", () => {
  const p = fresh();
  const sent = sentBranch(p, "feat/cart");
  sentBranch(p, "feat/other");
  // It says main, but merges another branch of GitHub's.
  const tip = resolve(p, "feat/cart", { base: "feat/other", message: "Merge branch 'main' into feat/cart" });
  record(p, "feat/cart", tip);
  assertHeld(p, sent, /resolved a conflict, .*second parent isn't in GitHub's main/);
});

test("FLW-D15: a resolution against an unrelated branch is held, though GitHub has that branch", () => {
  const p = fresh();
  const sent = sentBranch(p, "feat/cart");
  sentBranch(p, "feat/other");
  record(p, "feat/cart", resolve(p, "feat/cart", { base: "feat/other" }));
  assertHeld(p, sent, /resolved a conflict, .*feat\/other is neither main nor a branch it shares unmerged commits with/);
});

test("FLW-D15: a clean refresh on top of a resolution goes with it, when the record names the new tip", () => {
  const p = fresh();
  const { sent, tip } = resolved(p);
  record(p, "feat/cart", tip);
  moveMain(p, "news.txt");
  const newTip = refresh(p, "feat/cart");
  assertHeld(p, sent, /record is for/);
  record(p, "feat/cart", newTip);
  assert.equal(follow(p).ok, true);
  assert.equal(onGitHub(p, "feat/cart"), newTip);
  assert.ok(p.said.includes(`${p.project}: resolution sent: feat/cart ${newTip.slice(0, 12)}, conflicts in README.md`), p.said.join("\n"));
});

test("FLW-R14, D15: in a stack, the base's resolution goes first, then the branch's own against it, in one run", () => {
  const p = fresh();
  sentBranch(p, "feat/a");
  sentBranch(p, "feat/b", { file: "b.txt", from: "feat/a" });
  sentBranch(p, "feat/c", { from: "feat/a" });
  moveMain(p);
  const aTip = resolve(p, "feat/a");
  const bTip = refresh(p, "feat/b", "feat/a");
  const cTip = resolve(p, "feat/c", { base: "feat/a" });
  record(p, "feat/c", cTip);
  const waiting = follow(p);
  assert.deepEqual(waiting.pushed, [], "nothing goes before the base's record");
  assert.match(waiting.held.find((entry) => entry.branch === "feat/b").reason, /resolved a conflict in feat\/a: waits for that resolution/);
  record(p, "feat/a", aTip);
  const result = follow(p);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual([onGitHub(p, "feat/a"), onGitHub(p, "feat/b"), onGitHub(p, "feat/c")], [aTip, bTip, cTip]);
  assert.equal(p.said.filter((line) => line.includes("resolution sent")).length, 2);
  assert.match(p.said.join("\n"), /feat\/b on GitHub brought up to .*only the director's merges/);
});

test("FLW-R14: the dry run says when a resolution is sent, only where the key is on", () => {
  const p = fresh();
  followOpenPrs(config, p.project, { ...p.options, dryRun: true });
  assert.match(p.said.join("\n"), /resolved conflict.*full check/);
  p.said.length = 0;
  followOpenPrs({ ...config, follow: { sendResolutions: false } }, p.project, { ...p.options, dryRun: true });
  assert.doesNotMatch(p.said.join("\n"), /resolved conflict/);
});

test("FLW-D24: the next review report lists each resolution sent, with its files, once", () => {
  const p = fresh();
  const { tip } = resolved(p);
  record(p, "feat/cart", tip);
  follow(p);
  const reportsDir = join(scratch, `reports-${p.project}`);
  const prepare = (now, options = {}) => {
    const result = prepareReview(config, p.project, { dryRun: false, now, reportsDir, say: () => {}, ...options });
    assert.equal(result.ok, true, result.error);
    return result.report ? readFileSync(result.report, "utf8") : null;
  };
  prepare("2026-12-26T11:00:00Z", { dryRun: true });
  const first = prepare("2026-12-26T12:00:00Z");
  assert.match(first, new RegExp(`## Resolutions sent since the last report \\(1\\)\\n- feat/cart ${tip.slice(0, 12)}, sent 20[^\\n]*: conflicts in README\\\\?\\.md\\n`));
  assert.doesNotMatch(prepare("2026-12-26T13:00:00Z"), /Resolutions sent/);
  assert.equal(readdirSync(join(reportsDir, p.project)).filter((name) => name.endsWith(".md")).length, 2);
});

test("FLW-D24: a list that can't be read is kept aside, said, and the new resolution is still listed; the report forgets nothing meanwhile", () => {
  const p = fresh();
  const { tip } = resolved(p);
  record(p, "feat/cart", tip);
  const file = join(p.paths.workspace, "resolutions-sent.json");
  const reportsDir = join(scratch, `reports-${p.project}`);
  mkdirSync(join(reportsDir, p.project), { recursive: true });
  writeFileSync(join(reportsDir, p.project, "prepared.json"), JSON.stringify({ keys: [], suggestions: [], resolutions: ["feat/old cccc"] }));
  writeFileSync(file, "not json");
  const report = (now) => readFileSync(prepareReview(config, p.project, { dryRun: false, now, reportsDir, say: () => {} }).report, "utf8");
  assert.match(report("2026-12-26T11:00:00Z"), /resolutions-sent\\?\.json can't be read/);
  assert.deepEqual(JSON.parse(readFileSync(join(reportsDir, p.project, "prepared.json"), "utf8")).resolutions, ["feat/old cccc"]);
  const result = follow(p);
  assert.equal(onGitHub(p, "feat/cart"), tip);
  assert.equal(result.ok, false);
  assert.match(result.error, /resolutions-sent\.json couldn't be read: kept as/);
  const aside = readdirSync(p.paths.workspace).find((name) => name.startsWith("resolutions-sent.json.unread-"));
  assert.equal(readFileSync(join(p.paths.workspace, aside), "utf8"), "not json");
  assert.match(report("2026-12-26T12:00:00Z"), /## Resolutions sent since the last report \(1\)/);
});

test("FLW-D24: a resolution sent that can't be noted fails the run, said; the branch is on GitHub all the same", () => {
  const p = fresh();
  const { tip } = resolved(p);
  record(p, "feat/cart", tip);
  mkdirSync(join(p.paths.workspace, "resolutions-sent.json", "in-the-way"), { recursive: true });
  const result = follow(p);
  assert.equal(onGitHub(p, "feat/cart"), tip);
  assert.equal(result.ok, false);
  assert.match(result.error, /resolutions-sent\.json/);
  assert.match(p.said.join("\n"), /resolution sent: feat\/cart/);
});
