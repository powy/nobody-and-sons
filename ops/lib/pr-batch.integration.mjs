// Integration test of nbs pr with a batch of branches, approved once (PRM-D15, by: user, 2026-12-08; PRM-D16), on scratch repos:
// GitHub stood in for by a local bare
// `origin`, gh by a stub that records its calls, ADR-0015's wrapper by a call to bundleBranches as the current user
// (tests can't use sudo), factory's uid by the current user's.
// Prerequisites: git on the PATH. Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkoutPath, workspacePaths } from "./layout.mjs";
import { bundleBranches, takeMain } from "./bundle-wrappers-io.mjs";
import { runBatch } from "./pr-batch-io.mjs";
import { runSync } from "./pr-sync-io.mjs";

let scratch;
let config;
let count = 0;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();
const ref = (gitDir, name) => git(scratch, `--git-dir=${gitDir}`, "rev-parse", "--verify", "--quiet", name);
const maybeRef = (gitDir, name) => {
  try {
    return ref(gitDir, name);
  } catch {
    return null;
  }
};

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-batch-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 48 }, (_, i) => ({ name: `p${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** gh stood in for: records each call (args and stdin) as a JSON line; `pr list` answers from prs.json. */
const ghStub = (dir) => {
  const path = join(dir, "gh");
  writeFileSync(
    path,
    `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
let stdin = "";
try { stdin = args.includes("--body-file") ? fs.readFileSync(0, "utf8") : ""; } catch {}
fs.appendFileSync(${JSON.stringify(join(dir, "calls.jsonl"))}, JSON.stringify({ args, stdin, cwd: process.cwd() }) + "\\n");
if (args[0] === "pr" && args[1] === "list") {
  // As gh: --state open (the default), merged, closed or all; --head <branch>.
  const all = fs.existsSync(${JSON.stringify(join(dir, "prs.json"))}) ? JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, "prs.json"))}, "utf8")) : [];
  const state = args.includes("--state") ? args[args.indexOf("--state") + 1] : "open";
  const head = args.includes("--head") ? args[args.indexOf("--head") + 1] : null;
  const kept = all.filter((pr) => (state === "all" || (pr.state ?? "OPEN") === state.toUpperCase()) && (!head || !pr.headRefName || pr.headRefName === head));
  process.stdout.write(JSON.stringify(kept));
}
if (args[0] === "pr" && args[1] === "create") process.stdout.write("https://example.invalid/pr/1\\n");
`,
    { mode: 0o755 },
  );
  return path;
};
const calls = (dir) => (existsSync(join(dir, "calls.jsonl")) ? readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);

/** A project: origin (GitHub) with main; the user's checkout cloned from it; the mailbox with main and feat/cart. */
const fresh = () => {
  const project = `p${count++}`;
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  const origin = join(scratch, `origin-${project}.git`);
  const tools = join(scratch, `tools-${project}`);
  mkdirSync(tools, { recursive: true });
  for (const folder of [paths.userDrop, paths.factoryDrop]) mkdirSync(folder, { recursive: true });
  const seed = join(scratch, `seed-${project}`);
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  git(seed, "commit", "-q", "--allow-empty", "-m", "chore: first");
  git(scratch, "clone", "-q", "--bare", seed, origin);
  git(scratch, "clone", "-q", origin, checkout);
  git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  // The agent's branch, as it reaches the mailbox through the gate.
  git(seed, "checkout", "-q", "-b", "feat/cart");
  git(seed, "commit", "-q", "--allow-empty", "-m", "wip");
  git(seed, "commit", "-q", "--allow-empty", "-m", "feat(cart): add the cart");
  git(seed, "push", "-q", paths.mailbox, "feat/cart");
  // PRM-D21: the sync is required; stood in for by one that changes nothing (its own tests: pr-sync.integration.mjs).
  const options = { dryRun: false, bundle: () => bundleBranches(config, project), factoryUid: process.getuid(), gh: ghStub(tools), sync: () => ({ ok: true }), say: () => {} };
  return { project, paths, checkout, origin, seed, tools, options };
};

const creates = (p) => calls(p.tools).filter((call) => call.args[1] === "create");

/** A second branch from main in the mailbox, or on top of another branch (a stack). */
const addBranch = (p, name, from, subjects) => {
  git(p.seed, "checkout", "-q", "-B", name, from);
  for (const subject of subjects) git(p.seed, "commit", "-q", "--allow-empty", "-m", subject);
  git(p.seed, "push", "-q", p.paths.mailbox, name);
};
const arg = (call, flag) => call.args[call.args.indexOf(flag) + 1];
/** The user's answer, recorded: each call gets the lines shown. */
const answering = (answer) => {
  const asked = [];
  return { asked, confirm: (lines) => (asked.push(lines), answer) };
};

test("PRM-D15: two branches: shown together, one approval, both pushed and their PRs opened against main", () => {
  const p = fresh();
  addBranch(p, "fix/menu", "main", ["fix(menu): the typo"]);
  const user = answering(true);
  let bundled = 0;
  const bundle = () => ((bundled += 1), p.options.bundle());
  const result = runBatch(config, p.project, ["feat/cart", "fix/menu"], { ...p.options, bundle, confirm: user.confirm });
  assert.equal(result.ok, true, result.error);
  assert.equal(user.asked.length, 1);
  assert.equal(bundled, 1, "one bundle (one sudo password) for the whole batch");
  const shown = user.asked[0].join("\n");
  assert.match(shown, /1\. feat\/cart → main: feat\(cart\): add the cart/);
  assert.match(shown, /2\. fix\/menu → main: fix\(menu\): the typo/);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), ref(p.paths.mailbox, "refs/heads/feat/cart"));
  assert.equal(ref(p.origin, "refs/heads/fix/menu"), ref(p.paths.mailbox, "refs/heads/fix/menu"));
  assert.deepEqual(creates(p).map((call) => [arg(call, "--head"), arg(call, "--base")]), [["feat/cart", "main"], ["fix/menu", "main"]]);
});

test("PRM-D16: a stack given in any order: its base first, the next PR against it, with only its own commits", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/menu", "feat/cart"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, true, result.error);
  assert.match(user.asked[0].join("\n"), /1\. feat\/cart → main[\s\S]*2\. feat\/menu → feat\/cart: feat\(menu\): the menu/);
  const made = creates(p);
  assert.deepEqual(made.map((call) => [arg(call, "--head"), arg(call, "--base")]), [["feat/cart", "main"], ["feat/menu", "feat/cart"]]);
  assert.equal(made[1].stdin, "- feat(menu): the menu\n");
});

test("PRM-D15: declined: nothing pushed, no PR, and the run says so", () => {
  const p = fresh();
  const user = answering(false);
  const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /not approved: nothing was pushed/);
  assert.equal(user.asked.length, 1);
  assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null);
  assert.equal(creates(p).length, 0);
});

test("PRM-D15: one branch of the batch can't go (no title): the whole batch stops before the question", () => {
  const p = fresh();
  addBranch(p, "fix/untitled", "main", ["wip"]);
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart", "fix/untitled"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /fix\/untitled.*has no commit titled/s);
  assert.equal(user.asked.length, 0);
  assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null);
  assert.equal(creates(p).length, 0);
});

test("PRM-D16: a branch built on a mailbox branch left out of the batch stops it before the question", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/menu"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /add feat\/cart/);
  assert.equal(user.asked.length, 0);
  assert.equal(creates(p).length, 0);
});

test("PRM-D15: a branch already in main is shown as nothing to send; the others go, after one approval", () => {
  const p = fresh();
  addBranch(p, "feat/empty", "main", []);
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/empty", "feat/cart"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, true, result.error);
  assert.equal(user.asked.length, 1);
  assert.match(user.asked[0].join("\n"), /feat\/empty: already in main, nothing to send/);
  assert.deepEqual(creates(p).map((call) => arg(call, "--head")), ["feat/cart"]);
});

test("PRM-D15: only branches with nothing to send: nothing asked", () => {
  const p = fresh();
  addBranch(p, "feat/empty", "main", []);
  const user = answering(true);
  const said = [];
  const result = runBatch(config, p.project, ["feat/empty"], { ...p.options, confirm: user.confirm, say: (line) => said.push(line) });
  assert.equal(result.ok, true, result.error);
  assert.equal(user.asked.length, 0);
  assert.match(said.join("\n"), /nothing to send/);
});

test("PRM-D16: a failure partway stops the rest and says which branches went", () => {
  const p = fresh();
  addBranch(p, "fix/menu", "main", ["fix(menu): the typo"]);
  // GitHub's fix/menu has diverged: its push is refused (fast-forward only).
  const other = join(scratch, `other-${p.project}`);
  git(scratch, "clone", "-q", p.origin, other);
  git(other, "checkout", "-q", "-b", "fix/menu");
  git(other, "commit", "-q", "--allow-empty", "-m", "someone else");
  git(other, "push", "-q", "origin", "fix/menu");
  const result = runBatch(config, p.project, ["feat/cart", "fix/menu"], { ...p.options, confirm: answering(true).confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /fix\/menu/);
  assert.match(result.error, /sent: feat\/cart/);
  assert.deepEqual(creates(p).map((call) => arg(call, "--head")), ["feat/cart"]);
});

test("PRM-R9: the batch's dry run says each branch's steps and the single question; asks nothing of factory, gh or the user", () => {
  const p = fresh();
  let bundled = 0;
  const user = answering(true);
  const said = [];
  const result = runBatch(config, p.project, ["feat/cart", "fix/menu"], { ...p.options, dryRun: true, bundle: () => ((bundled += 1), { ok: true }), confirm: user.confirm, say: (line) => said.push(line) });
  assert.equal(result.ok, true);
  assert.equal(bundled, 0);
  assert.equal(user.asked.length, 0);
  assert.equal(calls(p.tools).length, 0);
  const text = said.join("\n");
  assert.match(text, /feat\/cart/);
  assert.match(text, /fix\/menu/);
  assert.match(text, /one approval/);
});

test("PRM-D15, PRM-D20: the approval shows each branch's description; the dry run doesn't claim main as every base", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  const user = answering(false);
  runBatch(config, p.project, ["feat/menu", "feat/cart"], { ...p.options, confirm: user.confirm });
  assert.match(user.asked[0].join("\n"), /2\. feat\/menu → feat\/cart: feat\(menu\): the menu\n {5}- feat\(menu\): the menu/);
  const said = [];
  runBatch(config, p.project, ["feat/menu", "feat/cart"], { ...p.options, dryRun: true, confirm: user.confirm, say: (line) => said.push(line) });
  assert.doesNotMatch(said.join("\n"), /gh pr create --base main/);
  assert.match(said.join("\n"), /--base <main, or the branch of the batch it is built on>/);
});

test("PRM-D20 (review): one branch's dry run says main; a kit report's description is shown before the approval", () => {
  const p = fresh();
  const said = [];
  runBatch(config, p.project, ["feat/cart"], { ...p.options, dryRun: true, confirm: answering(false).confirm, say: (line) => said.push(line) });
  assert.match(said.join("\n"), /gh pr create --base main --head feat\/cart/);
  mkdirSync(join(p.seed, "docs", "reports"), { recursive: true });
  const report = "# feat(cart): add the cart kept per session\n\n- **Task ID:** 2026-12-12-1015Z_none_cart\n- **Spec / slice:** none\n- **Ticket:** none\n- **PR:** none yet · base: main\n- **Feature flag:** none\n\n## Context\nThe cart, kept per session.\n\n## Decisions made during the work\nnone\n\n## How to check\nnpm test\n\n## Verification\nAll green.\n";
  writeFileSync(join(p.seed, "docs", "reports", "2026-12-12-1015Z_none_cart.md"), report);
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", "docs(cart): the review document");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const user = answering(false);
  runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: user.confirm });
  assert.match(user.asked[0].join("\n"), /1\. feat\/cart → main: feat\(cart\): add the cart kept per session\n {5}The cart, kept per session\.\n {5}\n {5}Report: docs\/reports\/2026-12-12-1015Z_none_cart\.md/);
});

test("PRM-D16: the checkout's own branch diverged from the mailbox's: the batch stops before the question", () => {
  const p = fresh();
  addBranch(p, "fix/menu", "main", ["fix(menu): the typo"]);
  const other = join(scratch, `other-${p.project}`);
  git(scratch, "clone", "-q", p.origin, other);
  git(other, "checkout", "-q", "-b", "fix/menu");
  git(other, "commit", "-q", "--allow-empty", "-m", "someone else");
  git(other, "push", "-q", "origin", "fix/menu");
  git(p.checkout, "fetch", "-q", "origin", "fix/menu:fix/menu");
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart", "fix/menu"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /fix\/menu/);
  assert.equal(user.asked.length, 0);
  assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null);
  assert.equal(creates(p).length, 0);
});

test("PRM-D15: what is pushed is what was approved, even if the mailbox moves during the question", () => {
  const p = fresh();
  const approvedTip = ref(p.paths.mailbox, "refs/heads/feat/cart");
  const confirm = () => {
    git(p.seed, "checkout", "-q", "feat/cart");
    git(p.seed, "commit", "-q", "--allow-empty", "-m", "feat(cart): after the question");
    git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
    return true;
  };
  assert.equal(runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm }).ok, true);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), approvedTip);
});

test("PRM-D16: a branch the mailbox doesn't have stops the batch before the question; a name given twice counts once", () => {
  const p = fresh();
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart", "feat/nothere"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /feat\/nothere/);
  assert.equal(user.asked.length, 0);
  const twice = answering(true);
  assert.equal(runBatch(config, p.project, ["feat/cart", "feat/cart"], { ...p.options, confirm: twice.confirm }).ok, true);
  assert.equal(twice.asked[0].filter((line) => /feat\/cart →/.test(line)).length, 1);
  assert.equal(creates(p).length, 1);
});

test("PRM-D16: a branch sharing commits with another not yet in main, but not built on its tip, stops the batch", () => {
  const p = fresh();
  // feat/menu built on an older feat/cart; feat/cart got a fix since.
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  addBranch(p, "feat/cart", "feat/cart", []);
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "fix(cart): later");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart", "feat/menu"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /feat\/menu.*feat\/cart|feat\/cart.*feat\/menu/);
  assert.equal(user.asked.length, 0);
  assert.equal(creates(p).length, 0);
});

test("PRM-R1, PRM-D16: a batch sent again: the checkout's branch behind the mailbox's goes (fast-forward); an open PR is said, none created", () => {
  const p = fresh();
  assert.equal(runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: answering(true).confirm }).ok, true);
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "feat(cart): more");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ number: 1, state: "OPEN", headRefName: "feat/cart", url: "https://example.invalid/pr/1" }]));
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, true, result.error);
  assert.equal(user.asked.length, 1);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), ref(p.paths.mailbox, "refs/heads/feat/cart"));
  assert.equal(creates(p).length, 1);
});

test("PRM-D16: the shared-commits rule counts the whole mailbox: a branch built on an older tip of one left out stops too", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "fix(cart): later");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/menu"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /feat\/menu.*feat\/cart/);
  assert.equal(user.asked.length, 0);
});

test("PRM-D16: two branches both already in main are set aside, not taken for branches at the same tip", () => {
  const p = fresh();
  addBranch(p, "feat/empty", "main", []);
  addBranch(p, "fix/empty", "main", []);
  const user = answering(true);
  const said = [];
  const result = runBatch(config, p.project, ["feat/empty", "fix/empty"], { ...p.options, confirm: user.confirm, say: (line) => said.push(line) });
  assert.equal(result.ok, true, result.error);
  assert.equal(user.asked.length, 0);
  assert.equal(said.filter((line) => /nothing to send/.test(line)).length, 2);
});

test("review: what is pushed is what was approved, even when the bundle and the staging repo are rewritten during the question", async () => {
  const { freshStaging } = await import("./pr-io.mjs");
  const p = fresh();
  const approvedTip = ref(p.paths.mailbox, "refs/heads/feat/cart");
  const confirm = () => {
    git(p.seed, "checkout", "-q", "feat/cart");
    git(p.seed, "commit", "-q", "--allow-empty", "-m", "feat(cart): after the question");
    git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
    // Another nbs command meanwhile: a new branches.bundle, read into the same staging repo.
    freshStaging(p.paths, { bundle: p.options.bundle, factoryUid: process.getuid() });
    return true;
  };
  const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm });
  assert.equal(result.ok, true, result.error);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), approvedTip);
  assert.doesNotMatch(creates(p)[0].stdin, /after the question/);
});

test("review: a branch whose open PR goes against another base stops before the question; an open PR is shown", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ number: 7, state: "OPEN", headRefName: "feat/menu", baseRefName: "main", url: "https://example.invalid/pr/7" }]));
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart", "feat/menu"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /feat\/menu's open PR #7 goes against main, not feat\/cart/);
  assert.equal(user.asked.length, 0);
  writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ number: 8, state: "OPEN", headRefName: "feat/cart", baseRefName: "main", url: "https://example.invalid/pr/8" }]));
  const again = answering(true);
  assert.equal(runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: again.confirm }).ok, true);
  assert.match(again.asked[0].join("\n"), /feat\/cart → main: .*PR #8 open/);
});

test("review: no checkout: stopped before factory or the user is asked", () => {
  const p = fresh();
  rmSync(p.checkout, { recursive: true });
  let bundled = 0;
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, bundle: () => ((bundled += 1), { ok: true }), confirm: user.confirm });
  assert.match(result.error, /no checkout/);
  assert.equal(bundled, 0);
  assert.equal(user.asked.length, 0);
});

// PRM-D21 (by: user, 2026-12-14): every run syncs GitHub's main first; a branch built on one left out of the batch
// goes against it when it has an open PR; a checkout's branch only ahead of the mailbox's is said so.

/** The open PR of a branch already sent, as gh lists it. */
const openPr = (p, number, branch, headRefOid) => writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ number, state: "OPEN", headRefName: branch, baseRefName: "main", headRefOid, url: `https://example.invalid/pr/${number}` }]));

