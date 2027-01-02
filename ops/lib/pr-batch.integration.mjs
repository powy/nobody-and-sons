// Integration test of nbs pr with a batch of branches, approved once (PRM-D15, by: user, 2026-12-08; PRM-D16), on scratch repos:
// GitHub stood in for by a local bare
// `origin`, gh by a stub that records its calls, ADR-0015's wrapper by a call to bundleBranches as the current user
// (tests can't use sudo), factory's uid by the current user's.
// Also nbs pr --check, the same checks without a send (SND-R2, SND-R12), and nbs pr --ready, the ready branches (SND-R5).
// Also nbs pr --prepare, the plan of a send written and nothing sent (SND-R6).
// Also nbs.mjs itself with --check --json, --prepare and --approve, in a copy of the repo (SND-R4, SND-R6, SND-R7).
// Prerequisites: git and setsid (util-linux) on the PATH; reads config/hosts/nbs-nobody-and-sons.json (the host copy's file).
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import childProcess, { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkoutPath, instanceFolder, userStatePaths, workspacePaths } from "./layout.mjs";
import { bundleBranches, takeMain } from "./bundle-wrappers-io.mjs";
import { runApprove } from "./pr-approve-io.ts";
import { runBatch } from "./pr-batch-io.mjs";
import { runCheck } from "./pr-check-io.ts";
import { runPrepare } from "./pr-prepare-io.ts";
import { runReady } from "./pr-ready-io.ts";
import { planDigest } from "./pr-send-plan.ts";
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
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 120 }, (_, i) => ({ name: `p${i}` })) };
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
fs.appendFileSync(${JSON.stringify(join(dir, "calls.jsonl"))}, JSON.stringify({ args, stdin, cwd: process.cwd(), repo: process.env.GH_REPO }) + "\\n");
if (args[0] === "pr" && args[1] === "list") {
  // As gh: --state open (the default), merged, closed or all; --head <branch>.
  const all = fs.existsSync(${JSON.stringify(join(dir, "prs.json"))}) ? JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, "prs.json"))}, "utf8")) : [];
  const state = args.includes("--state") ? args[args.indexOf("--state") + 1] : "open";
  const head = args.includes("--head") ? args[args.indexOf("--head") + 1] : null;
  const kept = all.filter((pr) => (state === "all" || (pr.state ?? "OPEN") === state.toUpperCase()) && (!head || !pr.headRefName || pr.headRefName === head));
  const limit = args.includes("--limit") ? Number(args[args.indexOf("--limit") + 1]) : kept.length;
  // As gh: only the fields asked for.
  const fields = args[args.indexOf("--json") + 1].split(",");
  process.stdout.write(JSON.stringify(kept.slice(0, limit).map((pr) => Object.fromEntries(Object.entries(pr).filter(([field]) => fields.includes(field))))));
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

test("PRM-R9, SND-R1: the batch's dry run makes the checks, then says each branch's steps and the single question; pushes and asks nothing", () => {
  const p = fresh();
  addBranch(p, "fix/menu", "main", ["fix(menu): the typo"]);
  let bundled = 0;
  const user = answering(true);
  const said = [];
  const bundle = () => ((bundled += 1), p.options.bundle());
  const result = runBatch(config, p.project, ["feat/cart", "fix/menu"], { ...p.options, dryRun: true, bundle, confirm: user.confirm, say: (line) => said.push(line) });
  assert.equal(result.ok, true, result.error);
  assert.equal(bundled, 1);
  assert.equal(user.asked.length, 0);
  assert.ok(calls(p.tools).every((call) => call.args[1] === "list"), "gh is only read");
  assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null);
  assert.equal(maybeRef(join(p.checkout, ".git"), "refs/heads/feat/cart"), null);
  const text = said.join("\n");
  assert.match(text, /gh pr create --base main --head feat\/cart/);
  assert.match(text, /gh pr create --base main --head fix\/menu/);
  assert.match(text, /one approval/);
  assert.doesNotMatch(text, /GitHub's main is not the mailbox's/);
});

test("PRM-D15, PRM-D20: the approval shows each branch's description; the dry run names each branch's own base (SND-R1)", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  const user = answering(false);
  runBatch(config, p.project, ["feat/menu", "feat/cart"], { ...p.options, confirm: user.confirm });
  assert.match(user.asked[0].join("\n"), /2\. feat\/menu → feat\/cart: feat\(menu\): the menu\n {5}- feat\(menu\): the menu/);
  const said = [];
  runBatch(config, p.project, ["feat/menu", "feat/cart"], { ...p.options, dryRun: true, confirm: user.confirm, say: (line) => said.push(line) });
  assert.match(said.join("\n"), /gh pr create --base main --head feat\/cart[\s\S]*gh pr create --base feat\/cart --head feat\/menu/);
  assert.doesNotMatch(said.join("\n"), /--base <main/);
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

test("PRM-D21, PRM-R9: the dry run asks the sync for its own dry run only, then factory's bundle (SND-R1)", () => {
  const p = fresh();
  const synced = [];
  let bundled = 0;
  const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, dryRun: true, bundle: () => ((bundled += 1), p.options.bundle()), sync: (options) => (synced.push(options), { ok: true }), confirm: answering(true).confirm });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(synced, [{ dryRun: true }]);
  assert.equal(bundled, 1);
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

test("SND-R1, PRM-D21: the same base is a problem when the checkout never had the mailbox's tip; --check says it too", () => {
  const p = fresh();
  assert.equal(runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: answering(true).confirm }).ok, true);
  git(p.checkout, "checkout", "-q", "feat/cart");
  git(p.checkout, "commit", "-q", "--allow-empty", "-m", "ci: made on the host");
  const hostTip = git(p.checkout, "rev-parse", "HEAD");
  git(p.checkout, "checkout", "-q", "main");
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "fix(cart): later, in the VM");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  openPr(p, 5, "feat/cart", hostTip);
  const diverged = /feat\/cart's open PR #5 and the mailbox's feat\/cart each hold commits the other lacks/;
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/menu"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, diverged);
  assert.equal(user.asked.length, 0);
  const said = [];
  assert.equal(runCheck(config, p.project, ["feat/menu"], { ...p.options, say: (line) => said.push(line) }).ok, false);
  assert.match(said.join("\n"), diverged);
});

