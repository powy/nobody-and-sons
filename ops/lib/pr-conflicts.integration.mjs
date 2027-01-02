// Integration test of the conflicts between the branches of a batch (SND-R13), as nbs pr --check, --ready and --prepare
// say them, on scratch repos: GitHub stood in for by a local bare `origin`, gh by a stub that lists those of
// prs.json, ADR-0015's wrapper by a call to bundleBranches as the current user, factory's uid by the current user's.
// Prerequisites: git 2.38 or later on the PATH. Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { checkoutPath, instanceFolder, userStatePaths, workspacePaths } from "./layout.mjs";
import { bundleBranches } from "./bundle-wrappers-io.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";
import { runApprove } from "./pr-approve-io.ts";
import { runBatch } from "./pr-batch-io.mjs";
import { runCheck } from "./pr-check-io.ts";
import { runPrepare } from "./pr-prepare-io.ts";
import { runReady } from "./pr-ready-io.ts";

let scratch;
let config;
let count = 0;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();
const executable = (path, lines) => (writeFileSync(path, ["#!/bin/sh", ...lines, ""].join("\n"), { mode: 0o755 }), path);

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-conflicts-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: [] };
  // install-host makes it on a real host.
  mkdirSync(instanceFolder(config), { recursive: true });
});
after(() => rmSync(scratch, { recursive: true, force: true }));

const LINES = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
/** shared.txt with some lines replaced: { <line number>: text }. */
const shared = (changes = {}) => `${LINES.map((line, index) => changes[index + 1] ?? line).join("\n")}\n`;

/** A project whose main holds shared.txt: origin (GitHub), the checkout cloned from it, and the mailbox. */
const fresh = () => {
  const project = `p${count++}`;
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  const [origin, tools, seed] = ["origin", "tools", "seed"].map((name) => join(scratch, `${name}-${project}`));
  for (const folder of [tools, paths.userDrop, paths.factoryDrop, seed]) mkdirSync(folder, { recursive: true });
  git(seed, "init", "-q", "-b", "main");
  writeFileSync(join(seed, "shared.txt"), shared());
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "chore: first");
  git(scratch, "clone", "-q", "--bare", seed, origin);
  git(scratch, "clone", "-q", origin, checkout);
  git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  const gh = executable(join(tools, "gh"), [`if [ "$2" = list ]; then cat ${join(tools, "prs.json")} 2>/dev/null || echo "[]"; else echo https://example.invalid/me/shop/pull/1; fi`]);
  return { project, paths, checkout, origin, tools, seed, options: { bundle: () => bundleBranches(config, project), factoryUid: process.getuid(), gh, sync: () => ({ ok: true }) } };
};

/** A branch of the mailbox made from `from`, with one commit that writes `files` (path → content; null: removed). */
const addBranch = (p, name, files, from = "main") => {
  git(p.seed, "checkout", "-q", "-b", name, from);
  for (const [path, content] of Object.entries(files)) {
    if (content === null) rmSync(join(p.seed, path));
    else {
      mkdirSync(dirname(join(p.seed, path)), { recursive: true });
      writeFileSync(join(p.seed, path), content);
    }
  }
  git(p.seed, "add", "-A");
  git(p.seed, "commit", "-q", "-m", `${name.split("/")[0]}(shop): change ${name.split("/")[1]}`);
  git(p.seed, "push", "-q", p.paths.mailbox, name);
};
/** main moved on, in the mailbox and on GitHub. */
const moveMain = (p, content) => {
  git(p.seed, "checkout", "-q", "main");
  writeFileSync(join(p.seed, "shared.txt"), content);
  git(p.seed, "commit", "-q", "-am", "chore: main moves");
  for (const remote of [p.paths.mailbox, p.origin]) git(p.seed, "push", "-q", remote, "main");
};
/** A full check passed at the branch's tip, in the state copy. */
const passed = (p, ...names) => {
  for (const name of names) {
    const path = join(p.paths.state, "checks", `${name}.json`);
    mkdirSync(dirname(path), { recursive: true });
    const sha = git(scratch, `--git-dir=${p.paths.mailbox}`, "rev-parse", `refs/heads/${name}`);
    writeFileSync(path, JSON.stringify({ sha, result: "pass", kind: "full", level: "full", at: new Date(Date.now() - 60_000).toISOString(), log: "" }));
  }
};
const sentTo = (p) => git(scratch, `--git-dir=${p.origin}`, "for-each-ref", "--format=%(refname:short)", "refs/heads/").split("\n").filter((name) => name !== "main");

