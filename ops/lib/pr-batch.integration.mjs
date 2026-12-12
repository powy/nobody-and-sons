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
import { bundleBranches } from "./bundle-wrappers-io.mjs";
import { runBatch } from "./pr-batch-io.mjs";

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
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 32 }, (_, i) => ({ name: `p${i}` })) };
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
  const options = { dryRun: false, bundle: () => bundleBranches(config, project), factoryUid: process.getuid(), gh: ghStub(tools), say: () => {} };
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