test("SND-R1: two branches that merged each other's older commits share them, whichever is looked at first", () => {
  const p = fresh();
  // Two merge bases: one commit of main, one that isn't in it.
  addBranch(p, "feat/one", "main", ["feat(one): first"]);
  const shared = git(p.seed, "rev-parse", "HEAD");
  addBranch(p, "feat/two", "main", ["feat(two): first"]);
  git(p.seed, "checkout", "-q", "main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "chore: main moves");
  git(p.seed, "push", "-q", p.paths.mailbox, "main");
  for (const [name, commits] of [["feat/one", ["main"]], ["feat/two", ["main", shared]]]) {
    git(p.seed, "checkout", "-q", name);
    for (const commit of commits) git(p.seed, "merge", "-q", "--no-ff", "-m", "merge", commit);
    git(p.seed, "push", "-q", p.paths.mailbox, name);
  }
  const { error } = runBatch(config, p.project, ["feat/one", "feat/two"], { ...p.options, confirm: () => assert.fail("nothing to ask") });
  assert.match(error, /feat\/one shares commits with feat\/two that aren't in main/);
  assert.match(error, /feat\/two shares commits with feat\/one that aren't in main/);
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

// SND-R1 (docs/specs/SND-send-without-typing.md): every problem of every branch named, before anything is asked.

const lockOf = (p) => join(p.paths.userDrop, "sync.lock");
/** What must be the same before and after a run that sends nothing. */
const refsOf = (p) => [p.origin, join(p.checkout, ".git"), p.paths.mailbox].map((gitDir) => git(scratch, `--git-dir=${gitDir}`, "for-each-ref"));
const listOf = (error) => error.split("\n").slice(1);
/** The lines of the list under one branch. */
const problemsOf = (error, branch) => {
  const list = listOf(error);
  const own = list.slice(list.indexOf(branch) + 1);
  const next = own.findIndex((line) => !line.startsWith(" "));
  return list.includes(branch) ? (next === -1 ? own : own.slice(0, next)).join("\n") : `(${branch} isn't in the list)`;
};

test("SND-R1: the words of each refusal, one branch at a time", () => {
  const refusal = (p, names) => {
    const user = answering(true);
    const result = runBatch(config, p.project, names, { ...p.options, confirm: user.confirm });
    assert.equal(result.ok, false);
    assert.equal(user.asked.length, 0);
    return result.error;
  };
  const says = (error, words) => assert.ok(error.includes(words), `${error}\n  lacks: ${words}`);
  const p = fresh();
  says(refusal(p, ["feature/x"]), 'not a branch the gate accepts: "feature/x" (<type>/<slug>, type: ');
  says(refusal(p, ["feat/none"]), "the mailbox has no branch feat/none: nothing was pushed");
  addBranch(p, "fix/untitled", "main", ["not a title"]);
  says(refusal(p, ["fix/untitled"]), `fix/untitled has no commit titled "fix(<scope>): …" (PRM-R2): nothing was pushed. To finish by hand, in ${p.checkout}:`);
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  says(refusal(p, ["feat/menu"]), "feat/menu is built on feat/cart, not in the batch and with no open PR on GitHub: add feat/cart to it (its PR goes first), then run again (nothing was pushed)");
  addBranch(p, "feat/copy", "feat/cart", []);
  says(refusal(p, ["feat/cart", "feat/copy"]), "are at the same commit: send one of them (nothing was pushed)");
  openPr(p, 5, "feat/cart", ref(p.paths.mailbox, "refs/heads/feat/cart"));
  says(refusal(p, ["feat/copy"]), "feat/copy has no commit of its own over feat/cart, whose PR is open: nothing to send; leave feat/copy out (nothing was pushed)");
  openPr(p, 5, "feat/cart", ref(p.paths.mailbox, "refs/heads/feat/cart~1"));
  says(refusal(p, ["feat/menu"]), "feat/cart has commits its open PR #5 lacks: add feat/cart to the batch (they go to its PR first), then run again (nothing was pushed)");
  openPr(p, 5, "feat/cart", undefined);
  says(refusal(p, ["feat/menu"]), "gh gave no head commit for feat/cart's open PR #5: nothing was pushed");
  const q = fresh();
  writeFileSync(join(q.tools, "prs.json"), JSON.stringify([{ number: 7, state: "OPEN", headRefName: "feat/cart", baseRefName: "feat/old" }]));
  says(refusal(q, ["feat/cart"]), "feat/cart's open PR #7 goes against feat/old, not main: change its base on GitHub (or send them apart), then run again (nothing was pushed)");
  rmSync(join(q.tools, "prs.json"));
  git(q.checkout, "fetch", "-q", q.paths.mailbox, "feat/cart:feat/cart");
  git(q.checkout, "checkout", "-q", "feat/cart");
  says(refusal(q, ["feat/cart"]), `feat/cart is checked out in ${q.checkout}: switch to another branch, then run again (nothing was pushed)`);
  git(q.checkout, "commit", "-q", "--allow-empty", "-m", "ci: made on the host");
  git(q.checkout, "checkout", "-q", "main");
  says(refusal(q, ["feat/cart"]), `${q.checkout}'s feat/cart is ahead of the mailbox's (commits made on the host, which the mailbox lacks): leave feat/cart out of the batch (a branch built on it goes against its open PR): nothing was pushed`);
  git(q.checkout, "branch", "-q", "-f", "feat/cart", "main");
  git(q.checkout, "checkout", "-q", "feat/cart");
  git(q.checkout, "commit", "-q", "--allow-empty", "-m", "someone else");
  git(q.checkout, "checkout", "-q", "main");
  says(refusal(q, ["feat/cart"]), `${q.checkout}'s feat/cart has diverged from the mailbox's (only a fast-forward is taken): nothing was pushed`);
  const r = fresh();
  addBranch(r, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  git(r.seed, "checkout", "-q", "feat/cart");
  git(r.seed, "commit", "-q", "--allow-empty", "-m", "fix(cart): later");
  git(r.seed, "push", "-q", r.paths.mailbox, "feat/cart");
  says(refusal(r, ["feat/menu"]), "feat/menu shares commits with feat/cart that aren't in main, without being built on its tip (built on an older feat/cart?): merge feat/cart into feat/menu in the VM, then run again (nothing was pushed)");
});

test("SND-R1: three branches, two with a problem: both printed under their branch, nothing asked nor pushed; the dry run prints the same list", () => {
  const p = fresh();
  addBranch(p, "fix/untitled", "main", ["not a title"]);
  const names = ["fix/untitled", "feat/cart", "feat/nothere"];
  const user = answering(true);
  const before = refsOf(p);
  const result = runBatch(config, p.project, names, { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.match(result.error, /^2 problems in 2 branches: nothing was pushed\n/);
  const list = listOf(result.error);
  assert.deepEqual(list.filter((line) => !line.startsWith(" ")), ["fix/untitled", "feat/nothere"]);
  assert.match(list[1], /^ {2}problem: fix\/untitled has no commit titled/);
  assert.deepEqual(list.slice(-2), ["  problem: the mailbox has no branch feat/nothere: nothing was pushed", "  not checked: its commits, base, title and pull request (the mailbox has no such branch)"]);
  const said = [];
  let real = 0;
  const sync = ({ dryRun }) => ((real += dryRun ? 0 : 1), { ok: true });
  const dry = runBatch(config, p.project, names, { ...p.options, sync, dryRun: true, confirm: user.confirm, say: (line) => said.push(line) });
  assert.equal(dry.ok, false);
  assert.equal(dry.error, "2 problems in 2 branches: nothing was pushed");
  const at = said.indexOf(list[0]);
  assert.deepEqual(said.slice(at, at + list.length), list);
  assert.ok(said.findIndex((line) => /^git push/.test(line)) > at, "the steps come after the list");
  assert.equal(real, 0);
  assert.equal(user.asked.length, 0);
  assert.equal(creates(p).length, 0);
  assert.deepEqual(refsOf(p), before);
});

test("SND-R1: one branch with two independent problems has both; a branch with no base has its title said not checked", () => {
  const p = fresh();
  addBranch(p, "fix/untitled", "main", ["not a title"]);
  git(p.checkout, "fetch", "-q", p.paths.mailbox, "fix/untitled:fix/untitled");
  git(p.checkout, "checkout", "-q", "fix/untitled");
  addBranch(p, "feat/menu", "feat/cart", ["wip"]);
  const list = listOf(runBatch(config, p.project, ["fix/untitled", "feat/menu"], { ...p.options, confirm: answering(true).confirm }).error);
  const [untitled, menu] = [list.slice(0, list.indexOf("feat/menu")), list.slice(list.indexOf("feat/menu"))];
  assert.equal(untitled.filter((line) => line.startsWith("  problem: ")).length, 2);
  assert.match(untitled.join("\n"), /has no commit titled[\s\S]*is checked out in/);
  assert.match(menu[1], /^ {2}problem: feat\/menu is built on feat\/cart, not in the batch/);
  assert.deepEqual(menu.slice(2), ["  not checked: its title and pull request (no base is known for it)"]);
});

test("SND-R1: a problem between two branches is said under each; a left-out base's problem under each branch built on it", () => {
  const p = fresh();
  addBranch(p, "feat/copy", "feat/cart", []);
  const twins = runBatch(config, p.project, ["feat/cart", "feat/copy"], { ...p.options, confirm: answering(true).confirm }).error;
  assert.match(twins, /\nfeat\/cart\n {2}problem: feat\/cart and feat\/copy are at the same commit.*\n[\s\S]*\nfeat\/copy\n {2}problem: feat\/copy and feat\/cart are at the same commit/);
  const q = fresh();
  addBranch(q, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  addBranch(q, "feat/order", "feat/menu", ["feat(order): the order"]);
  openPr(q, 5, "feat/cart", ref(q.paths.mailbox, "refs/heads/feat/cart~1"));
  const lagging = runBatch(config, q.project, ["feat/menu", "feat/order"], { ...q.options, confirm: answering(true).confirm }).error;
  assert.equal(lagging.match(/feat\/cart has commits its open PR #5 lacks/g).length, 2);
  // Its PR is open, so the base is known, and the titles were read.
  assert.doesNotMatch(lagging, /not checked/);
});

test("SND-R1: gh failing stops the run with one error, not one problem per branch", () => {
  const p = fresh();
  addBranch(p, "fix/menu", "main", ["fix(menu): the typo"]);
  addBranch(p, "fix/untitled", "main", ["not a title"]);
  const gh = join(p.tools, "gh-broken");
  writeFileSync(gh, "#!/bin/sh\necho 'gh: not logged in' >&2\nexit 4\n", { mode: 0o755 });
  // Asked for an open PR, or for the merged PR of a branch without a title.
  for (const names of [["feat/cart", "fix/menu"], ["fix/untitled", "fix/menu"]]) {
    const user = answering(true);
    const result = runBatch(config, p.project, names, { ...p.options, gh, confirm: user.confirm });
    assert.equal(result.ok, false);
    assert.equal(result.error.match(/gh pr list failed: gh: not logged in/g).length, 1);
    assert.doesNotMatch(result.error, /problem/);
    assert.equal(user.asked.length, 0);
  }
});

test("SND-R1: only names the gate refuses: all listed, without a sync nor a bundle", () => {
  const p = fresh();
  const asked = [];
  const options = { ...p.options, sync: () => (asked.push("sync"), { ok: true }), bundle: () => (asked.push("bundle"), p.options.bundle()), confirm: answering(true).confirm };
  const result = runBatch(config, p.project, ["main", "feature/x\nfeat/forged"], options);
  assert.match(result.error, /^2 problems in 2 branches/);
  assert.equal(listOf(result.error).filter((line) => !line.startsWith(" ")).length, 2);
  assert.deepEqual(asked, []);
});

test("SND-R1: a field of GitHub's with a newline makes no line of its own", () => {
  const p = fresh();
  writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ number: 7, state: "OPEN", headRefName: "feat/cart", baseRefName: `old\nfix/forged\n${"x".repeat(300)}` }]));
  const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: answering(true).confirm });
  const list = listOf(result.error);
  assert.equal(list.length, 2);
  assert.match(list[1], /goes against old\\nfix\/forged\\nx+…, not main/);
});

test("SND-R1: the dry run says when GitHub's main isn't the mailbox's, or can't be read, and goes on", () => {
  const p = fresh();
  const other = join(scratch, `other-${p.project}`);
  git(scratch, "clone", "-q", p.origin, other);
  git(other, "commit", "-q", "--allow-empty", "-m", "chore: on GitHub only");
  git(other, "push", "-q", "origin", "main");
  const before = refsOf(p);
  const dry = () => {
    const said = [];
    const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, dryRun: true, confirm: answering(true).confirm, say: (line) => said.push(line) });
    assert.equal(result.ok, true, result.error);
    return said.join("\n");
  };
  assert.match(dry(), /GitHub's main is not the mailbox's/);
  assert.deepEqual(refsOf(p), before);
  git(p.checkout, "remote", "set-url", "origin", join(scratch, "nowhere.git"));
  assert.match(dry(), /GitHub's main can't be fetched[\s\S]*gh pr create --base main --head feat\/cart/);
});

test("SND-Q11: with the sync's lock held by another run, a run stops and names the holder; the lock is free during the question and after", async () => {
  const { takeLock, releaseLock } = await import("./pool-lock.mjs");
  const p = fresh();
  assert.equal(takeLock(lockOf(p), "nbs: the timer's pass", new Date()).ok, true);
  for (const dryRun of [true, false]) {
    let bundled = 0;
    const user = answering(true);
    const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, dryRun, bundle: () => ((bundled += 1), p.options.bundle()), confirm: user.confirm });
    assert.equal(result.ok, false);
    assert.match(result.error, new RegExp(`nbs: the timer's pass, pid ${process.pid}.*run again`));
    assert.equal(bundled, 0);
    assert.equal(user.asked.length, 0);
  }
  releaseLock(lockOf(p));
  const seen = [];
  const bundle = () => (seen.push(existsSync(lockOf(p))), p.options.bundle());
  const confirm = () => (seen.push(existsSync(lockOf(p))), false);
  runBatch(config, p.project, ["feat/cart"], { ...p.options, bundle, confirm });
  assert.deepEqual(seen, [true, false]);
  runBatch(config, p.project, ["feat/nothere"], { ...p.options, confirm });
  assert.equal(existsSync(lockOf(p)), false, "released when a problem stops the run");
});

test("SND-R1: a name the gate refuses doesn't stop the checks of the others: one sync, one bundle, every problem", () => {
  const p = fresh();
  const asked = [];
  const user = answering(true);
  const options = { ...p.options, sync: () => (asked.push("sync"), { ok: true }), bundle: () => (asked.push("bundle"), p.options.bundle()), confirm: user.confirm };
  const result = runBatch(config, p.project, ["feature/x", "feat/cart", "feat/nothere"], options);
  assert.match(result.error, /^2 problems in 2 branches/);
  assert.match(problemsOf(result.error, "feature/x"), /not a branch the gate accepts/);
  assert.match(problemsOf(result.error, "feat/nothere"), /the mailbox has no branch/);
  assert.deepEqual(asked, ["sync", "bundle"]);
  assert.equal(user.asked.length, 0);
});

test("SND-R1: no refusal of one branch hides another branch's problem", () => {
  /** The branch's own refusal, and the one of a branch the mailbox lacks, each under its branch. */
  const both = (p, branch, words) => {
    const user = answering(true);
    const result = runBatch(config, p.project, [branch, "feat/nothere"], { ...p.options, confirm: user.confirm });
    assert.match(problemsOf(result.error, branch), words);
    assert.match(problemsOf(result.error, "feat/nothere"), /the mailbox has no branch/);
    assert.equal(user.asked.length, 0);
    assert.equal(creates(p).length, 0);
  };
  const p = fresh();
  git(p.checkout, "fetch", "-q", p.paths.mailbox, "feat/cart:feat/cart");
  git(p.checkout, "checkout", "-q", "feat/cart");
  git(p.checkout, "commit", "-q", "--allow-empty", "-m", "ci: made on the host");
  const hostTip = git(p.checkout, "rev-parse", "HEAD");
  git(p.checkout, "checkout", "-q", "main");
  both(p, "feat/cart", /feat\/cart is ahead of the mailbox's/);
  git(p.checkout, "branch", "-q", "-f", "feat/cart", "main");
  git(p.checkout, "checkout", "-q", "feat/cart");
  git(p.checkout, "commit", "-q", "--allow-empty", "-m", "someone else");
  git(p.checkout, "checkout", "-q", "main");
  both(p, "feat/cart", /feat\/cart has diverged from the mailbox's/);
  git(p.checkout, "branch", "-q", "-D", "feat/cart");
  writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ number: 7, state: "OPEN", headRefName: "feat/cart", baseRefName: "feat/old" }]));
  both(p, "feat/cart", /open PR #7 goes against feat\/old, not main/);
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  openPr(p, 5, "feat/cart", undefined);
  both(p, "feat/menu", /gh gave no head commit for feat\/cart's open PR #5/);
  // The host's commit in the PR, the VM's own in the mailbox: the checkout holds both.
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "fix(cart): later, in the VM");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  both(p, "feat/menu", /feat\/menu shares commits with feat\/cart/);
  addBranch(p, "feat/order", "feat/cart", ["feat(order): the order"]);
  git(p.checkout, "fetch", "-q", p.paths.mailbox, "feat/cart");
  openPr(p, 5, "feat/cart", hostTip);
  both(p, "feat/order", /feat\/cart's open PR #5 and the mailbox's feat\/cart each hold commits the other lacks: merge PR #5 on GitHub first, then run again \(nothing was pushed\)/);
});

test("SND-R1: shared commits are said under each of the two branches", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "fix(cart): later");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const { error } = runBatch(config, p.project, ["feat/cart", "feat/menu"], { ...p.options, confirm: answering(true).confirm });
  assert.match(problemsOf(error, "feat/cart"), /problem: feat\/cart shares commits with feat\/menu that aren't in main/);
  assert.match(problemsOf(error, "feat/menu"), /problem: feat\/menu shares commits with feat\/cart that aren't in main/);
});

test("SND-R1: a branch without a problem of its own but without a base either has its title said not checked", () => {
  const p = fresh();
  addBranch(p, "feat/copy", "feat/cart", []);
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  const { error } = runBatch(config, p.project, ["feat/cart", "feat/copy", "feat/menu"], { ...p.options, confirm: answering(true).confirm });
  assert.match(error, /^2 problems in 2 branches/);
  assert.equal(problemsOf(error, "feat/menu"), "  not checked: its title and pull request (no base is known for it)");
});

test("SND-R1: factory's bundle failing stops the run with one error", () => {
  const p = fresh();
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart", "feat/nothere"], { ...p.options, bundle: () => ({ ok: false, error: "sudo: a password is required" }), confirm: user.confirm });
  assert.equal(result.ok, false);
  assert.equal(result.error, "factory's bundle: sudo: a password is required");
  assert.equal(user.asked.length, 0);
});

// SND-R2, SND-R12: nbs pr --check lists the problems, sends nothing and needs no terminal.

/** A check, with what it said. */
const checking = (p, names, options = {}) => {
  const said = [];
  const { bundle, factoryUid, gh } = p.options;
  const result = runCheck(options.config ?? config, p.project, names, { bundle, factoryUid, gh, say: (line) => said.push(line), ...options });
  return { ...result, said };
};
const prsOnGitHub = (p, prs) => writeFileSync(join(p.tools, "prs.json"), JSON.stringify(prs));
const tipOf = (p, name) => ref(p.paths.mailbox, `refs/heads/${name}`);
const executable = (path, lines) => (writeFileSync(path, ["#!/bin/sh", ...lines, ""].join("\n"), { mode: 0o755 }), path);

test("SND-R2: the branches named are listed with their problems, in the words of a send; nothing is changed", () => {
  const p = fresh();
  addBranch(p, "fix/untitled", "main", ["not a title"]);
  const before = refsOf(p);
  const { ok, error, said } = checking(p, ["fix/untitled", "feat/cart", "feat/nothere"]);
  assert.equal(ok, false);
  assert.equal(error, "2 problems in 2 branches: nothing was pushed");
  assert.equal(said[0], "the state copy's age is not known");
  assert.equal(said[1], `fix/untitled  ${tipOf(p, "fix/untitled").slice(0, 7)} -> main  (no usable title)`);
  assert.match(said[2], /^ {2}problem: fix\/untitled has no commit titled/);
  assert.deepEqual(said.slice(-8), [
    `feat/cart  ${tipOf(p, "feat/cart").slice(0, 7)} -> main  feat(cart): add the cart`,
    "  checks: no record",
    "  not ready: no full check at its tip",
    "feat/nothere",
    "  problem: the mailbox has no branch feat/nothere: nothing was pushed",
    "  not checked: its commits, base, title and pull request (the mailbox has no such branch)",
    "  not ready: 1 problem",
    "1 not ready, 2 with problems",
  ]);
  const clean = checking(p, ["feat/cart", "feat/cart"]);
  assert.equal(clean.ok, true, clean.error);
  assert.deepEqual(clean.said, [said[0], said.at(-8), "  checks: no record", "  not ready: no full check at its tip", "1 not ready"]);
  assert.deepEqual(refsOf(p), before);
  assert.ok(calls(p.tools).every(({ args }) => args[0] === "pr" && args[1] === "list"), "gh is only read");
  assert.equal(existsSync(lockOf(p)), false);
});

test("SND-R2: without a branch, every branch of the mailbox not in its main, their pull requests in one list", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  addBranch(p, "fix/untitled", "main", ["not a title"]);
  addBranch(p, "feat/merged", "main", []);
  prsOnGitHub(p, [
    { number: 6, state: "OPEN", headRefName: "feat/menu", baseRefName: "feat/cart", headRefOid: tipOf(p, "feat/menu") },
    { number: 5, state: "OPEN", headRefName: "feat/cart", baseRefName: "main", headRefOid: ref(p.paths.mailbox, "refs/heads/feat/cart~1") },
    { number: 4, state: "CLOSED", headRefName: "fix/untitled", baseRefName: "main", headRefOid: tipOf(p, "fix/untitled") },
  ]);
  const { ok, said } = checking(p, []);
  assert.equal(ok, false);
  assert.deepEqual(said.filter((line) => !/^ {4}|^ {2}checks: |^ {2}not ready: |^the state copy/.test(line)).map((line) => line.replace(/ {2}[0-9a-f]{7} /, " ").replace(/(no commit titled).*/, "$1")), [
    "feat/cart -> main  feat(cart): add the cart",
    "  pull request #5 open, behind the mailbox's tip",
    "feat/menu -> feat/cart  feat(menu): the menu",
    "  pull request #6 open, at the mailbox's tip",
    "fix/untitled -> main  (no usable title)",
    "  problem: fix/untitled has no commit titled",
    "2 not ready, 1 with problems",
  ]);
  assert.equal(calls(p.tools).length, 1, "one gh pr list for the whole mailbox");
});