const checking = (p, names = []) => {
  const said = [];
  const result = runCheck(config, p.project, names, { ...p.options, say: (line) => said.push(line) });
  return { result, said };
};
const documentOf = (p, names = []) => {
  const documents = [];
  const notes = [];
  const result = runCheck(config, p.project, names, { ...p.options, say: (line) => notes.push(line), sayDocument: (document) => documents.push(document) });
  assert.equal(documents.length, 1, result.error);
  return { branches: new Map(documents[0].branches.map((branch) => [branch.branch, branch])), notes, result };
};
/** The lines under one branch of the list. */
const under = (said, name) => {
  const start = said.findIndex((line) => line.startsWith(`${name}  `));
  const rest = said.slice(start + 1);
  const end = rest.findIndex((line) => !line.startsWith("  "));
  return start < 0 ? [] : rest.slice(0, end < 0 ? undefined : end);
};
const conflictsSaid = (said) => said.filter((line) => /conflict/.test(line) && !/not ready:/.test(line));
const preparing = (p, names) => {
  const said = [];
  const result = runPrepare(config, p.project, names, { ...p.options, dryRun: false, say: (line) => said.push(line) });
  const digest = said.at(-1)?.match(/^digest: ([0-9a-f]{64})$/)?.[1];
  return { result, said, digest, plan: digest && JSON.parse(readFileSync(join(userStatePaths(config, process.env, homedir()).sent, p.project, "plans", `${digest}.json`), "utf8")) };
};

/** All that a merge could leave in the staging repo: its files, packs aside, its branches, HEAD and its count of objects. */
const stagingState = ({ paths: { staging } }) => ({
  files: readdirSync(staging, { recursive: true }).filter((path) => !path.startsWith(join("objects", "pack"))).toSorted(),
  head: readFileSync(join(staging, "HEAD"), "utf8"),
  refs: git(scratch, `--git-dir=${staging}`, "for-each-ref"),
  objects: git(scratch, `--git-dir=${staging}`, "count-objects", "-v").split("\n").filter((line) => /^(count|in-pack|garbage):/.test(line)),
});

test("SND-R13: two branches that change the same lines are named together; the staging repo and the checkout are left as they were", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  addBranch(p, "feat/b", { "shared.txt": shared({ 3: "from b" }) });
  passed(p, "feat/a", "feat/b");
  // A send's dry run fills the staging repo and merges nothing.
  assert.equal(runBatch(config, p.project, ["feat/a", "feat/b"], { ...p.options, dryRun: true, confirm: () => false, say: () => {} }).ok, true);
  const before = [stagingState(p), git(p.checkout, "status", "--porcelain"), git(p.checkout, "for-each-ref")];

  const { result, said } = checking(p);
  assert.equal(result.ok, true, "a conflict is no problem: the check exits 0");
  assert.deepEqual(under(said, "feat/b").slice(-2), ["  conflicts with feat/a in shared.txt", "  not ready: conflicts with feat/a"]);
  assert.equal(under(said, "feat/a").at(-1), "  ready");
  assert.deepEqual(conflictsSaid(said), ["  conflicts with feat/a in shared.txt"]);
  assert.equal(said.at(-1), "1 ready, 1 not ready");
  assert.deepEqual([stagingState(p), git(p.checkout, "status", "--porcelain"), git(p.checkout, "for-each-ref")], before);
  assert.deepEqual(conflictsSaid(checking(p, ["feat/b"]).said), [], "only the branches named are merged");
});

test("SND-R13: a clean batch says nothing of conflicts", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  addBranch(p, "feat/b", { "shared.txt": shared({ 15: "from b" }) });
  const { said } = checking(p);
  assert.doesNotMatch(said.join("\n"), /conflict/);
  const { branches, notes } = documentOf(p);
  assert.deepEqual([...branches.values()].map(({ conflicts }) => conflicts), [[], []]);
  assert.deepEqual(notes, []);
});

test("SND-R13: a branch that conflicts with main alone names main, and keeps no other branch out", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  moveMain(p, shared({ 3: "from main" }));
  addBranch(p, "feat/b", { "shared.txt": shared({ 3: "from b, on the new main" }) });
  const { said } = checking(p);
  assert.ok(under(said, "feat/a").includes("  conflicts with main in shared.txt"), said.join("\n"));
  assert.deepEqual(conflictsSaid(said), ["  conflicts with main in shared.txt"]);
});