test("PRM-D21: every real run starts with the sync, before the bundle is asked; a failed sync stops before the question", () => {
  const p = fresh();
  const events = [];
  const bundle = () => (events.push("bundle"), p.options.bundle());
  const sync = (options) => (events.push(["sync", options]), { ok: true });
  const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, bundle, sync, confirm: answering(true).confirm });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(events, [["sync", { dryRun: false }], "bundle"]);
  const q = fresh();
  let bundled = 0;
  const user = answering(true);
  const failed = runBatch(config, q.project, ["feat/cart"], { ...q.options, bundle: () => ((bundled += 1), q.options.bundle()), sync: () => ({ ok: false, error: "GitHub's main can't be fetched: offline" }), confirm: user.confirm });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /GitHub's main can't be fetched: offline.*nothing was pushed/);
  assert.equal(bundled, 0);
  assert.equal(user.asked.length, 0);
  assert.equal(creates(q).length, 0);
});

test("PRM-D21, PRM-R9: the dry run asks the sync for its own dry run, and nothing of factory", () => {
  const p = fresh();
  const synced = [];
  let bundled = 0;
  const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, dryRun: true, bundle: () => ((bundled += 1), { ok: true }), sync: (options) => (synced.push(options), { ok: true }), confirm: answering(true).confirm });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(synced, [{ dryRun: true }]);
  assert.equal(bundled, 0);
});