test("SND-R2: an open pull request is said for a branch named or not; one against another base is the problem it is for a send", () => {
  const p = fresh();
  const pullRequest = { number: 7, state: "OPEN", headRefName: "feat/cart", baseRefName: "main", headRefOid: tipOf(p, "feat/cart") };
  prsOnGitHub(p, [pullRequest]);
  for (const names of [[], ["feat/cart"]]) {
    const { ok, error, said } = checking(p, names);
    assert.equal(ok, true, error);
    assert.equal(said[2], "  pull request #7 open, at the mailbox's tip");
  }
  prsOnGitHub(p, [{ ...pullRequest, baseRefName: "feat/old" }]);
  for (const names of [[], ["feat/cart"]]) {
    const { ok, said } = checking(p, names);
    assert.equal(ok, false);
    assert.match(said.join("\n"), /problem: feat\/cart's open PR #7 goes against feat\/old, not main/);
  }
});

test("SND-R2, PRM-D14: a branch merged then worked on takes its merged pull request's title, from the one list", () => {
  const p = fresh();
  const merged = tipOf(p, "feat/cart");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart:main");
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "more, without a title");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  prsOnGitHub(p, [{ number: 5, state: "MERGED", title: "feat(cart): add the cart", headRefName: "feat/cart", baseRefName: "main", headRefOid: merged }]);
  const { ok, error, said } = checking(p, []);
  assert.equal(ok, true, error);
  assert.match(said.join("\n"), /^feat\/cart {2}[0-9a-f]{7} -> main {2}feat\(cart\): add the cart \(continued\)$/m);
  assert.equal(calls(p.tools).length, 1);
});