test("SND-R13, SND-R4: the document gives each conflict with its first five files and the count of the others, their names as they are", () => {
  const p = fresh();
  const files = (from) => Object.fromEntries(["new\nline", "b", "c", "d", "e", "f", "g"].map((name) => [`x/${name}`, `${from}\n`]));
  addBranch(p, "feat/a", files("a"));
  addBranch(p, "feat/b", files("b"));
  const { branches, result } = documentOf(p);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(branches.get("feat/a").conflicts, []);
  const [conflict, ...others] = branches.get("feat/b").conflicts;
  assert.deepEqual([conflict.with, conflict.files.length, conflict.more, others.length], ["feat/a", 5, 2, 0]);
  assert.ok(branches.get("feat/b").notReady.includes("conflicts with feat/a"));
  assert.equal(branches.get("feat/b").ready, false);

  // A file's name makes no line of its own in the list.
  const alone = fresh();
  addBranch(alone, "feat/a", { "x\n  ready": "a\n" });
  addBranch(alone, "feat/b", { "x\n  ready": "b\n" });
  assert.deepEqual(documentOf(alone).branches.get("feat/b").conflicts, [{ with: "feat/a", files: ["x\n  ready"], more: 0 }]);
  const { said } = checking(alone);
  assert.ok(said.every((line) => !line.includes("\n") && line !== "  ready"), said.join("\n"));
});

test("SND-R13, SND-R5: --ready leaves the conflicting branch out with its reason and sends the other", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  addBranch(p, "feat/b", { "shared.txt": shared({ 3: "from b" }) });
  passed(p, "feat/a", "feat/b");
  const asked = [];
  const result = runReady(config, p.project, { ...p.options, dryRun: false, confirm: (lines) => (asked.push(...lines), true), say: () => {} });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(sentTo(p), ["feat/a"]);
  const leftOut = asked.find((line) => line.startsWith("    feat/b: ")) ?? "";
  assert.match(leftOut, /conflicts with feat\/a/);
  assert.match(leftOut, /shared\.txt/);
});

test("SND-R13, SND-Q10: a branch that can't go never pushes out one that can, whatever their order; --check and --ready agree", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  addBranch(p, "feat/b", { "shared.txt": shared({ 3: "from b" }) });
  passed(p, "feat/b");
  const { said } = checking(p);
  assert.ok(under(said, "feat/a").includes("  conflicts with feat/b in shared.txt"), said.join("\n"));
  assert.equal(under(said, "feat/b").at(-1), "  ready");
  assert.equal(runReady(config, p.project, { ...p.options, dryRun: false, confirm: () => true, say: () => {} }).ok, true);
  assert.deepEqual(sentTo(p), ["feat/b"]);
});

test("SND-R13: in a stack of three whose second branch conflicts, the first is merged, the second has the line, the third waits for its base", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  addBranch(p, "feat/one", { "one.txt": "one\n" });
  addBranch(p, "feat/two", { "shared.txt": shared({ 3: "from two" }) }, "feat/one");
  addBranch(p, "feat/three", { "three.txt": "three\n" }, "feat/two");
  // It conflicts with feat/one alone: the stack's bottom is merged though its top isn't.
  addBranch(p, "fix/late", { "one.txt": "late\n" });
  passed(p, "feat/a", "feat/one", "feat/two", "feat/three", "fix/late");
  const { said } = checking(p);
  assert.equal(under(said, "feat/one").at(-1), "  ready");
  assert.ok(under(said, "feat/two").includes("  conflicts with feat/a in shared.txt"), said.join("\n"));
  assert.equal(under(said, "feat/three").at(-1), "  not ready: its base feat/two isn't ready");
  assert.ok(under(said, "fix/late").includes("  conflicts with feat/one in one.txt"), said.join("\n"));
  assert.equal(conflictsSaid(said).length, 2, said.join("\n"));
});

test("SND-R13: a branch that conflicts only with the others together is said so", () => {
  const p = fresh();
  // feat/a rewrites most of the file, feat/b renames it: together, git no longer sees a rename, and the file is gone.
  const rewritten = Object.fromEntries(Array.from({ length: 13 }, (_, index) => [index + 1, `a wholly other text, number ${index * 7919}`]));
  addBranch(p, "feat/a", { "shared.txt": shared(rewritten) });
  addBranch(p, "feat/b", { "shared.txt": null, "renamed.txt": shared() });
  addBranch(p, "feat/c", { "shared.txt": shared({ 18: "from c" }) });
  const { said } = checking(p);
  assert.deepEqual(conflictsSaid(said), ["  conflicts with the branches before it in shared.txt"], said.join("\n"));
  assert.deepEqual(documentOf(p).branches.get("feat/c").conflicts, [{ with: null, files: ["shared.txt"], more: 0 }]);
});