test("PRM-D21: a base merged on GitHub since: the run's own sync brings main in, the branch built on it goes against main", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  assert.equal(runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: answering(true).confirm }).ok, true);
  // GitHub merges feat/cart's PR with a merge commit; nobody runs nbs pr --sync.
  const other = join(scratch, `other-${p.project}`);
  git(scratch, "clone", "-q", p.origin, other);
  git(other, "merge", "-q", "--no-ff", "-m", "feat(cart): add the cart (#1)", "origin/feat/cart");
  git(other, "push", "-q", "origin", "main");
  const sync = ({ dryRun }) => runSync(config, p.project, { dryRun, take: () => takeMain(config, p.project), say: () => {} });
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/menu"], { ...p.options, sync, confirm: user.confirm });
  assert.equal(result.ok, true, result.error);
  assert.match(user.asked[0].join("\n"), /1\. feat\/menu → main: feat\(menu\): the menu/);
  const made = creates(p).at(-1);
  assert.deepEqual([arg(made, "--head"), arg(made, "--base")], ["feat/menu", "main"]);
  assert.equal(made.stdin, "- feat(menu): the menu\n");
});

test("PRM-D21: a branch merged on GitHub with a commit made on the host, named in the batch again: nothing to send, the rest goes", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  assert.equal(runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: answering(true).confirm }).ok, true);
  // A commit made on the host on the sent branch, pushed to its PR, then the PR merged with a merge commit.
  git(p.checkout, "checkout", "-q", "feat/cart");
  git(p.checkout, "commit", "-q", "--allow-empty", "-m", "ci: made on the host");
  git(p.checkout, "push", "-q", "origin", "feat/cart");
  git(p.checkout, "checkout", "-q", "main");
  const other = join(scratch, `other-${p.project}`);
  git(scratch, "clone", "-q", p.origin, other);
  git(other, "merge", "-q", "--no-ff", "-m", "feat(cart): add the cart (#1)", "origin/feat/cart");
  git(other, "push", "-q", "origin", "main");
  const sync = ({ dryRun }) => runSync(config, p.project, { dryRun, take: () => takeMain(config, p.project), say: () => {} });
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart", "feat/menu"], { ...p.options, sync, confirm: user.confirm });
  assert.equal(result.ok, true, result.error);
  const shown = user.asked[0].join("\n");
  assert.match(shown, /1\. feat\/menu → main: feat\(menu\): the menu/);
  assert.match(shown, /feat\/cart: already in main, nothing to send/);
  const made = creates(p).at(-1);
  assert.deepEqual([arg(made, "--head"), arg(made, "--base")], ["feat/menu", "main"]);
});