test("SND-R2: when GitHub's list is full, a branch it doesn't show is asked for by name", () => {
  const p = fresh();
  addBranch(p, "fix/menu", "main", ["fix(menu): the typo"]);
  const others = Array.from({ length: 999 }, (_, i) => ({ number: 5000 - i, state: "MERGED", headRefName: `feat/other-${i}`, baseRefName: "main" }));
  const [shown, hidden] = [["fix/menu", 6], ["feat/cart", 5]].map(([name, number]) => ({ number, state: "OPEN", headRefName: name, baseRefName: "main", headRefOid: tipOf(p, name) }));
  prsOnGitHub(p, [...others, shown, hidden]);
  const { ok, error, said } = checking(p, []);
  assert.equal(ok, true, error);
  assert.match(said.join("\n"), /feat\/cart .*\n {2}pull request #5 open/);
  const [list, ...byName] = calls(p.tools).map(({ args }) => args);
  assert.equal(list.includes("--head"), false);
  assert.deepEqual(byName.map((args) => args[args.indexOf("--head") + 1]), ["feat/cart"]);
});

test("SND-R2: branches already in main: said when named, not looked at otherwise; nothing asked of GitHub's list", () => {
  const p = fresh();
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart:main");
  const named = checking(p, ["feat/cart"]);
  assert.equal(named.ok, true, named.error);
  assert.match(named.said.join("\n"), /^feat\/cart's tip is already in main: nothing to send$/m);
  const all = checking(p, []);
  assert.equal(all.ok, true, all.error);
  assert.equal(all.said.at(-1), "every branch of the mailbox is in its main: nothing to check");
  assert.equal(calls(p.tools).length, 0);
});

test("SND-R2, SND-D8: main is never synced: GitHub's being another, or unreadable, is said and the check goes on", () => {
  const p = fresh();
  const other = join(scratch, `other-${p.project}`);
  git(scratch, "clone", "-q", p.origin, other);
  git(other, "commit", "-q", "--allow-empty", "-m", "chore: on GitHub only");
  git(other, "push", "-q", "origin", "main");
  const before = refsOf(p);
  const ahead = checking(p, []);
  assert.equal(ahead.ok, true, ahead.error);
  assert.equal(ahead.said.filter((line) => line.startsWith("GitHub's main is not the mailbox's")).length, 1);
  assert.deepEqual(refsOf(p), before);
  git(p.checkout, "remote", "set-url", "origin", join(scratch, "nowhere.git"));
  const unread = checking(p, []);
  assert.equal(unread.ok, true, unread.error);
  assert.match(unread.said.join("\n"), /GitHub's main can't be fetched[\s\S]*\nfeat\/cart /);
});

test("SND-R2: what concerns the whole run stops the check: no split layout, no checkout, another origin, gh, the bundle", () => {
  const stops = (p, words, options, names = []) => {
    const { ok, error, said } = checking(p, names, options);
    assert.equal(ok, false);
    assert.match(error, words);
    assert.deepEqual(said.filter((line) => /^(feat|fix)\//.test(line)), [], "no branch is listed");
    assert.equal(existsSync(lockOf(p)), false);
  };
  const p = fresh();
  stops(p, /needs the split layout/, { config: { ...config, layout: undefined } });
  const asked = [];
  const bundle = () => (asked.push("bundle"), p.options.bundle());
  stops(p, /not github\.com\/me\/shop/, { bundle, config: { ...config, projects: [{ name: p.project, owner: "me", repo: "shop" }] } });
  assert.deepEqual(asked, []);
  stops(p, /^factory's bundle: sudo: a password is required$/, { bundle: () => ({ ok: false, error: "sudo: a password is required" }) });
  const gh = executable(join(p.tools, "gh-broken"), ["echo 'gh: not logged in' >&2", "exit 4"]);
  stops(p, /^gh pr list failed: gh: not logged in$/, { gh });
  stops(p, /feat\/cart: gh pr list failed: gh: not logged in$|^gh pr list failed: gh: not logged in$/, { gh }, ["feat/cart"]);
  rmSync(p.checkout, { recursive: true });
  stops(p, /no checkout at /);
});

test("SND-R2: only names the gate refuses: listed without a bundle", () => {
  const p = fresh();
  const { ok, error, said } = checking(p, ["main", "feature/x"], { bundle: () => assert.fail("no bundle is needed") });
  assert.equal(ok, false);
  assert.match(error, /^2 problems in 2 branches/);
  assert.deepEqual(said.filter((line) => !line.startsWith(" ")), ["main", "feature/x"]);
});

test("SND-Q11: a check stops and names the holder when another run holds the sync's lock", async () => {
  const { takeLock, releaseLock } = await import("./pool-lock.mjs");
  const p = fresh();
  assert.equal(takeLock(lockOf(p), "nbs: the timer's pass", new Date()).ok, true);
  const { ok, error } = checking(p, [], { bundle: () => assert.fail("nothing is refreshed") });
  releaseLock(lockOf(p));
  assert.equal(ok, false);
  assert.match(error, new RegExp(`nbs: the timer's pass, pid ${process.pid}.*run again`));
});

test("SND-R2: an origin that never answers is said at the time limit and the check goes on, git told never to ask", () => {
  const p = fresh();
  const seen = join(p.tools, "ssh-env");
  const ssh = executable(join(p.tools, "slow-ssh"), [`env > '${seen}'`, "exec sleep 30"]);
  git(p.checkout, "remote", "set-url", "origin", "ssh://git@example.invalid/shop.git");
  git(p.checkout, "config", "core.sshCommand", ssh);
  const started = Date.now();
  const { ok, error, said } = checking(p, [], { timeoutMs: 3000 });
  assert.ok(Date.now() - started < 20_000, "it doesn't wait for the answer");
  assert.equal(ok, true, error);
  assert.match(said.join("\n"), /GitHub's main can't be fetched: no answer in 3 s[\s\S]*\nfeat\/cart /);
  assert.equal(existsSync(lockOf(p)), false);
  const env = readFileSync(seen, "utf8").split("\n");
  for (const setting of ["GIT_TERMINAL_PROMPT=0", "GIT_ASKPASS=", "SSH_ASKPASS_REQUIRE=never"]) assert.ok(env.includes(setting), setting);
});

test("SND-R2: a gh that never answers stops the check at the time limit; the lock is released", () => {
  const p = fresh();
  const gh = executable(join(p.tools, "gh-slow"), ["exec sleep 30"]);
  const started = Date.now();
  for (const names of [[], ["feat/cart"]]) {
    const { ok, error } = checking(p, names, { gh, timeoutMs: 1000 });
    assert.equal(ok, false);
    assert.match(error, /gh pr list failed: no answer in 1 s/);
    assert.equal(existsSync(lockOf(p)), false);
  }
  assert.ok(Date.now() - started < 20_000, "it doesn't wait for the answer");
});

test("SND-R2, SND-Q11: a check given no limit gives each network command 10 minutes; it reads under the lock", () => {
  const p = fresh();
  const network = [];
  const locked = [];
  const real = childProcess.spawnSync;
  childProcess.spawnSync = (command, args, options) => {
    if (command === p.options.gh || args.includes("ls-remote")) network.push(options.timeout);
    return real(command, args, options);
  };
  syncBuiltinESMExports();
  try {
    const bundle = () => (locked.push(existsSync(lockOf(p))), p.options.bundle());
    for (const names of [[], ["feat/cart"]]) assert.equal(checking(p, names, { bundle }).ok, true);
  } finally {
    childProcess.spawnSync = real;
    syncBuiltinESMExports();
  }
  assert.ok(network.length >= 4, "ls-remote and gh, twice");
  assert.deepEqual([...new Set(network)], [600_000]);
  assert.deepEqual(locked, [true, true]);
});

test("SND-R2: without a terminal and with standard input closed, the check lists and exits 0 or 1", () => {
  const p = fresh();
  const script = join(p.tools, "check.mjs");
  const url = (name) => JSON.stringify(new URL(name, import.meta.url).href);
  writeFileSync(
    script,
    `import { runCheck } from ${url("./pr-check-io.ts")};
import { bundleBranches } from ${url("./bundle-wrappers-io.mjs")};
const config = ${JSON.stringify(config)};
const [project, ...names] = process.argv.slice(2);
const result = runCheck(config, project, names, { bundle: () => bundleBranches(config, project), factoryUid: process.getuid(), gh: ${JSON.stringify(p.options.gh)}, say: (line) => console.log(line) });
if (!result.ok) console.error(result.error);
process.exitCode = result.ok ? 0 : 1;
`,
  );
  // A session of its own has no /dev/tty.
  const run = (...names) => spawnSync("setsid", ["--wait", "sh", "-c", 'exec "$@" <&-', "sh", process.execPath, script, p.project, ...names], { encoding: "utf8", timeout: 60_000 });
  const clean = run();
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /^feat\/cart /m);
  const broken = run("feat/cart", "feat/nothere");
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /problem: the mailbox has no branch feat\/nothere/);
});

/** The git commands `run` starts, one line each; the bundle's stand-in runs git with a PATH of its own: not recorded. */
const gitCommandsOf = (p, run) => {
  const bin = join(p.tools, "bin");
  mkdirSync(bin);
  const log = join(p.tools, "git-commands");
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  executable(join(bin, "git"), [`echo "$PWD: $*" >> '${log}'`, `exec '${realGit}' "$@"`]);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    run();
  } finally {
    process.env.PATH = path;
  }
  return readFileSync(log, "utf8").split("\n").filter(Boolean);
};

test("SND-R12, ADR-0015: no git command of the check names the mailbox, and none pushes or fetches", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  const commands = gitCommandsOf(p, () => {
    assert.equal(checking(p, []).ok, true);
    assert.equal(checking(p, ["feat/menu"]).ok, false);
  });
  assert.ok(commands.some((line) => line.includes("ls-remote origin")) && commands.some((line) => line.includes(`--git-dir=${p.paths.staging}`)), "the commands are recorded");
  assert.deepEqual(commands.filter((line) => line.includes(p.paths.mailbox) || / (push|fetch|pull|checkout|switch) /.test(line)), []);
});

// SND-R3: the checks records of the state copy, in the list and in the approval.

/** That many minutes ago, and a few seconds, so the age said doesn't depend on how long the test takes. */
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000 - 5_000);
/** A record as the hourly copy brings it: `text`, or a full pass at the mailbox's tip 12 minutes ago, with `fields`. */
const recordOf = (p, branch, fields = {}, text = null) => {
  const path = join(p.paths.state, "checks", `${branch}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text ?? JSON.stringify({ sha: fields.sha ?? tipOf(p, branch), result: "pass", kind: "full", level: "full", at: minutesAgo(12).toISOString(), log: "", ...fields }));
};
/** usage.json, whose time is the copy's. */
const copiedAt = (p, at) => {
  mkdirSync(p.paths.logs, { recursive: true });
  writeFileSync(join(p.paths.logs, "usage.json"), "{}");
  utimesSync(join(p.paths.logs, "usage.json"), at, at);
};
const checksSaid = (said) => said.filter((line) => /^ {2}checks: |^the state copy/.test(line));

test("SND-R3: the check reads each branch's record in the state copy and says what it proves, with the copy's age", () => {
  const p = fresh();
  for (const name of ["feat/older", "feat/zlast", "fix/menu"]) addBranch(p, name, "main", [`${name.replace("/", "(")}): the change`]);
  recordOf(p, "feat/cart");
  recordOf(p, "feat/older", { sha: ref(p.paths.mailbox, "refs/heads/main") });
  recordOf(p, "feat/zlast", { level: "light" });
  recordOf(p, "fix/menu", { result: "fail" });
  // More records than the review reads (500), most of them before feat/zlast's: its own file is read all the same.
  for (let i = 0; i < 501; i += 1) recordOf(p, `feat/gone-${i}`, { sha: "0".repeat(40) });
  copiedAt(p, minutesAgo(80));
  const all = checking(p, []);
  assert.equal(all.ok, true, all.error);
  assert.deepEqual(checksSaid(all.said), [
    "the state copy is 1 h 20 min old: stale",
    "  checks: full check passed at this tip (12 min ago)",
    "  checks: passed at an older tip (12 min ago)",
    "  checks: light check only (12 min ago)",
    "  checks: failed (12 min ago)",
  ]);
  copiedAt(p, minutesAgo(5));
  assert.deepEqual(checksSaid(checking(p, ["fix/menu"]).said), ["the state copy is 5 min old", "  checks: failed (12 min ago)"]);
  // A branch already in main has nothing to send: neither its record nor the copy's age is said.
  addBranch(p, "feat/empty", "main", []);
  assert.deepEqual(checksSaid(checking(p, ["feat/empty"]).said), []);
});

test("SND-R3: a record or a state copy that can't be read is no record, never an error", () => {
  const p = fresh();
  const said = () => {
    const result = checking(p, ["feat/cart"]);
    assert.equal(result.ok, true, result.error);
    return checksSaid(result.said)[1];
  };
  recordOf(p, "feat/cart", {}, "{");
  assert.equal(said(), "  checks: no record (record unreadable: not JSON)");
  // A link is never followed, even to a good record.
  recordOf(p, "feat/elsewhere", { sha: tipOf(p, "feat/cart") });
  const path = join(p.paths.state, "checks/feat/cart.json");
  rmSync(path);
  symlinkSync("elsewhere.json", path);
  assert.equal(said(), "  checks: no record");
  rmSync(p.paths.state, { recursive: true });
  writeFileSync(p.paths.state, "not a folder");
  assert.equal(said(), "  checks: no record");
});

test("SND-R3, SND-D2: a named branch without a full pass at its tip is sent after approval, whose text names it and no other", () => {
  const p = fresh();
  addBranch(p, "fix/menu", "main", ["fix(menu): the typo"]);
  addBranch(p, "feat/empty", "main", []);
  recordOf(p, "feat/cart");
  copiedAt(p, minutesAgo(5));
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart", "fix/menu", "feat/empty"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(user.asked[0].slice(-3, -1), ["  sent without a full check passed at its tip (the state copy is 5 min old):", "    fix/menu: no record"]);
  assert.deepEqual(creates(p).map((call) => arg(call, "--head")), ["feat/cart", "fix/menu"]);
});

test("SND-R3: without a state copy, a named branch is still sent after approval; with a full pass, the approval says nothing of it", () => {
  const bare = fresh();
  const user = answering(true);
  assert.equal(runBatch(config, bare.project, ["feat/cart"], { ...bare.options, confirm: user.confirm }).ok, true);
  assert.deepEqual(user.asked[0].slice(-3, -1), ["  sent without a full check passed at its tip (the state copy's age is not known):", "    feat/cart: no record"]);
  assert.equal(creates(bare).length, 1);
  const proven = fresh();
  recordOf(proven, "feat/cart");
  const again = answering(true);
  assert.equal(runBatch(config, proven.project, ["feat/cart"], { ...proven.options, confirm: again.confirm }).ok, true);
  assert.doesNotMatch(again.asked[0].join("\n"), /full check|state copy/);
});

// SND-R5: nbs pr --ready sends the ready branches of the mailbox, bases first, after one approval.

/** A --ready run answered `answer`: its result, what it said and what it asked. */
const readying = (p, answer = true, options = {}) => {
  const said = [];
  const user = answering(answer);
  const result = runReady(config, p.project, { ...p.options, confirm: user.confirm, say: (line) => said.push(line), ...options });
  return { ...result, said, asked: user.asked };
};
/** What the check says of a branch's readiness: "ready", or its reasons. */
const readinessSaid = (said, name) => {
  const start = said.findIndex((line) => line.startsWith(`${name}  `));
  return said.slice(start).find((line) => /^ {2}(ready$|not ready: )/.test(line)).trim().replace("not ready: ", "");
};
const commitOn = (p, name, subject) => {
  git(p.seed, "checkout", "-q", name);
  git(p.seed, "commit", "-q", "--allow-empty", "-m", subject);
  git(p.seed, "push", "-q", p.paths.mailbox, name);
};

test("SND-R5: of a stack of four whose third branch has no full pass, the first two are sent after one approval, which says why the others wait", () => {
  const p = fresh();
  addBranch(p, "feat/a-menu", "feat/cart", ["feat(menu): the menu"]);
  addBranch(p, "feat/order", "feat/a-menu", ["feat(order): the order"]);
  addBranch(p, "feat/pay", "feat/order", ["feat(pay): the payment"]);
  addBranch(p, "fix/untitled", "main", ["not a title"]);
  addBranch(p, "feat/merged", "main", []);
  for (const name of ["feat/cart", "feat/a-menu", "feat/pay", "fix/untitled"]) recordOf(p, name);
  copiedAt(p, minutesAgo(5));
  let bundled = 0;
  const { ok, error, asked } = readying(p, true, { bundle: () => ((bundled += 1), p.options.bundle()) });
  assert.equal(ok, true, error);
  assert.equal(bundled, 1);
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].filter((line) => !/^ {6}/.test(line)), [
    "  left out, not ready:",
    "    feat/order: no full check at its tip (checks: no record)",
    "    feat/pay: its base feat/order isn't ready",
    "    fix/untitled: 1 problem",
    `    nbs pr ${p.project} --check says the rest of these problems`,
    `nbs pr ${p.project}: to GitHub, in this order (each pushed, then its PR opened against its base, or its open PR updated):`,
    "  1. feat/cart → main: feat(cart): add the cart",
    "     - wip",
    "     - feat(cart): add the cart",
    "  2. feat/a-menu → feat/cart: feat(menu): the menu",
    "     - feat(menu): the menu",
    "  chosen by the checks records (the state copy is 5 min old)",
    "Push these 2 branches to GitHub and open their PRs, yes or no?",
  ]);
  assert.match(asked[0].join("\n"), /\n {6}problem: fix\/untitled has no commit titled/);
  assert.deepEqual(creates(p).map((call) => [arg(call, "--head"), arg(call, "--base")]), [["feat/cart", "main"], ["feat/a-menu", "feat/cart"]]);
  assert.equal(ref(p.origin, "refs/heads/feat/a-menu"), tipOf(p, "feat/a-menu"));
  for (const name of ["feat/order", "feat/pay", "fix/untitled", "feat/merged"]) assert.equal(maybeRef(p.origin, `refs/heads/${name}`), null, name);
});

test("SND-R5: nothing ready is one line and no failure, even with a problem; nothing asked nor pushed", () => {
  const p = fresh();
  addBranch(p, "fix/untitled", "main", ["not a title"]);
  const before = refsOf(p);
  const { ok, error, said, asked } = readying(p);
  assert.equal(ok, true, error);
  assert.deepEqual(said, [`none of the 2 branches not in main is ready (the state copy's age is not known): nothing was pushed; nbs pr ${p.project} --check says why`]);
  const dry = readying(p, true, { dryRun: true });
  assert.equal(dry.ok, true, dry.error);
  assert.deepEqual(dry.said, said);
  assert.deepEqual(refsOf(p), before);
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart:main");
  git(p.seed, "push", "-q", p.paths.mailbox, ":fix/untitled");
  assert.deepEqual(readying(p).said, ["every branch of the mailbox is in its main: nothing to send"]);
  assert.equal(asked.length, 0);
  assert.equal(creates(p).length, 0);
});

test("SND-R5, PRM-D15: declined, nothing is pushed and the run says so; what is pushed is what was approved", () => {
  const p = fresh();
  recordOf(p, "feat/cart");
  const declined = readying(p, false);
  assert.equal(declined.ok, false);
  assert.equal(declined.error, "not approved: nothing was pushed");
  assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null);
  const approvedTip = tipOf(p, "feat/cart");
  assert.equal(readying(p, true, { confirm: () => (commitOn(p, "feat/cart", "feat(cart): after the question"), true) }).ok, true);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), approvedTip);
});