test("SND-R13: --prepare of named branches that conflict shows the line and still writes its plan, which --approve sends", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  addBranch(p, "feat/b", { "shared.txt": shared({ 3: "from b" }) });
  passed(p, "feat/a", "feat/b");
  const { result, said, digest, plan } = preparing(p, ["feat/a", "feat/b"]);
  assert.equal(result.ok, true, result.error);
  assert.ok(said.includes("    feat/b: conflicts with feat/a in shared.txt"), said.join("\n"));
  assert.deepEqual(plan.branches.map(({ conflicts }) => conflicts), [[], [{ with: "feat/a", files: ["shared.txt"], more: 0 }]]);
  const approvedLines = [];
  const approved = runApprove(config, p.project, digest, { ...p.options, dryRun: false, say: (line) => approvedLines.push(line) });
  assert.equal(approved.ok, true, approved.error);
  assert.ok(approvedLines.includes("    feat/b: conflicts with feat/a in shared.txt"), approvedLines.join("\n"));
  assert.deepEqual(sentTo(p), ["feat/a", "feat/b"]);
});

test("SND-R13: a send of named branches, its question on the terminal, looks for no conflict", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  addBranch(p, "feat/b", { "shared.txt": shared({ 3: "from b" }) });
  const asked = [];
  assert.equal(runBatch(config, p.project, ["feat/a", "feat/b"], { ...p.options, dryRun: false, confirm: (lines) => (asked.push(...lines), true), say: () => {} }).ok, true);
  assert.doesNotMatch(asked.join("\n"), /conflict/);
  assert.deepEqual(sentTo(p), ["feat/a", "feat/b"]);
});

test("SND-R13: a git without merge-tree --write-tree is said in one line, and the check goes on without it", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  addBranch(p, "feat/b", { "shared.txt": shared({ 3: "from b" }) });
  passed(p, "feat/a", "feat/b");
  const old = join(scratch, `old-git-${p.project}`);
  mkdirSync(old);
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  // As git before 2.38: a usage line, exit 129.
  executable(join(old, "git"), ['case " $* " in *" merge-tree "*) echo "usage: git merge-tree <base-tree> <branch1> <branch2>" >&2; exit 129;; esac', `exec ${real} "$@"`]);
  const path = process.env.PATH;
  process.env.PATH = `${old}${delimiter}${path}`;
  try {
    const { result, said } = checking(p);
    assert.equal(result.ok, true, result.error);
    assert.equal(said.filter((line) => /conflicts.*not checked.*git/.test(line)).length, 1, said.join("\n"));
    assert.equal(said.at(-1), "2 ready");
    const { branches, notes } = documentOf(p);
    assert.equal(notes.filter((line) => /conflicts.*not checked.*git/.test(line)).length, 1, notes.join("\n"));
    assert.deepEqual(branches.get("feat/b").conflicts, []);
    const plan = preparing(p, ["feat/a", "feat/b"]);
    assert.equal(plan.result.ok, true, plan.result.error);
    assert.equal(plan.said.filter((line) => /conflicts.*not checked.*git/.test(line)).length, 1, plan.said.join("\n"));
    const asked = [];
    assert.equal(runReady(config, p.project, { ...p.options, dryRun: false, confirm: (lines) => (asked.push(...lines), false), say: () => {} }).ok, false);
    assert.equal(asked.filter((line) => /conflicts.*not checked.*git/.test(line)).length, 1, asked.join("\n"));
  } finally {
    process.env.PATH = path;
  }
});

test("SND-R13: a branch git can't merge at all isn't ready, says why, and keeps no other branch from being checked", () => {
  const p = fresh();
  git(p.seed, "checkout", "-q", "--orphan", "feat/alien");
  git(p.seed, "commit", "-q", "-m", "feat(shop): another history");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/alien");
  addBranch(p, "feat/b", { "shared.txt": shared({ 3: "from b" }) });
  addBranch(p, "feat/c", { "shared.txt": shared({ 3: "from c" }) });
  const { result, said } = checking(p);
  // Its reports can't be read either, without a commit in common with main: that is its problem (SND-R1).
  assert.match(result.error ?? "", /^1 problem in 1 branch/);
  assert.match(under(said, "feat/alien").join("\n"), /\n {2}[^\n]*merge[^\n]*unrelated histories\n {2}not ready: 1 problem$/);
  assert.deepEqual(conflictsSaid(under(said, "feat/b")), []);
  assert.deepEqual(conflictsSaid(under(said, "feat/c")), ["  conflicts with feat/b in shared.txt"]);
});