test("PRM-D21: a branch built on one left out of the batch whose PR is open goes against it, with only its own commits", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  assert.equal(runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: answering(true).confirm }).ok, true);
  openPr(p, 5, "feat/cart", ref(p.paths.mailbox, "refs/heads/feat/cart"));
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/menu"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, true, result.error);
  const shown = user.asked[0].join("\n");
  assert.match(shown, /1\. feat\/menu → feat\/cart \(PR #5 open\): feat\(menu\): the menu/);
  assert.doesNotMatch(shown, /\d\. feat\/cart →/, "the base is not sent again");
  assert.match(shown, /Push these 1 branch /);
  const made = creates(p);
  assert.equal(made.length, 2);
  assert.deepEqual([arg(made[1], "--head"), arg(made[1], "--base")], ["feat/menu", "feat/cart"]);
  assert.equal(made[1].stdin, "- feat(menu): the menu\n");
  assert.equal(ref(p.origin, "refs/heads/feat/menu"), ref(p.paths.mailbox, "refs/heads/feat/menu"));
});

test("PRM-D21: a stack on two branches left out, both with an open PR: the nearest is the base", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  addBranch(p, "feat/order", "feat/menu", ["feat(order): the order"]);
  assert.equal(runBatch(config, p.project, ["feat/cart", "feat/menu"], { ...p.options, confirm: answering(true).confirm }).ok, true);
  writeFileSync(
    join(p.tools, "prs.json"),
    JSON.stringify([
      { number: 5, state: "OPEN", headRefName: "feat/cart", baseRefName: "main", headRefOid: ref(p.paths.mailbox, "refs/heads/feat/cart") },
      { number: 6, state: "OPEN", headRefName: "feat/menu", baseRefName: "feat/cart", headRefOid: ref(p.paths.mailbox, "refs/heads/feat/menu") },
    ]),
  );
  const result = runBatch(config, p.project, ["feat/order"], { ...p.options, confirm: answering(true).confirm });
  assert.equal(result.ok, true, result.error);
  const made = creates(p).at(-1);
  assert.deepEqual([arg(made, "--head"), arg(made, "--base")], ["feat/order", "feat/menu"]);
});