test("SND-R5, PRM-R9: the dry run says the branches left out, then the steps of the ready ones; pushes and asks nothing", () => {
  const p = fresh();
  addBranch(p, "fix/menu", "main", ["fix(menu): the typo"]);
  addBranch(p, "fix/untitled", "main", ["not a title"]);
  recordOf(p, "feat/cart");
  const syncs = [];
  const { ok, error, said, asked } = readying(p, true, { dryRun: true, sync: (options) => (syncs.push(options), { ok: true }) });
  assert.equal(ok, true, error);
  assert.deepEqual(syncs, [{ dryRun: true }]);
  assert.equal(asked.length, 0);
  const text = said.join("\n");
  assert.match(text, / {2}left out, not ready:\n {4}fix\/menu: no full check at its tip \(checks: no record\)\n {4}fix\/untitled: 1 problem\b.*\n {6}problem: fix\/untitled has no commit titled/);
  assert.match(text, /gh pr create --base main --head feat\/cart/);
  assert.doesNotMatch(text, /--head fix\//);
  assert.match(said.at(-1), /^one approval asked for the whole batch \(feat\/cart\)/);
  assert.doesNotMatch(text, /GitHub's main is not the mailbox's/);
  assert.equal(creates(p).length, 0);
  assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null);
  // SND-D8: a dry run doesn't sync: it says when the mailbox's main isn't GitHub's.
  git(p.seed, "checkout", "-q", "main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "chore: later");
  git(p.seed, "push", "-q", p.paths.mailbox, "main");
  assert.match(readying(p, true, { dryRun: true }).said[0], /^GitHub's main is not the mailbox's/);
});

test("SND-R5: an open pull request behind the tip gets the new commits; one that has them is left out, and is still a base", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  addBranch(p, "fix/typo", "main", ["fix(typo): one", "fix(typo): two"]);
  for (const name of ["feat/cart", "feat/menu", "fix/typo"]) recordOf(p, name);
  prsOnGitHub(p, [
    { number: 6, state: "OPEN", headRefName: "fix/typo", baseRefName: "main", headRefOid: ref(p.paths.mailbox, "refs/heads/fix/typo~1") },
    { number: 5, state: "OPEN", headRefName: "feat/cart", baseRefName: "main", headRefOid: tipOf(p, "feat/cart") },
  ]);
  const { ok, error, asked } = readying(p);
  assert.equal(ok, true, error);
  const shown = asked[0].join("\n");
  assert.match(shown, /1\. feat\/menu → feat\/cart \(PR #5 open\): feat\(menu\): the menu/);
  assert.match(shown, /2\. fix\/typo → main: fix\(typo\): one \(PR #6 open: its new commits added\)/);
  assert.match(shown, / {4}feat\/cart: its pull request #5 already has its tip\n/);
  assert.deepEqual(creates(p).map((call) => [arg(call, "--head"), arg(call, "--base")]), [["feat/menu", "feat/cart"]]);
  assert.equal(ref(p.origin, "refs/heads/fix/typo"), tipOf(p, "fix/typo"));
  assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null, "a branch left out is never pushed");
});

test("SND-R5, PRM-D21: where an open pull request's head stands is read from the mailbox, else from the checkout", () => {
  const p = fresh();
  recordOf(p, "feat/cart");
  const saidFor = (headRefOid) => {
    prsOnGitHub(p, [{ number: 5, state: "OPEN", headRefName: "feat/cart", baseRefName: "main", headRefOid }]);
    return readinessSaid(checking(p, []).said, "feat/cart");
  };
  git(p.checkout, "fetch", "-q", p.paths.mailbox, "feat/cart:made-here");
  git(p.checkout, "checkout", "-q", "made-here");
  git(p.checkout, "commit", "-q", "--allow-empty", "-m", "ci: made on the host");
  const ahead = git(p.checkout, "rev-parse", "HEAD");
  git(p.checkout, "checkout", "-q", "main");
  git(p.checkout, "commit", "-q", "--allow-empty", "-m", "someone else");
  const diverged = git(p.checkout, "rev-parse", "HEAD");
  assert.equal(saidFor(ahead), "its pull request #5 already has its tip");
  assert.equal(saidFor(diverged), "its pull request #5 and the mailbox's branch each hold commits the other lacks");
  assert.equal(saidFor("d".repeat(40)), "its pull request #5's head is a commit neither the mailbox nor the checkout has");
  assert.equal(saidFor(undefined), "GitHub gave no head for its pull request #5");
  assert.equal(saidFor(ref(p.paths.mailbox, "refs/heads/feat/cart~1")), "ready");
});

test("SND-R5, SND-Q8: a pull request closed or squashed keeps its branch out of --ready; work since a merge commit doesn't", () => {
  const p = fresh();
  const mergedTip = tipOf(p, "feat/cart");
  addBranch(p, "feat/refreshed", "main", ["feat(refreshed): merged too"]);
  const refreshedTip = tipOf(p, "feat/refreshed");
  addBranch(p, "feat/closed", "main", ["feat(closed): given up"]);
  addBranch(p, "feat/squashed", "main", ["feat(squashed): as one commit"]);
  addBranch(p, "feat/again", "main", ["feat(again): merged, then given up"]);
  const againTip = tipOf(p, "feat/again");
  // main takes three with merge commits, then moves; feat/refreshed gets main, the two others are worked on since.
  git(p.seed, "checkout", "-q", "main");
  for (const name of ["feat/cart", "feat/refreshed", "feat/again"]) git(p.seed, "merge", "-q", "--no-ff", "-m", `Merge ${name}`, name);
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "chore: later");
  git(p.seed, "push", "-q", p.paths.mailbox, "main");
  git(p.seed, "checkout", "-q", "feat/refreshed");
  git(p.seed, "merge", "-q", "--no-ff", "-m", "Merge main", "main");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/refreshed");
  commitOn(p, "feat/cart", "feat(cart): more");
  commitOn(p, "feat/again", "feat(again): more");
  for (const name of ["feat/cart", "feat/refreshed", "feat/closed", "feat/squashed", "feat/again"]) recordOf(p, name);
  const pr = (number, state, headRefName, headRefOid) => ({ number, state, title: `feat: ${number}`, headRefName, baseRefName: "main", headRefOid });
  prsOnGitHub(p, [
    pr(10, "CLOSED", "feat/again", tipOf(p, "feat/again")),
    pr(9, "MERGED", "feat/cart", mergedTip),
    pr(8, "MERGED", "feat/refreshed", refreshedTip),
    pr(7, "MERGED", "feat/squashed", tipOf(p, "feat/squashed")),
    pr(6, "CLOSED", "feat/closed", tipOf(p, "feat/closed")),
    // The last one decides: closed before the merge says nothing, closed after it does.
    pr(5, "CLOSED", "feat/cart", mergedTip),
    pr(4, "MERGED", "feat/again", againTip),
  ]);
  const { ok, error, asked } = readying(p, false);
  assert.equal(ok, false);
  assert.equal(error, "not approved: nothing was pushed");
  assert.deepEqual(asked[0].filter((line) => /^ {2}\d\. |^ {4}feat\//.test(line)), [
    "    feat/again: its pull request #10 was closed",
    "    feat/closed: its pull request #6 was closed",
    "    feat/refreshed: its pull request #8 was merged, with no work since",
    "    feat/squashed: its pull request #7 was merged, its commits not in main",
    "  1. feat/cart → main: feat(cart): more",
  ]);
  assert.equal(calls(p.tools).length, 1, "one gh pr list for the whole mailbox");
  // A check that names the branch agrees; a send that names it goes on as before, and doesn't look for closed ones.
  assert.equal(readinessSaid(checking(p, ["feat/closed"]).said, "feat/closed"), "its pull request #6 was closed");
  const asBefore = calls(p.tools).length;
  assert.equal(runBatch(config, p.project, ["feat/closed"], { ...p.options, confirm: answering(true).confirm }).ok, true);
  assert.ok(calls(p.tools).slice(asBefore).every(({ args }) => !args.includes("all") && !args.includes("closed")));
  assert.equal(ref(p.origin, "refs/heads/feat/closed"), tipOf(p, "feat/closed"));
});

test("SND-R5: a check of one branch judges the base it doesn't name by its open pull request", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  recordOf(p, "feat/menu");
  const saidFor = (headRefOid) => {
    prsOnGitHub(p, [{ number: 5, state: "OPEN", headRefName: "feat/cart", baseRefName: "main", headRefOid }]);
    return readinessSaid(checking(p, ["feat/menu"]).said, "feat/menu");
  };
  assert.equal(saidFor(tipOf(p, "feat/cart")), "ready");
  assert.equal(saidFor("d".repeat(40)), "its base feat/cart isn't ready, and its pull request #5 isn't known to hold its tip");
});

test("SND-R5: what concerns the whole run stops --ready before the question: the sync first, the lock, the bundle, the layout", async () => {
  const { takeLock, releaseLock } = await import("./pool-lock.mjs");
  const p = fresh();
  recordOf(p, "feat/cart");
  const stops = (words, options) => {
    const { ok, error, asked } = readying(p, true, options);
    assert.equal(ok, false);
    assert.match(error, words);
    assert.equal(asked.length, 0);
    assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null);
  };
  const noBundle = () => assert.fail("no bundle is asked");
  stops(/^main has diverged \(nothing was pushed\)$/, { sync: () => ({ ok: false, error: "main has diverged" }), bundle: noBundle });
  stops(/can't run without its sync/, { sync: undefined, bundle: noBundle });
  assert.equal(takeLock(lockOf(p), "nbs: the timer's pass", new Date()).ok, true);
  stops(/nbs: the timer's pass, pid/, { bundle: noBundle });
  releaseLock(lockOf(p));
  stops(/^factory's bundle: no$/, { bundle: () => ({ ok: false, error: "no" }) });
  assert.match(runReady({ ...config, layout: undefined }, p.project, { ...p.options, confirm: () => true }).error, /needs the split layout/);
  rmSync(p.checkout, { recursive: true });
  stops(/no checkout at /, { bundle: noBundle });
});

test("SND-R12, ADR-0015: no git command of --ready names the mailbox", () => {
  const p = fresh();
  recordOf(p, "feat/cart");
  const commands = gitCommandsOf(p, () => assert.equal(readying(p).ok, true));
  assert.ok(commands.some((line) => / push /.test(line)), "the commands are recorded");
  assert.deepEqual(commands.filter((line) => line.includes(p.paths.mailbox)), []);
});

// SND-R9: the work a VM still has on a branch, read from the state copy.

/** The task file of `branch` in the state copy, its id the branch's slug. */
const taskOf = (p, branch, fields = {}) => {
  const id = branch.split("/")[1];
  mkdirSync(join(p.paths.state, "tasks"), { recursive: true });
  writeFileSync(join(p.paths.state, "tasks", `${id}.json`), JSON.stringify({ id, branch, state: "done", attempts: [], ...fields }));
};
/** A correction's file as the hourly copy brings it, in corrections/ or a folder of it. */
const correctionFor = (p, id, sub = ".", suffix = "") => {
  mkdirSync(join(p.paths.state, "corrections", sub), { recursive: true });
  writeFileSync(join(p.paths.state, "corrections", sub, `20261224T100203Z-${id}.md${suffix}`), "a remark");
};
const vmSaid = (p, names = []) => checking(p, names).said.filter((line) => line.startsWith("  vm: "));

test("SND-R9: a branch with a correction pending is said, left out of --ready, and still sent when named, after an approval that names it", () => {
  const p = fresh();
  addBranch(p, "fix/menu", "main", ["fix(menu): the typo"]);
  for (const name of ["feat/cart", "fix/menu"]) {
    recordOf(p, name);
    taskOf(p, name);
  }
  correctionFor(p, "cart");
  copiedAt(p, minutesAgo(5));
  const { said } = checking(p, []);
  assert.deepEqual(said.filter((line) => line.startsWith("  vm: ")), ["  vm: its tip will move: a correction is waiting"]);
  assert.equal(readinessSaid(said, "feat/cart"), "work waiting in its VM");
  assert.equal(readinessSaid(said, "fix/menu"), "ready");
  const ready = readying(p);
  assert.equal(ready.ok, true, ready.error);
  assert.ok(ready.asked[0].includes("    feat/cart: work waiting in its VM (vm: its tip will move: a correction is waiting)"), ready.asked[0].join("\n"));
  assert.deepEqual(creates(p).map((call) => arg(call, "--head")), ["fix/menu"]);
  const user = answering(true);
  const named = runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: user.confirm });
  assert.equal(named.ok, true, named.error);
  assert.deepEqual(user.asked[0].slice(-3, -1), ["  sent with this in its VM (the state copy is 5 min old):", "    feat/cart: its tip will move: a correction is waiting"]);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), tipOf(p, "feat/cart"));
});