test("SND-R13: what a killed run left of its merges is removed by the next", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "a.txt": "a\n" });
  checking(p);
  const clean = stagingState(p);
  const left = join(p.paths.staging, "nbs-merge-objects");
  mkdirSync(join(left, "aa"), { recursive: true });
  writeFileSync(join(left, "aa", "b".repeat(38)), "half an object");
  // Another run may be using it: it goes only once the lock is held.
  const lock = join(p.paths.userDrop, "sync.lock");
  assert.equal(takeLock(lock, "another run", new Date()).ok, true);
  assert.equal(checking(p).result.ok, false);
  assert.equal(existsSync(left), true);
  releaseLock(lock);
  assert.equal(checking(p).result.ok, true);
  assert.equal(existsSync(left), false);
  assert.deepEqual(stagingState(p), clean);
});

test("SND-R13: a stack is merged by its top: what its top settles is no conflict", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  addBranch(p, "feat/one", { "shared.txt": shared({ 3: "from one" }) });
  addBranch(p, "feat/two", { "shared.txt": shared({ 3: "from a" }) }, "feat/one");
  addBranch(p, "fix/late", { "shared.txt": shared({ 3: "from late" }) });
  passed(p, "feat/a", "feat/one", "feat/two", "fix/late");
  const { said } = checking(p);
  assert.deepEqual(conflictsSaid(said), ["  conflicts with feat/a in shared.txt"], said.join("\n"));
  assert.equal(said.at(-1), "3 ready, 1 not ready");
});

test("SND-R13: the first that conflicts is named, main before any branch, with the files of those two", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  addBranch(p, "feat/b", { "b.txt": "b\n" });
  addBranch(p, "feat/c", { "shared.txt": shared({ 3: "from c" }), "b.txt": "c\n" });
  assert.deepEqual(conflictsSaid(checking(p).said), ["  conflicts with feat/a in shared.txt"]);
  const q = fresh();
  addBranch(q, "feat/b", { "shared.txt": shared({ 3: "from b" }) });
  moveMain(q, shared({ 3: "from main" }));
  addBranch(q, "feat/a", { "shared.txt": shared({ 3: "from a, on the new main" }) });
  assert.deepEqual(conflictsSaid(checking(q).said), ["  conflicts with main in shared.txt"]);
});

test("SND-R13: no merge driver of the user's git configuration is started", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "shared.txt": shared({ 3: "from a" }) });
  addBranch(p, "feat/b", { "shared.txt": shared({ 15: "from b" }) });
  addBranch(p, "feat/c", { "shared.txt": shared({ 3: "from c" }) });
  const home = join(scratch, `home-${p.project}`);
  const ran = join(home, "ran");
  mkdirSync(home);
  writeFileSync(join(home, "attributes"), "* merge=mine\n");
  writeFileSync(join(home, ".gitconfig"), `[core]\n\tattributesFile = ${join(home, "attributes")}\n[merge "mine"]\n\tdriver = touch ${ran} && false\n`);
  const userHome = process.env.HOME;
  process.env.HOME = home;
  try {
    assert.deepEqual(conflictsSaid(checking(p).said), ["  conflicts with feat/a in shared.txt"]);
  } finally {
    process.env.HOME = userHome;
  }
  assert.equal(existsSync(ran), false);
});

test("SND-R13, SND-Q10: a base already sent isn't merged for a branch on it that can't go: the ready ones after it still go first", () => {
  const p = fresh();
  addBranch(p, "feat/aaa", { "shared.txt": shared({ 10: "from aaa" }) });
  addBranch(p, "feat/sent", { "shared.txt": shared({ 3: "from sent" }) });
  addBranch(p, "feat/top", { "shared.txt": shared({ 3: "from sent", 10: "from top" }) }, "feat/sent");
  addBranch(p, "fix/late", { "shared.txt": shared({ 3: "from late" }) });
  passed(p, "feat/aaa", "feat/sent", "feat/top", "fix/late");
  const head = git(p.seed, "rev-parse", "feat/sent");
  writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ number: 5, state: "OPEN", headRefName: "feat/sent", baseRefName: "main", headRefOid: head, url: "https://example.invalid/me/shop/pull/5" }]));
  const { said } = checking(p);
  assert.equal(under(said, "feat/aaa").at(-1), "  ready");
  assert.equal(under(said, "fix/late").at(-1), "  ready", said.join("\n"));
  assert.deepEqual(conflictsSaid(under(said, "feat/top")), ["  conflicts with feat/aaa in shared.txt"]);
  assert.deepEqual(conflictsSaid(under(said, "feat/sent")), ["  conflicts with fix/late in shared.txt"]);
});