test("PRM-D21: GitHub's copy of the base holds a commit the mailbox lacks (made on the host): still the base", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  assert.equal(runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: answering(true).confirm }).ok, true);
  openPr(p, 5, "feat/cart", "1".repeat(40));
  const result = runBatch(config, p.project, ["feat/menu"], { ...p.options, confirm: answering(true).confirm });
  assert.equal(result.ok, true, result.error);
  assert.equal(arg(creates(p).at(-1), "--base"), "feat/cart");
});

test("PRM-D21: the left-out base has commits its open PR lacks: stopped before the question, saying to add it to the batch", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  // The PR's head is the commit before the mailbox's tip: the tip was never sent.
  openPr(p, 5, "feat/cart", ref(p.paths.mailbox, "refs/heads/feat/cart~1"));
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/menu"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /feat\/cart has commits its open PR #5 lacks: add feat\/cart to the batch.*nothing was pushed/);
  assert.equal(user.asked.length, 0);
  assert.equal(creates(p).length, 0);
});

test("PRM-D21 (review): no run without the sync; a dry run stops when the sync's own dry run refuses, its steps said first", () => {
  const p = fresh();
  const user = answering(true);
  const without = runBatch(config, p.project, ["feat/cart"], { ...p.options, sync: undefined, confirm: user.confirm });
  assert.equal(without.ok, false);
  assert.match(without.error, /sync/);
  assert.equal(user.asked.length, 0);
  const refused = runBatch(config, p.project, ["feat/cart"], { ...p.options, dryRun: true, sync: () => ({ ok: false, error: "no checkout" }), confirm: user.confirm });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /no checkout/);
  const said = [];
  const say = (line) => said.push(line);
  runBatch(config, p.project, ["feat/cart"], { ...p.options, dryRun: true, sync: () => (say("the sync's steps"), { ok: true }), confirm: user.confirm, say });
  assert.equal(said[0], "the sync's steps");
  assert.ok(said.length > 1);
});