test("SND-R9, SND-Q9: a branch that can't follow its base is still sent by --ready, whose approval says it", () => {
  const p = fresh();
  recordOf(p, "feat/cart");
  taskOf(p, "feat/cart", { notFollowing: { base: "main", reason: "conflicts in a.ts" } });
  const { ok, error, asked } = readying(p);
  assert.equal(ok, true, error);
  assert.equal(asked[0].at(-2), "    feat/cart: it can't follow main: conflicts in a.ts", asked[0].join("\n"));
  assert.deepEqual(creates(p).map((call) => arg(call, "--head")), ["feat/cart"]);
});

test("SND-R9, SND-Q9, PRM-R9: the dry run of --ready says what the approval would say of the VM, and asks nothing", () => {
  const p = fresh();
  recordOf(p, "feat/cart");
  taskOf(p, "feat/cart", { notFollowing: { base: "main", reason: "conflicts in a.ts" } });
  const { ok, error, said, asked } = readying(p, true, { dryRun: true });
  assert.equal(ok, true, error);
  assert.ok(said.includes("    feat/cart: it can't follow main: conflicts in a.ts"), said.join("\n"));
  assert.equal(asked.length, 0);
  assert.equal(creates(p).length, 0);
});

test("SND-R9, FLW-D19: a correction in done/ or refused/ gives no line, though corrections/ still holds its file", () => {
  for (const [sub, suffix] of [["done", ""], ["refused", ""], ["done", ".20261224T110000Z"]]) {
    const p = fresh();
    taskOf(p, "feat/cart");
    correctionFor(p, "cart");
    assert.equal(vmSaid(p).length, 1);
    correctionFor(p, "cart", sub, suffix);
    assert.deepEqual(vmSaid(p), [], `${sub}${suffix}`);
  }
});

test("SND-R9: a folder or a link with a correction's name is none, and a link to a folder of corrections isn't followed", () => {
  const p = fresh();
  taskOf(p, "feat/cart");
  const folder = join(p.paths.state, "corrections");
  mkdirSync(join(folder, "20261224T100203Z-cart.md"), { recursive: true });
  symlinkSync("../tasks/cart.json", join(folder, "20261224T100204Z-cart.md"));
  assert.deepEqual(vmSaid(p), []);
  rmSync(folder, { recursive: true });
  correctionFor(p, "cart", "../elsewhere");
  symlinkSync("elsewhere", folder);
  assert.deepEqual(vmSaid(p), []);
});

test("SND-R9: an attempt, an upkeep and an impact are read from the task file, for a branch named or not; a branch in main has no line", () => {
  const p = fresh();
  addBranch(p, "feat/empty", "main", []);
  taskOf(p, "feat/empty", { upkeep: { state: "due" } });
  taskOf(p, "feat/cart", { state: "running", attempts: [{}], upkeep: { state: "due" }, impact: { state: "running" } });
  const lines = ["  vm: its tip will move: an attempt is running", "  vm: its tip will move: an upkeep is due", "  vm: its tip will move: an impact is running"];
  assert.deepEqual(vmSaid(p), lines);
  assert.deepEqual(vmSaid(p, ["feat/cart", "feat/empty"]), lines);
});

test("SND-R9, FLW-D12: a task merged at an earlier tip gets no line: its correction runs on a new task", () => {
  const p = fresh();
  const workTip = tipOf(p, "feat/cart");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart:main");
  commitOn(p, "feat/cart", "feat(cart): a refresh");
  correctionFor(p, "cart");
  taskOf(p, "feat/cart", { tip: tipOf(p, "feat/cart") });
  assert.equal(vmSaid(p).length, 1, "not known merged");
  taskOf(p, "feat/cart", { tip: tipOf(p, "feat/cart"), workTip });
  assert.deepEqual(vmSaid(p), []);
  // As the loop counts them, only a done task is merged: one merged while its correction runs is still at work.
  taskOf(p, "feat/cart", { tip: tipOf(p, "feat/cart"), workTip, state: "running", attempts: [{ correction: "20261224T100203Z-cart.md" }] });
  assert.deepEqual(vmSaid(p), ["  vm: its tip will move: a correction is running"]);
});

test("SND-R9: without a state copy nothing is said; a task file that can't be read is said in one line; nothing fails", () => {
  const p = fresh();
  const saysNothing = () => {
    const { ok, error, said } = checking(p, ["feat/cart"]);
    assert.equal(ok, true, error);
    assert.deepEqual(said.filter((line) => /vm: |VM/.test(line)), []);
    const user = answering(false);
    runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: user.confirm });
    assert.equal(user.asked.length, 1);
    assert.doesNotMatch(user.asked[0].join("\n"), /VM/);
  };
  saysNothing();
  taskOf(p, "feat/cart");
  writeFileSync(join(p.paths.state, "corrections"), "not a folder");
  saysNothing();
  writeFileSync(join(p.paths.state, "tasks/cart.json"), "{");
  const unread = "  some task files of the state copy can't be read: work in the VM may be missing here (nbs review prepare says which)";
  const { ok, error, said } = checking(p, ["feat/cart"]);
  assert.equal(ok, true, error);
  assert.deepEqual(said.filter((line) => /vm: |VM/.test(line)), [unread]);
  const user = answering(false);
  runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: user.confirm });
  assert.deepEqual(user.asked[0].filter((line) => /VM/.test(line)), [unread]);
  rmSync(p.paths.state, { recursive: true });
  writeFileSync(p.paths.state, "not a folder");
  saysNothing();
});

// SND-R4: nbs pr --check --json.

/** checking(), with the documents printed; said: the notes. */
const checkingJson = (p, names, options = {}) => {
  const documents = [];
  return { ...checking(p, names, { sayDocument: (document) => documents.push(document), ...options }), documents };
};

test("SND-R4: the check gives one document with the facts of the text form, its notes apart, and ends the same way", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  addBranch(p, "fix/untitled", "main", ["not a title"]);
  recordOf(p, "feat/cart");
  copiedAt(p, minutesAgo(80));
  const head = ref(p.paths.mailbox, "refs/heads/feat/cart~1");
  prsOnGitHub(p, [{ number: 5, state: "OPEN", url: "https://example.invalid/pr/5", headRefName: "feat/cart", baseRefName: "main", headRefOid: head }]);
  const text = checking(p, []);
  const { ok, error, said, documents } = checkingJson(p, []);
  assert.deepEqual([ok, error], [text.ok, text.error]);
  assert.equal(ok, false);
  assert.deepEqual(said, []);
  assert.equal(documents.length, 1);
  const [{ version, project, at, copyAge, branches }] = documents;
  assert.deepEqual([version, project], [1, p.project]);
  assert.ok(Math.abs(Date.now() - Date.parse(at)) < 60_000 && at.endsWith("Z"), at);
  assert.ok(copyAge >= 4800 && copyAge < 4900, String(copyAge));
  assert.deepEqual(branches.map(({ branch, tip, base, title, ready }) => [branch, tip, base, title, ready]), [
    ["feat/cart", tipOf(p, "feat/cart"), "main", "feat(cart): add the cart", true],
    ["feat/menu", tipOf(p, "feat/menu"), "feat/cart", "feat(menu): the menu", false],
    ["fix/untitled", tipOf(p, "fix/untitled"), "main", null, false],
  ]);
  assert.deepEqual(branches[0].pullRequest, { number: 5, url: "https://example.invalid/pr/5", head });
  assert.equal(branches[0].checks.state, "full-pass");
  assert.match(branches[2].problems[0], /^fix\/untitled has no commit titled/);
  assert.equal(existsSync(lockOf(p)), false);
});

test("SND-R4: names the gate refuses are in the document too, with the state copy's age; what stops the whole run gives none", () => {
  const p = fresh();
  copiedAt(p, minutesAgo(5));
  const refused = checkingJson(p, ["feature/x"], { bundle: () => assert.fail("no bundle is needed") });
  assert.equal(refused.ok, false);
  const [{ copyAge, branches }] = refused.documents;
  assert.ok(copyAge >= 300 && copyAge < 400, String(copyAge));
  assert.deepEqual(branches.map(({ branch, tip, ready, notReady }) => [branch, tip, ready, notReady]), [["feature/x", null, false, ["1 problem"]]]);
  assert.match(branches[0].problems[1], /^not checked: /);
  const stopped = checkingJson(p, [], { bundle: () => ({ ok: false, error: "no bundle" }) });
  assert.equal(stopped.ok, false);
  assert.deepEqual(stopped.documents, []);
});