test("SND-R13, SND-D20: a base already sent is merged with the others even when all that is built on it waits for a branch that conflicts", () => {
  const p = fresh();
  addBranch(p, "feat/aaa", { "shared.txt": shared({ 10: "from aaa" }) });
  addBranch(p, "feat/sent", { "shared.txt": shared({ 3: "from sent" }) });
  addBranch(p, "feat/top", { "shared.txt": shared({ 3: "from sent", 10: "from top" }) }, "feat/sent");
  addBranch(p, "feat/top-more", { "more.txt": "more\n" }, "feat/top");
  addBranch(p, "fix/late", { "shared.txt": shared({ 3: "from late" }) });
  passed(p, "feat/aaa", "feat/sent", "feat/top", "fix/late");
  const head = git(p.seed, "rev-parse", "feat/sent");
  writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ number: 5, state: "OPEN", headRefName: "feat/sent", baseRefName: "main", headRefOid: head, url: "https://example.invalid/me/shop/pull/5" }]));
  const { said } = checking(p);
  assert.equal(under(said, "fix/late").at(-1), "  ready", said.join("\n"));
  assert.deepEqual(conflictsSaid(under(said, "feat/top")), ["  conflicts with feat/aaa in shared.txt"]);
  assert.deepEqual(conflictsSaid(under(said, "feat/sent")), ["  conflicts with fix/late in shared.txt"]);
  assert.deepEqual(conflictsSaid(under(said, "feat/top-more")), []);
});

test("SND-R13: without a main in the mailbox, one line says that conflicts weren't checked, and no branch is kept out for it", () => {
  const p = fresh();
  addBranch(p, "feat/a", { "a.txt": "a\n" });
  passed(p, "feat/a");
  git(scratch, `--git-dir=${p.paths.mailbox}`, "update-ref", "-d", "refs/heads/main");
  const skipped = (lines) => lines.filter((line) => /conflicts.*not checked.*no main/.test(line)).length;
  const { said } = checking(p);
  assert.equal(skipped(said), 1, said.join("\n"));
  assert.doesNotMatch(under(said, "feat/a").join("\n"), /conflict|merge/);
  assert.equal(under(said, "feat/a").at(-1), "  ready");
  const { branches, notes } = documentOf(p);
  assert.equal(skipped(notes), 1, notes.join("\n"));
  assert.deepEqual(branches.get("feat/a").conflicts, []);
});

test("SND-R13: merges that take too long are ended: the branches not merged yet aren't ready, and nothing stays held", () => {
  const p = fresh();
  for (const name of ["a", "b", "c"]) addBranch(p, `feat/${name}`, { [`${name}.txt`]: "x\n" });
  passed(p, "feat/a", "feat/b", "feat/c");
  const slow = join(scratch, `slow-git-${p.project}`);
  mkdirSync(slow);
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const tip = git(p.seed, "rev-parse", "feat/b");
  executable(join(slow, "git"), [`case " $* " in *" merge-tree "*" ${tip} "*) exec sleep 60;; esac`, `exec ${real} "$@"`]);
  const path = process.env.PATH;
  process.env.PATH = `${slow}${delimiter}${path}`;
  const said = [];
  try {
    const started = Date.now();
    const result = runCheck(config, p.project, [], { ...p.options, timeoutMs: 3000, say: (line) => said.push(line) });
    assert.equal(result.ok, true, result.error);
    assert.ok(Date.now() - started < 30_000, "one limit for all the merges");
  } finally {
    process.env.PATH = path;
  }
  assert.equal(under(said, "feat/a").at(-1), "  ready");
  for (const name of ["feat/b", "feat/c"]) {
    assert.match(under(said, name).join("\n"), /merge[^\n]*3 s[^\n]*\n {2}not ready: /, said.join("\n"));
    assert.doesNotMatch(under(said, name).join("\n"), /conflicts with/);
  }
  assert.equal(existsSync(join(p.paths.staging, "nbs-merge-objects")), false);
  assert.equal(existsSync(join(p.paths.userDrop, "sync.lock")), false);
});