test("PRM-D21 (review): two left out, one without an open PR: stopped, naming that one; a PR without a head commit stops", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  addBranch(p, "feat/order", "feat/menu", ["feat(order): the order"]);
  openPr(p, 5, "feat/cart", ref(p.paths.mailbox, "refs/heads/feat/cart"));
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/order"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /feat\/order is built on feat\/menu, not in the batch and with no open PR on GitHub: add feat\/menu/);
  assert.equal(user.asked.length, 0);
  openPr(p, 5, "feat/cart", undefined);
  const headless = runBatch(config, p.project, ["feat/menu"], { ...p.options, confirm: user.confirm });
  assert.equal(headless.ok, false);
  assert.match(headless.error, /no head commit for feat\/cart's open PR #5.*nothing was pushed/);
  assert.equal(user.asked.length, 0);
  assert.equal(creates(p).length, 0);
});

test("PRM-D21 (review): GitHub's base and the mailbox's each hold commits the other lacks (the checkout has both): stopped", () => {
  const p = fresh();
  assert.equal(runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: answering(true).confirm }).ok, true);
  // A commit made on the host, on the sent tip; the VM then adds its own to the mailbox's branch, and builds on it.
  git(p.checkout, "checkout", "-q", "feat/cart");
  git(p.checkout, "commit", "-q", "--allow-empty", "-m", "ci: made on the host");
  const hostTip = git(p.checkout, "rev-parse", "HEAD");
  git(p.checkout, "checkout", "-q", "main");
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "fix(cart): later, in the VM");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  git(p.checkout, "fetch", "-q", p.paths.mailbox, "feat/cart");
  openPr(p, 5, "feat/cart", hostTip);
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/menu"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /feat\/cart's open PR #5 and the mailbox's feat\/cart each hold commits the other lacks.*nothing was pushed/);
  assert.equal(user.asked.length, 0);
});

test("PRM-D21: the checkout's branch only ahead of the mailbox's (a commit made on the host) is said so, not called diverged", () => {
  const p = fresh();
  assert.equal(runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: answering(true).confirm }).ok, true);
  git(p.checkout, "checkout", "-q", "feat/cart");
  git(p.checkout, "commit", "-q", "--allow-empty", "-m", "ci: made on the host");
  git(p.checkout, "checkout", "-q", "main");
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /feat\/cart is ahead of the mailbox's.*leave feat\/cart out of the batch.*nothing was pushed/);
  assert.doesNotMatch(result.error, /diverged/);
  assert.equal(user.asked.length, 0);
});