test("SND-R4: task files that can't be read are a note, not a field", () => {
  const p = fresh();
  mkdirSync(join(p.paths.state, "tasks"), { recursive: true });
  writeFileSync(join(p.paths.state, "tasks", "broken.json"), "{");
  const { ok, said, documents } = checkingJson(p, []);
  assert.equal(ok, true);
  assert.equal(documents.length, 1);
  assert.equal(said.length, 1);
  assert.match(said[0], /^some task files of the state copy can't be read/);
});

test("SND-R4: a mailbox all in main gives a document without a branch; GitHub's main being another is a note", () => {
  const p = fresh();
  const other = join(scratch, `other-${p.project}`);
  git(scratch, "clone", "-q", p.origin, other);
  git(other, "commit", "-q", "--allow-empty", "-m", "chore: on GitHub only");
  git(other, "push", "-q", "origin", "main");
  const ahead = checkingJson(p, []);
  assert.equal(ahead.said.length, 1);
  assert.match(ahead.said[0], /^GitHub's main is not the mailbox's/);
  assert.equal(ahead.documents.length, 1);
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart:main");
  git(p.seed, "push", "-q", "--force", p.origin, "feat/cart:main");
  const { ok, said, documents } = checkingJson(p, []);
  assert.equal(ok, true);
  assert.deepEqual(said, []);
  assert.deepEqual(documents.map(({ branches }) => branches), [[]]);
});

/** nbs.mjs itself, in a copy of the repo whose host file declares the project; sudo and gh stood in for, GitHub's address led to p.origin. */
const nbsOn = (p) => {
  const repo = fileURLToPath(new URL("../..", import.meta.url));
  const copy = join(p.tools, "repo");
  for (const part of ["ops", "config", "package.json"]) cpSync(join(repo, part), join(copy, part), { recursive: true });
  const { projects, ...host } = JSON.parse(readFileSync(join(copy, "config/hosts/nbs-nobody-and-sons.json"), "utf8"));
  writeFileSync(join(copy, "config/hosts/box.json"), JSON.stringify({ ...host, layout: "split", paths: { root: config.root }, projects: { [p.project]: { github: "me/shop" } } }));
  // The host file's repo; ls-remote, the fetch of main and the push reach p.origin instead.
  git(p.checkout, "config", "remote.origin.url", "https://github.com/me/shop.git");
  const bin = join(p.tools, "nbs-bin");
  mkdirSync(bin);
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  executable(join(bin, "git"), [`case " $* " in *" ls-remote "* | *" fetch --no-tags origin "* | *" push origin "*) exec '${realGit}' -c 'url.${p.origin}.insteadOf=https://github.com/me/shop.git' "$@" ;; esac`, `exec '${realGit}' "$@"`]);
  executable(join(bin, "gh"), [`exec '${p.options.gh}' "$@"`]);
  const wrapper = join(p.tools, "wrapper.mjs");
  writeFileSync(
    wrapper,
    `import { bundleBranches, takeMain } from ${JSON.stringify(new URL("./bundle-wrappers-io.mjs", import.meta.url).href)};
console.log("a line of the wrapper");
const work = process.argv.some((word) => word.endsWith("/nbs-take-main")) ? takeMain : bundleBranches;
process.exitCode = work(${JSON.stringify(config)}, ${JSON.stringify(p.project)}).ok ? 0 : 1;
`,
  );
  executable(join(bin, "sudo"), [`echo "$*" >> '${join(p.tools, "sudo-calls")}'`, `exec '${process.execPath}' '${wrapper}' "$@"`]);
  // The factory account and its group, which own the bundles: this user's.
  const accounts = join(p.tools, "accounts.mjs");
  writeFileSync(
    accounts,
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const read = fs.readFileSync;
const accounts = { "/etc/passwd": \`factory:x:\${process.getuid()}:\${process.getgid()}::/:/bin/sh\\n\`, "/etc/group": \`factory:x:\${process.getgid()}:\\n\` };
fs.readFileSync = (path, ...rest) => accounts[path] ?? read(path, ...rest);
syncBuiltinESMExports();
`,
  );
  return (...args) =>
    // A session of its own has no /dev/tty.
    spawnSync("setsid", ["--wait", process.execPath, "--import", accounts, join(copy, "ops/nbs.mjs"), ...args, "--host", "box"], { encoding: "utf8", input: "", timeout: 60_000, env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}` } });
};

test("SND-R4: nbs pr --check --json: standard output is one JSON document, all the rest goes to standard error", () => {
  const p = fresh();
  const nbs = nbsOn(p);
  const text = nbs("pr", p.project, "--check");
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^\+ sudo -n .*\na line of the wrapper\n/m);
  const clean = nbs("pr", p.project, "--check", "--json");
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(JSON.parse(clean.stdout).branches.map(({ branch }) => branch), ["feat/cart"]);
  assert.match(clean.stderr, new RegExp(`^nbs pr ${p.project} --check --json .*\\n\\+ sudo -n .*\\na line of the wrapper\\n$`));
  const broken = nbs("pr", p.project, "--check", "feat/cart", "feat/nothere", "--json");
  assert.equal(broken.status, 1);
  assert.deepEqual(JSON.parse(broken.stdout).branches.map(({ branch, problems }) => [branch, problems.length]), [["feat/cart", 0], ["feat/nothere", 2]]);
  assert.match(broken.stderr, /\nCannot continue: 1 problem in 1 branch: nothing was pushed\n$/);
});

// SND-R6: nbs pr --prepare writes the plan it would send, and sends nothing.

/** Where the plans of p's project go; the instance folder, which install-host makes, is made here. */
const plansOf = (p) => {
  mkdirSync(instanceFolder(config), { recursive: true });
  return join(userStatePaths(config, process.env, homedir()).sent, p.project, "plans");
};
const planFiles = (p) => (existsSync(plansOf(p)) ? readdirSync(plansOf(p)) : []);
/** A --prepare run of `names` (null: --ready): its result, what it said, and the plan written (undefined: none). */
const preparing = (p, names, options = {}) => {
  const folder = plansOf(p);
  const said = [];
  const { bundle, factoryUid, gh, sync } = p.options;
  const result = runPrepare(config, p.project, names, { dryRun: false, bundle, factoryUid, gh, sync, say: (line) => said.push(line), ...options });
  const digest = said.map((line) => /^digest: ([0-9a-f]{64})$/.exec(line)?.[1]).find(Boolean);
  const path = join(folder, `${digest}.json`);
  return { ...result, said, digest, path, plan: digest && JSON.parse(readFileSync(path, "utf8")) };
};
const modeOf = (path) => statSync(path).mode & 0o777;
const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000);

test("SND-R6: --prepare of a stack writes the plan, private, under its digest, and says it as the approval would, without the question", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  addBranch(p, "feat/empty", "main", []);
  recordOf(p, "feat/cart");
  copiedAt(p, minutesAgo(5));
  taskOf(p, "feat/cart");
  correctionFor(p, "cart");
  const pullRequest = { number: 5, url: "https://example.invalid/pr/5", head: ref(p.paths.mailbox, "refs/heads/feat/cart~1") };
  prsOnGitHub(p, [{ number: 5, state: "OPEN", url: pullRequest.url, headRefName: "feat/cart", baseRefName: "main", headRefOid: pullRequest.head }]);
  const names = ["feat/menu", "feat/cart", "feat/empty"];
  const refsBefore = refsOf(p);
  const { ok, error, said, digest, path, plan } = preparing(p, names);
  assert.equal(ok, true, error);
  assert.deepEqual(planFiles(p), [`${digest}.json`], "one file, no leftover");
  assert.equal(digest, planDigest(plan));
  assert.deepEqual([modeOf(path), modeOf(dirname(path)), modeOf(dirname(dirname(path)))], [0o600, 0o700, 0o700]);
  assert.deepEqual([plan.version, plan.kind, plan.project, plan.main], [1, "send", p.project, tipOf(p, "main")]);
  assert.ok(Math.abs(Date.now() - Date.parse(plan.at)) < 60_000 && plan.at.endsWith("Z"), plan.at);
  assert.deepEqual(plan.branches.map(({ branch, tip, base, title, description, checks }) => [branch, tip, base, title, description, checks.state]), [
    ["feat/cart", tipOf(p, "feat/cart"), "main", "feat(cart): add the cart", "- wip\n- feat(cart): add the cart\n", "full-pass"],
    ["feat/menu", tipOf(p, "feat/menu"), "feat/cart", "feat(menu): the menu", "- feat(menu): the menu\n", "none"],
  ]);
  assert.deepEqual(plan.branches.map((branch) => [branch.pullRequest, branch.basePullRequest, branch.vmWork]), [
    [pullRequest, null, ["its tip will move: a correction is waiting"]],
    [null, null, []],
  ]);
  // Nothing sent: the same refs everywhere, gh only read.
  assert.deepEqual(refsOf(p), refsBefore);
  assert.ok(calls(p.tools).every((call) => call.args[1] === "list"), "gh is only read");
  assert.equal(existsSync(lockOf(p)), false);
  const user = answering(false);
  runBatch(config, p.project, names, { ...p.options, confirm: user.confirm });
  const shown = user.asked[0].slice(0, -1);
  assert.deepEqual(said.slice(0, shown.length), shown);
  assert.equal(said.at(-1), `digest: ${digest}`);
  assert.ok(said.slice(shown.length).join("\n").includes(path), "the file's path is said");
  assert.ok(said.every((line) => !line.endsWith("?")), "no question");
});

test("SND-R6: what the plan holds is what a send of the same branch opens", () => {
  const p = fresh();
  const { plan } = preparing(p, ["feat/cart"]);
  assert.equal(runBatch(config, p.project, ["feat/cart"], { ...p.options, confirm: () => true }).ok, true);
  const [made] = creates(p);
  const [{ branch, tip, base, title, description }] = plan.branches;
  assert.deepEqual([arg(made, "--head"), arg(made, "--base"), arg(made, "--title"), made.stdin, ref(p.origin, "refs/heads/feat/cart")], [branch, base, title, description, tip]);
});

test("SND-R6: --ready --prepare writes a plan of the ready branches and says those left out", () => {
  const p = fresh();
  addBranch(p, "feat/menu", "feat/cart", ["feat(menu): the menu"]);
  addBranch(p, "fix/typo", "main", ["fix(menu): the typo"]);
  for (const name of ["feat/cart", "feat/menu"]) recordOf(p, name);
  copiedAt(p, minutesAgo(5));
  // feat/cart has all of its tip on GitHub: it is only feat/menu's base.
  const head = tipOf(p, "feat/cart");
  prsOnGitHub(p, [{ number: 5, state: "OPEN", url: "https://example.invalid/pr/5", headRefName: "feat/cart", baseRefName: "main", headRefOid: head }]);
  const { ok, error, said, plan } = preparing(p, null);
  assert.equal(ok, true, error);
  assert.deepEqual(plan.branches.map(({ branch, base, basePullRequest }) => [branch, base, basePullRequest]), [["feat/menu", "feat/cart", { number: 5, url: "https://example.invalid/pr/5", head }]]);
  assert.equal(maybeRef(p.origin, "refs/heads/feat/menu"), null);
  assert.equal(creates(p).length, 0);
  const shown = readying(p, false).asked[0].slice(0, -1);
  assert.deepEqual(said.slice(0, shown.length), shown);
  assert.match(shown.join("\n"), /left out, not ready:[\s\S]*fix\/typo/);
});

test("SND-R6: with a problem no plan is written, every problem is said and the run fails", () => {
  const p = fresh();
  addBranch(p, "fix/untitled", "main", ["not a title"]);
  for (const dryRun of [false, true]) {
    const { ok, error, said, digest } = preparing(p, ["feat/cart", "fix/untitled", "feat/nothere", "feature/x"], { dryRun });
    assert.equal(ok, false);
    assert.match(error, /^3 problems in 3 branches: nothing was pushed(\n|$)/);
    for (const words of [/fix\/untitled has no commit titled/, /the mailbox has no branch feat\/nothere/, /not a branch the gate accepts/]) assert.match([...said, error].join("\n"), words);
    assert.equal(digest, undefined);
  }
  assert.deepEqual(planFiles(p), []);
});

test("SND-R6: with nothing to send, named or ready, no plan is written and it is no failure", () => {
  const p = fresh();
  addBranch(p, "feat/empty", "main", []);
  for (const names of [["feat/empty"], null]) {
    const { ok, error, said } = preparing(p, names);
    assert.equal(ok, true, error);
    assert.equal(said.length, 1);
    assert.match(said[0], /nothing to send|nothing was pushed/);
  }
  assert.deepEqual(planFiles(p), []);
});

test("SND-R6: the next --prepare removes the plans older than a day and keeps the others", () => {
  const p = fresh();
  const first = preparing(p, ["feat/cart"]);
  const second = preparing(p, ["feat/cart"]);
  assert.notEqual(first.digest, second.digest, "another time, another plan");
  utimesSync(first.path, hoursAgo(25), hoursAgo(25));
  utimesSync(second.path, hoursAgo(23), hoursAgo(23));
  const third = preparing(p, ["feat/cart"]);
  assert.equal(third.ok, true, third.error);
  assert.deepEqual(planFiles(p).toSorted(), [`${second.digest}.json`, `${third.digest}.json`].toSorted());
  // SND-D17: a run that ends with a problem removes them too.
  utimesSync(second.path, hoursAgo(25), hoursAgo(25));
  assert.equal(preparing(p, ["feat/nothere"]).ok, false);
  assert.deepEqual(planFiles(p), [`${third.digest}.json`]);
});

test("SND-R6, PRM-R9: the dry run of --prepare shows the plan; it writes and removes nothing, and syncs nothing", () => {
  const p = fresh();
  const old = preparing(p, ["feat/cart"]);
  utimesSync(old.path, hoursAgo(48), hoursAgo(48));
  const synced = [];
  const { ok, error, said, digest } = preparing(p, ["feat/cart"], { dryRun: true, sync: (options) => (synced.push(options.dryRun), { ok: true }) });
  assert.equal(ok, true, error);
  assert.deepEqual(synced, [true]);
  assert.equal(digest, undefined);
  assert.match(said.join("\n"), /1\. feat\/cart → main: feat\(cart\): add the cart/);
  assert.ok(said.at(-1).includes(plansOf(p)), "where a run would write it");
  assert.doesNotMatch(said.join("\n"), /\?$|git push|approval asked/m);
  assert.deepEqual(planFiles(p), [`${old.digest}.json`]);
  const none = fresh();
  assert.equal(preparing(none, ["feat/cart"], { dryRun: true }).ok, true);
  assert.equal(existsSync(dirname(plansOf(none))), false, "no folder made");
});

test("SND-R6, PRM-D21: main is synced first; what stops the whole run stops --prepare, without a plan", async () => {
  const { takeLock, releaseLock } = await import("./pool-lock.mjs");
  const p = fresh();
  const noBundle = () => assert.fail("no bundle is asked");
  const stops = (words, options) => {
    const { ok, error } = preparing(p, ["feat/cart"], options);
    assert.equal(ok, false);
    assert.match(error, words);
    assert.deepEqual(planFiles(p), []);
  };
  stops(/^main has diverged \(nothing was pushed\)$/, { sync: () => ({ ok: false, error: "main has diverged" }), bundle: noBundle });
  stops(/^factory's bundle: no$/, { bundle: () => ({ ok: false, error: "no" }) });
  assert.equal(takeLock(lockOf(p), "nbs: the timer's pass", new Date()).ok, true);
  stops(/nbs: the timer's pass, pid/, { bundle: noBundle });
  releaseLock(lockOf(p));
  stops(/gh pr list failed: no answer in 1 s/, { gh: executable(join(p.tools, "gh-slow"), ["exec sleep 30"]), timeoutMs: 1000 });
  assert.equal(existsSync(lockOf(p)), false);
});

test("SND-R6, SND-Q11: a --prepare given no limit gives each network command 10 minutes and never lets git ask, in its dry run too; it reads under the lock", () => {
  const p = fresh();
  recordOf(p, "feat/cart");
  const timeouts = [];
  const mainReads = [];
  const locked = [];
  const real = childProcess.spawnSync;
  childProcess.spawnSync = (command, args, options) => {
    if (command === p.options.gh || args.includes("ls-remote")) timeouts.push(options.timeout);
    if (args.includes("ls-remote")) mainReads.push(["GIT_TERMINAL_PROMPT", "GIT_ASKPASS", "SSH_ASKPASS_REQUIRE"].map((name) => options.env[name]));
    return real(command, args, options);
  };
  syncBuiltinESMExports();
  try {
    const bundle = () => (locked.push(existsSync(lockOf(p))), p.options.bundle());
    for (const names of [["feat/cart"], null]) for (const dryRun of [false, true]) assert.equal(preparing(p, names, { bundle, dryRun }).ok, true);
  } finally {
    childProcess.spawnSync = real;
    syncBuiltinESMExports();
  }
  assert.ok(timeouts.length >= 6, "gh in each run, ls-remote in the dry runs");
  assert.deepEqual([...new Set(timeouts)], [600_000]);
  assert.deepEqual(mainReads, [["0", "", "never"], ["0", "", "never"]]);
  assert.deepEqual(locked, [true, true, true, true]);
});

test("SND-R6, LAY-R6: a state folder that can't be written is an error, never a digest", () => {
  const p = fresh();
  const elsewhere = { ...config, root: join(scratch, "bare-root") };
  const untouched = { sync: () => assert.fail("no sync"), bundle: () => assert.fail("no bundle is asked") };
  assert.match(runPrepare(elsewhere, p.project, ["feat/cart"], { ...p.options, ...untouched }).error, /nbs-instance is missing: run install-host first/);
  mkdirSync(dirname(plansOf(p)), { recursive: true });
  writeFileSync(plansOf(p), "not a folder");
  const { ok, error, digest } = preparing(p, ["feat/cart"]);
  assert.deepEqual([ok, digest], [false, undefined]);
  assert.match(error, /the plan can't be written: /);
});

test("SND-R12, ADR-0015: no git command of --prepare names the mailbox, and none pushes", () => {
  const p = fresh();
  recordOf(p, "feat/cart");
  const commands = gitCommandsOf(p, () => {
    for (const names of [["feat/cart"], null]) assert.equal(preparing(p, names).ok, true);
  });
  assert.ok(commands.some((line) => line.includes(`--git-dir=${p.paths.staging}`)), "the commands are recorded");
  assert.deepEqual(commands.filter((line) => line.includes(p.paths.mailbox) || / push /.test(line)), []);
});

test("SND-R6: nbs pr --prepare itself, without a terminal: main brought in, both wrappers asked without a password prompt, the digest last", () => {
  const p = fresh();
  const nbs = nbsOn(p);
  assert.deepEqual(planFiles(p), []);
  // GitHub's main one commit ahead of the mailbox's: the run brings it in first.
  git(p.seed, "checkout", "-q", "main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "chore: on GitHub only");
  git(p.seed, "push", "-q", p.origin, "main");
  const done = nbs("pr", p.project, "feat/cart", "--prepare");
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(readFileSync(join(p.tools, "sudo-calls"), "utf8").trim().split("\n"), ["nbs-take-main", "nbs-bundle-branches"].map((wrapper) => `-n -u factory /opt/nbs/bin/${wrapper} ${p.project}`));
  const [file] = planFiles(p);
  const main = ref(p.origin, "refs/heads/main");
  assert.deepEqual([tipOf(p, "main"), JSON.parse(readFileSync(join(plansOf(p), file), "utf8")).main], [main, main]);
  assert.ok(done.stdout.endsWith(`\ndigest: ${file?.replace(".json", "")}\n`), done.stdout);
  const broken = nbs("pr", p.project, "feat/nothere", "--prepare");
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /^Cannot continue: 1 problem in 1 branch: nothing was pushed\n/);
  assert.equal(planFiles(p).length, 1);
});

test("SND-R7: nbs pr --approve itself, without a terminal: no password prompt, the plan sent; a refusal exits 1, a wrong digest 2", () => {
  const p = fresh();
  const nbs = nbsOn(p);
  plansOf(p);
  // GitHub's main moved since the plan: the run brings it in, without a password prompt, then refuses.
  const stale = /\ndigest: ([0-9a-f]{64})\n$/.exec(nbs("pr", p.project, "feat/cart", "--prepare").stdout)[1];
  git(p.seed, "checkout", "-q", "main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "chore: on GitHub only");
  git(p.seed, "push", "-q", p.origin, "main");
  const moved = nbs("pr", p.project, "--approve", stale);
  assert.equal(moved.status, 1);
  assert.match(moved.stderr, /main moved since the plan/);
  assert.ok(readFileSync(join(p.tools, "sudo-calls"), "utf8").split("\n").includes(`-n -u factory /opt/nbs/bin/nbs-take-main ${p.project}`));
  assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null);
  const prepare = nbs("pr", p.project, "feat/cart", "--prepare");
  assert.equal(prepare.status, 0, prepare.stderr);
  const digest = /\ndigest: ([0-9a-f]{64})\n$/.exec(prepare.stdout)[1];
  const dry = nbs("pr", p.project, "--approve", digest, "--dry-run");
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null);
  const done = nbs("pr", p.project, "--approve", digest);
  assert.equal(done.status, 0, done.stderr);
  assert.ok(done.stdout.startsWith(`nbs pr ${p.project} --approve ${digest} (`), done.stdout);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), tipOf(p, "feat/cart"));
  assert.equal(creates(p).length, 1);
  assert.ok(readFileSync(join(p.tools, "sudo-calls"), "utf8").trim().split("\n").every((words) => words.startsWith("-n -u factory ")));
  const again = nbs("pr", p.project, "--approve", digest);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /^Cannot continue: this plan was used on /);
  assert.equal(nbs("pr", p.project, "--approve", "../x").status, 2);
});

test("SND-R10: nbs pr --retitle itself: without a terminal nothing is edited, but its plan can be prepared, then approved by its digest", () => {
  const p = fresh();
  const nbs = nbsOn(p);
  plansOf(p);
  prsOnGitHub(p, [{ number: 5, url: "https://example.invalid/pr/5", headRefName: "feat/cart", baseRefName: "main", headRefOid: tipOf(p, "feat/cart"), headRepositoryOwner: { login: "me" }, title: "feat(cart): old words", body: "Old." }]);
  const edits = () => calls(p.tools).filter(({ args }) => args[1] === "edit");
  const unasked = nbs("pr", p.project, "--retitle", "feat/cart");
  assert.equal(unasked.status, 1);
  assert.match(unasked.stderr, /not approved: nothing was edited/);
  rmSync(join(p.tools, "sudo-calls"));
  const prepare = nbs("pr", p.project, "--retitle", "feat/cart", "--prepare");
  assert.equal(prepare.status, 0, prepare.stderr);
  assert.ok(prepare.stdout.startsWith(`nbs pr ${p.project} --retitle feat/cart --prepare (`), prepare.stdout);
  assert.equal(edits().length, 0);
  const digest = /\ndigest: ([0-9a-f]{64})\n$/.exec(prepare.stdout)[1];
  const done = nbs("pr", p.project, "--approve", digest);
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(edits().map(({ args, repo }) => [...args.slice(0, 3), repo]), [["pr", "edit", "5", "me/shop"]]);
  assert.ok(readFileSync(join(p.tools, "sudo-calls"), "utf8").trim().split("\n").every((words) => words.startsWith("-n -u factory ")), "no password prompt");
  const missing = nbs("pr", p.project, "--retitle", "feat/nothere");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /^Cannot continue: the mailbox has no branch feat\/nothere/);
});

// SND-R3, SND-R5: the suite's records of the state copy, when the project's settings name a suite.

const SUITE_NAMED = JSON.stringify({ suiteCommand: "npm run e2e" });
/** The settings and the suite's records, as the hourly copy brings them: each branch passed at its tip, with its fields. */
const suitesOf = (p, records, settings = SUITE_NAMED) => {
  mkdirSync(join(p.paths.state, "suites"), { recursive: true });
  writeFileSync(join(p.paths.state, "settings.json"), settings);
  for (const [branch, fields] of Object.entries(records)) {
    const path = join(p.paths.state, "suites", `${branch}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ sha: fields.sha ?? tipOf(p, branch), state: "passed", at: minutesAgo(12).toISOString(), ...fields }));
  }
};
const suiteSaid = (said) => said.filter((line) => line.startsWith("  suite: "));

test("SND-R5: of two branches whose full check passed, --ready sends the one the suite passed, and says how to ask for it for the other", () => {
  const p = fresh();
  addBranch(p, "fix/menu", "main", ["fix(menu): the typo"]);
  for (const name of ["feat/cart", "fix/menu"]) recordOf(p, name);
  suitesOf(p, { "feat/cart": {}, "fix/menu": { state: "failed" } });
  assert.deepEqual(suiteSaid(checking(p, []).said), ["  suite: passed (12 min ago)", "  suite: failed (12 min ago)"]);
  const { ok, error, asked } = readying(p);
  assert.equal(ok, true, error);
  assert.deepEqual(asked[0].slice(0, 2), ["  left out, not ready:", `    fix/menu: no suite passed at its tip (suite: failed (12 min ago); to ask for it: nbs director suite ${p.project} fix/menu)`]);
  assert.deepEqual(creates(p).map((call) => arg(call, "--head")), ["feat/cart"]);
});

test("SND-R3, SND-D2: a named branch is sent whatever its suite says, after an approval that names it and no other", () => {
  const p = fresh();
  addBranch(p, "fix/menu", "main", ["fix(menu): the typo"]);
  for (const name of ["feat/cart", "fix/menu"]) recordOf(p, name);
  suitesOf(p, { "feat/cart": {}, "fix/menu": { state: "failed" } });
  copiedAt(p, minutesAgo(5));
  const user = answering(true);
  const result = runBatch(config, p.project, ["feat/cart", "fix/menu"], { ...p.options, confirm: user.confirm });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(user.asked[0].slice(-3, -1), ["  sent without the suite passed at its tip (the state copy is 5 min old):", "    fix/menu: failed (12 min ago)"]);
  assert.equal(creates(p).length, 2);
});

test("SND-R3: a suite's record that can't be read, or is a link, is a suite not run, and keeps its branch out of --ready", () => {
  const p = fresh();
  recordOf(p, "feat/cart");
  const notRun = (words) => {
    assert.match(suiteSaid(checking(p, []).said).join("\n"), words);
    assert.equal(readying(p).asked.length, 0);
  };
  suitesOf(p, { "feat/cart": { state: "maybe" } });
  notRun(/^ {2}suite: not run \(record unreadable: [^\n]+\)$/);
  const path = join(p.paths.state, "suites/feat/cart.json");
  suitesOf(p, { "feat/cart": {}, "feat/elsewhere": { sha: tipOf(p, "feat/cart") } });
  rmSync(path);
  symlinkSync("elsewhere.json", path);
  notRun(/^ {2}suite: not run$/);
  // Settings too big to be read, beside a suites folder: a suite may be named, so none passed.
  suitesOf(p, {}, `{"padding": "${"x".repeat(70_000)}"}`);
  notRun(/^ {2}suite: not run$/);
  // Nor when the copy lacks them: the loop made that folder after it had read them.
  rmSync(join(p.paths.state, "settings.json"));
  notRun(/^ {2}suite: not run$/);
});

test("SND-R5: a project that names no suite, or whose loop made no suites folder, is sent as before; a link there isn't followed", () => {
  const p = fresh();
  recordOf(p, "feat/cart");
  const nothingSaid = () => {
    assert.deepEqual(suiteSaid(checking(p, ["feat/cart"]).said), []);
    const { asked } = readying(p, false);
    assert.equal(asked.length, 1);
    assert.doesNotMatch(asked[0].join("\n"), /suite/);
  };
  mkdirSync(p.paths.state, { recursive: true });
  writeFileSync(join(p.paths.state, "settings.json"), SUITE_NAMED);
  nothingSaid();
  const aside = join(p.tools, "suites");
  mkdirSync(aside);
  symlinkSync(aside, join(p.paths.state, "suites"));
  nothingSaid();
  rmSync(join(p.paths.state, "suites"));
  suitesOf(p, { "feat/cart": { state: "failed" } }, "{}");
  nothingSaid();
});

test("SND-R7: --approve says the suite the plan said, and refuses the plan when it failed since", () => {
  const p = fresh();
  recordOf(p, "feat/cart");
  suitesOf(p, {});
  const { ok, error, said, digest, plan } = preparing(p, ["feat/cart"]);
  assert.equal(ok, true, error);
  assert.deepEqual(plan.branches[0].suite, { state: "none", at: null, corrections: null });
  assert.ok(said.includes("    feat/cart: not run"), said.join("\n"));
  suitesOf(p, { "feat/cart": { state: "failed" } });
  const approving = () => {
    const lines = [];
    return { ...runApprove(config, p.project, digest, { ...p.options, say: (line) => lines.push(line) }), lines };
  };
  assert.match(approving().error, /feat\/cart's suite changed since the plan: not run then, failed now/);
  assert.equal(creates(p).length, 0);
  rmSync(join(p.paths.state, "suites/feat/cart.json"));
  const sent = approving();
  assert.equal(sent.ok, true, sent.error);
  assert.ok(sent.lines.includes("    feat/cart: not run"), sent.lines.join("\n"));
  assert.equal(creates(p).length, 1);
});
