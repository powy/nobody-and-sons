// Integration test of the meeting (PRM-S4: PRM-R5, R6, R7, PRM-D17), on scratch repos: GitHub stood in for by a local bare
// `origin`, gh by a stub that records its calls, ADR-0015's wrapper by a call to bundleBranches as the current user
// (tests can't use sudo), factory's uid by the current user's.
// Prerequisites: git on the PATH. Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkoutPath, workspacePaths } from "./layout.mjs";
import { bundleBranches } from "./bundle-wrappers-io.mjs";
import { prepareReview, pushReview } from "./review-io.mjs";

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
  scratch = mkdtempSync(join(tmpdir(), "nbs-meeting-"));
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

/** The review's world: the project declared with its owner and a scratch backup repo; the director's state as the hourly copy leaves it. */
const reviewProject = (p) => {
  const backup = join(scratch, `backup-${p.project}`, `${p.project}-nbs-backup.git`);
  git(scratch, "init", "-q", "--bare", backup);
  const withReview = { ...config, projects: config.projects.map((project) => (project.name === p.project ? { ...project, owner: "me", repo: "shop", backupUrl: backup } : project)) };
  const reportsDir = join(scratch, `reports-${p.project}`);
  // The branches as the agent left them: feat/cart (from fresh), fix/menu, feat/wip.
  for (const [name, subject] of [["fix/menu", "fix(menu): the typo"], ["feat/wip", "feat(wip): half"]]) {
    git(p.seed, "checkout", "-q", "-B", name, "main");
    git(p.seed, "commit", "-q", "--allow-empty", "-m", subject);
    git(p.seed, "push", "-q", p.paths.mailbox, name);
  }
  // gh api repos/<o>/<r>/git/ref/heads/<b> answered from the scratch backup repo, as GitHub would (review: the draft PR
  // is opened only on the verified commit).
  writeFileSync(join(p.tools, "backup-dir"), backup);
  writeFileSync(
    p.options.gh,
    readFileSync(p.options.gh, "utf8").replace(
      "const args = process.argv.slice(2);",
      `const args = process.argv.slice(2);
if (args[0] === "api") {
  fs.appendFileSync(${JSON.stringify(join(p.tools, "calls.jsonl"))}, JSON.stringify({ args, stdin: "", cwd: process.cwd() }) + "\\n");
  const branch = args[1].split("/git/ref/heads/")[1];
  const dir = fs.readFileSync(${JSON.stringify(join(p.tools, "backup-dir"))}, "utf8");
  try {
    const sha = require("child_process").execFileSync("git", ["--git-dir=" + dir, "rev-parse", "--verify", "--quiet", "refs/heads/" + branch], { encoding: "utf8" }).trim();
    process.stdout.write(JSON.stringify({ object: { sha } }));
  } catch { process.exit(1); }
  process.exit(0);
}`,
    ),
  );
  return { backup, config: withReview, reportsDir };
};
const writeRecord = (p, branch, fields) => {
  const path = join(p.paths.state, "checks", `${branch}.json`);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify({ sha: ref(p.paths.mailbox, `refs/heads/${branch}`), result: "pass", kind: "test-host", level: "full", at: "2026-12-08T10:00:00Z", log: "/home/agent/t.log", ...fields }));
};
const writeProgress = (p) => {
  mkdirSync(p.paths.state, { recursive: true });
  writeFileSync(join(p.paths.state, "progress.md"), "# Progress\n## To confirm\n- PRM-D99: a choice\n## Blocked\n- WS-S5c: a question\n");
};
const reports = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).filter((name) => String(name).endsWith(".md")).sort() : []);
const lastReport = (dir) => readFileSync(join(dir, reports(dir).at(-1)), "utf8");
const NOW = "2026-12-08T11:00:00Z";
const arg = (call, flag) => call.args[call.args.indexOf(flag) + 1];

test("PRM-R6, R7: prepare writes the report from the hourly copy and the staging repo; it pushes nothing and asks nothing", () => {
  const p = fresh();
  const m = reviewProject(p);
  // The user's staging repo, as the last nbs pr left it.
  p.options.bundle();
  execFileSync("git", ["init", "-q", "--bare", p.paths.staging]);
  git(scratch, `--git-dir=${p.paths.staging}`, "fetch", "-q", p.paths.mailbox, "+refs/heads/*:refs/heads/*");
  writeRecord(p, "feat/cart", {});
  writeRecord(p, "fix/menu", { result: "fail" });
  writeProgress(p);
  let bundled = 0;
  const result = prepareReview(m.config, p.project, { dryRun: false, now: NOW, reportsDir: m.reportsDir, bundle: () => ((bundled += 1), { ok: true }), say: () => {} });
  assert.equal(result.ok, true, result.error);
  assert.equal(bundled, 0, "never the wrapper (PRM-D8)");
  assert.equal(calls(p.tools).length, 0, "never gh");
  assert.equal(git(scratch, `--git-dir=${m.backup}`, "for-each-ref").length, 0, "nothing pushed");
  assert.deepEqual(reports(m.reportsDir), [join(p.project, "2026-12-08T110000Z.md")]);
  const text = lastReport(m.reportsDir);
  assert.match(text, /feat\/cart.*claimed ready, unverified/);
  assert.match(text, /fix\/menu.*failed/);
  assert.match(text, /feat\/wip.*no checks record/);
  assert.match(text, new RegExp(`nbs review push ${p.project}`));
  assert.match(text, /PRM-D99: a choice/);
  assert.match(text, /WS-S5c: a question/);
});

test("REV-R4, R7: a loop task whose tip the staging repo shows merged is not waiting for review, and its decisions are not asked; one pushed after the last bundle still waits", () => {
  const p = fresh();
  const m = reviewProject(p);
  // feat/old: merged (it is main's commit); feat/cart: not.
  git(scratch, `--git-dir=${p.paths.mailbox}`, "branch", "feat/old", "main");
  p.options.bundle();
  execFileSync("git", ["init", "-q", "--bare", p.paths.staging]);
  git(scratch, `--git-dir=${p.paths.staging}`, "fetch", "-q", p.paths.mailbox, "+refs/heads/*:refs/heads/*");
  // feat/late: pushed by the loop after the last bundle: the staging repo has never seen it.
  git(p.seed, "checkout", "-q", "-B", "feat/late", "main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "feat(late): after the bundle");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/late");
  for (const dir of ["tasks", "reviews"]) mkdirSync(join(p.paths.state, dir), { recursive: true });
  for (const [id, branch, decision] of [["old", "feat/old", "OLD decision"], ["cart", "feat/cart", "CART decision"], ["late", "feat/late", "LATE decision"]]) {
    const tip = ref(p.paths.mailbox, `refs/heads/${branch}`);
    writeFileSync(join(p.paths.state, "tasks", `${id}.json`), JSON.stringify({ id, branch, state: "done", tip, base: "main", attempts: [{ startedAt: "2026-12-08T08:00:00Z", endedAt: "2026-12-08T09:00:00Z", result: "done" }] }));
    writeFileSync(join(p.paths.state, "reviews", `${id}.md`), `# ${id}\n## Decisions to confirm\n- ${decision}\n## Review time\nabout 10 minutes\n`);
  }
  const result = prepareReview(m.config, p.project, { dryRun: false, now: NOW, reportsDir: m.reportsDir, say: () => {} });
  assert.equal(result.ok, true, result.error);
  const text = lastReport(m.reportsDir);
  const waiting = text.slice(text.indexOf("## Waiting for review"), text.indexOf("## To settle"));
  assert.match(waiting, /## Waiting for review \(2\)/);
  assert.match(waiting, /feat\/cart/);
  assert.match(waiting, /feat\/late/);
  assert.doesNotMatch(waiting, /feat\/old/);
  assert.match(text, /CART decision/);
  assert.match(text, /LATE decision/);
  assert.doesNotMatch(text, /OLD decision/);
});

test("FLW-S2: a loop task refreshed after it was sent, merged at the tip of its work, is not waiting for review", () => {
  const p = fresh();
  const m = reviewProject(p);
  p.options.bundle();
  execFileSync("git", ["init", "-q", "--bare", p.paths.staging]);
  git(scratch, `--git-dir=${p.paths.staging}`, "fetch", "-q", p.paths.mailbox, "+refs/heads/*:refs/heads/*");
  for (const dir of ["tasks", "reviews"]) mkdirSync(join(p.paths.state, dir), { recursive: true });
  // Its tip (the refresh) isn't in main; its work tip is (main's commit stands for the merged work).
  const tip = ref(p.paths.mailbox, "refs/heads/feat/cart");
  const workTip = ref(p.paths.mailbox, "refs/heads/main");
  writeFileSync(join(p.paths.state, "tasks", "cart.json"), JSON.stringify({ id: "cart", branch: "feat/cart", state: "done", tip, workTip, base: "main", attempts: [{ startedAt: "2026-12-08T08:00:00Z", endedAt: "2026-12-08T09:00:00Z", result: "done" }] }));
  writeFileSync(join(p.paths.state, "reviews", "cart.md"), "# cart\n## Decisions to confirm\n- CART decision\n");
  const result = prepareReview(m.config, p.project, { dryRun: false, now: NOW, reportsDir: m.reportsDir, say: () => {} });
  assert.equal(result.ok, true, result.error);
  const text = lastReport(m.reportsDir);
  assert.doesNotMatch(text.slice(text.indexOf("## Waiting for review"), text.indexOf("## To settle")), /feat\/cart/);
  assert.doesNotMatch(text, /CART decision/);
});

test("REV-R4, REV-R7, DIR-D23: a kit report's To confirm items and the review time of the task's state reach the report", () => {
  const p = fresh();
  const m = reviewProject(p);
  p.options.bundle();
  execFileSync("git", ["init", "-q", "--bare", p.paths.staging]);
  git(scratch, `--git-dir=${p.paths.staging}`, "fetch", "-q", p.paths.mailbox, "+refs/heads/*:refs/heads/*");
  for (const dir of ["tasks", "reviews"]) mkdirSync(join(p.paths.state, dir), { recursive: true });
  const tip = ref(p.paths.mailbox, "refs/heads/feat/cart");
  writeFileSync(
    join(p.paths.state, "tasks", "cart.json"),
    JSON.stringify({ id: "cart", branch: "feat/cart", state: "done", tip, base: "main", reviewTime: "about 25 minutes; the totals most", attempts: [{ startedAt: "2026-12-08T08:00:00Z", endedAt: "2026-12-08T09:00:00Z", result: "done" }] }),
  );
  writeFileSync(
    join(p.paths.state, "reviews", "cart.md"),
    "# feat(cart): add the cart\n\n- **Task ID:** 2026-12-08-0800Z_none_cart\n\n## Decisions made during the work\n- To confirm: KIT decision\n- Not to confirm: the spec's names.\n",
  );
  const result = prepareReview(m.config, p.project, { dryRun: false, now: NOW, reportsDir: m.reportsDir, say: () => {} });
  assert.equal(result.ok, true, result.error);
  const text = lastReport(m.reportsDir);
  assert.match(text, /about 25 minutes; the totals most/);
  assert.match(text, /KIT decision/);
  assert.doesNotMatch(text, /the spec's names/);
});

test("PRM-R9: prepare's dry run writes no report", () => {
  const p = fresh();
  const m = reviewProject(p);
  writeRecord(p, "feat/cart", {});
  const said = [];
  assert.equal(prepareReview(m.config, p.project, { dryRun: true, now: NOW, reportsDir: m.reportsDir, say: (line) => said.push(line) }).ok, true);
  assert.deepEqual(reports(m.reportsDir), []);
  assert.match(said.join("\n"), /report/);
});

test("PRM-R5: a record that is a link, malformed, or for a refused branch name is not read; the report says so", () => {
  const p = fresh();
  const m = reviewProject(p);
  writeRecord(p, "feat/cart", {});
  mkdirSync(join(p.paths.state, "checks", "fix"), { recursive: true });
  writeFileSync(join(p.paths.state, "checks", "fix", "menu.json"), "{not json");
  const outside = join(scratch, `outside-${p.project}.json`);
  writeFileSync(outside, JSON.stringify({ sha: "a".repeat(40), result: "pass", kind: "x", at: NOW, log: "x" }));
  mkdirSync(join(p.paths.state, "checks", "feat"), { recursive: true });
  symlinkSync(outside, join(p.paths.state, "checks", "feat", "wip.json"));
  writeFileSync(join(p.paths.state, "checks", "BAD..json"), JSON.stringify({ sha: "a".repeat(40), result: "pass", kind: "x", at: NOW, log: "x" }));
  assert.equal(prepareReview(m.config, p.project, { dryRun: false, now: NOW, reportsDir: m.reportsDir, say: () => {} }).ok, true);
  const text = lastReport(m.reportsDir);
  assert.match(text, /feat\/cart.*claimed ready/);
  assert.doesNotMatch(text, /feat\/wip.*claimed ready/);
  assert.match(text, /fix\/menu.*record unreadable/);
});

test("PRM-R6: push: one fresh bundle; the backup gets every branch; a draft PR on the backup repo for each branch whose tip matches its passing record", () => {
  const p = fresh();
  const m = reviewProject(p);
  writeRecord(p, "feat/cart", {});
  writeRecord(p, "fix/menu", { result: "fail" });
  writeFileSync(join(p.tools, "gh-env"), "");
  writeFileSync(p.options.gh, readFileSync(p.options.gh, "utf8").replace("const args = process.argv.slice(2);", `const args = process.argv.slice(2);\nfs.appendFileSync(${JSON.stringify(join(p.tools, "gh-env"))}, (process.env.GH_REPO ?? "") + "\\n");`));
  let bundled = 0;
  const result = pushReview(m.config, p.project, { ...p.options, bundle: () => ((bundled += 1), p.options.bundle()), now: NOW, reportsDir: m.reportsDir });
  assert.equal(result.ok, true, result.error);
  assert.equal(bundled, 1);
  for (const name of ["main", "feat/cart", "fix/menu", "feat/wip"]) assert.equal(ref(m.backup, `refs/heads/${name}`), ref(p.paths.mailbox, `refs/heads/${name}`), name);
  const made = creates(p);
  assert.equal(made.length, 1);
  assert.equal(arg(made[0], "--head"), "feat/cart");
  assert.equal(arg(made[0], "--base"), "main");
  assert.ok(made[0].args.includes("--draft"));
  assert.match(made[0].stdin, /test-host/);
  assert.ok(readFileSync(join(p.tools, "gh-env"), "utf8").trim().split("\n").every((line) => line === `me/${p.project}-nbs-backup`));
  assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null, "never the project repo");
  const api = calls(p.tools).filter((call) => call.args[0] === "api");
  assert.deepEqual(api.map((call) => call.args[1]), [`repos/me/${p.project}-nbs-backup/git/ref/heads/feat/cart`]);
  assert.match(lastReport(m.reportsDir), /feat\/cart.*draft PR.*https:\/\/example\.invalid\/pr\/1/);
  assert.ok(reports(m.reportsDir).at(-1).endsWith("2026-12-08T110000Z-push.md"));
  // HRLY-D12: a push adds no disk warning of its own (this host has no disks record, which would be one).
  assert.doesNotMatch(lastReport(m.reportsDir), /^Warning: /m);
});

test("PRM-R6: a passing record for an older tip gets no draft PR; the report says the tip doesn't match", () => {
  const p = fresh();
  const m = reviewProject(p);
  writeRecord(p, "feat/cart", {});
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "feat(cart): after the checks");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const result = pushReview(m.config, p.project, { ...p.options, now: NOW, reportsDir: m.reportsDir });
  assert.equal(result.ok, true, result.error);
  assert.equal(creates(p).length, 0);
  assert.match(lastReport(m.reportsDir), /feat\/cart.*tip doesn't match/);
  assert.equal(ref(m.backup, "refs/heads/feat/cart"), ref(p.paths.mailbox, "refs/heads/feat/cart"), "the backup has it all the same");
});

test("PRM-R6: run again: an open draft PR is not opened twice; nothing changed is nothing pushed", () => {
  const p = fresh();
  const m = reviewProject(p);
  writeRecord(p, "feat/cart", {});
  assert.equal(pushReview(m.config, p.project, { ...p.options, now: NOW, reportsDir: m.reportsDir }).ok, true);
  writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ number: 3, state: "OPEN", headRefName: "feat/cart", url: "https://example.invalid/b/3", headRepositoryOwner: { login: "me" } }]));
  const backupRefs = git(scratch, `--git-dir=${m.backup}`, "for-each-ref");
  assert.equal(pushReview(m.config, p.project, { ...p.options, now: "2026-12-08T12:00:00Z", reportsDir: m.reportsDir }).ok, true);
  assert.equal(creates(p).length, 1);
  assert.equal(git(scratch, `--git-dir=${m.backup}`, "for-each-ref"), backupRefs);
  assert.match(lastReport(m.reportsDir), /https:\/\/example\.invalid\/b\/3/);
});

test("PRM-R6: a backup push refused (the backup diverged): never forced; the run fails and the report says so", () => {
  const p = fresh();
  const m = reviewProject(p);
  const other = join(scratch, `diverge-${p.project}`);
  git(scratch, "clone", "-q", m.backup, other);
  git(other, "checkout", "-q", "-b", "feat/cart");
  git(other, "commit", "-q", "--allow-empty", "-m", "elsewhere");
  git(other, "push", "-q", "origin", "feat/cart");
  const before = ref(m.backup, "refs/heads/feat/cart");
  const result = pushReview(m.config, p.project, { ...p.options, now: NOW, reportsDir: m.reportsDir });
  assert.equal(result.ok, false);
  assert.match(result.error, /backup/);
  assert.equal(ref(m.backup, "refs/heads/feat/cart"), before, "not forced");
  assert.match(lastReport(m.reportsDir), /push failed/);
});

test("PRM-R9: push's dry run asks neither factory nor gh and pushes nothing", () => {
  const p = fresh();
  const m = reviewProject(p);
  writeRecord(p, "feat/cart", {});
  let bundled = 0;
  const said = [];
  const result = pushReview(m.config, p.project, { ...p.options, dryRun: true, bundle: () => ((bundled += 1), { ok: true }), now: NOW, reportsDir: m.reportsDir, say: (line) => said.push(line) });
  assert.equal(result.ok, true);
  assert.equal(bundled, 0);
  assert.equal(calls(p.tools).length, 0);
  assert.equal(git(scratch, `--git-dir=${m.backup}`, "for-each-ref").length, 0);
  assert.deepEqual(reports(m.reportsDir), []);
  assert.match(said.join("\n"), /git push/);
  assert.match(said.join("\n"), /--draft/);
});

test("PRM-R7, PRM-D17: the copy's time and the quota come from usage.json, which each hourly pass writes whole", () => {
  const p = fresh();
  const m = reviewProject(p);
  mkdirSync(p.paths.logs, { recursive: true });
  writeFileSync(join(p.paths.logs, "usage.json"), JSON.stringify({ daily: [{ date: "2026-12-08", totalTokens: 4321 }] }));
  assert.equal(prepareReview(m.config, p.project, { dryRun: false, now: NOW, reportsDir: m.reportsDir, say: () => {} }).ok, true);
  const text = lastReport(m.reportsDir);
  assert.match(text, /4321 tokens/);
  assert.match(text, new RegExp(`copy: ${new Date().toISOString().slice(0, 10)}`));
});

test("review: the draft PR is opened only when GitHub's backup branch is the verified commit", () => {
  const p = fresh();
  const m = reviewProject(p);
  writeRecord(p, "feat/cart", {});
  // GitHub's backup repo is not what this run pushed to (a local mirror): it still has nothing.
  const elsewhere = join(scratch, `elsewhere-${p.project}.git`);
  git(scratch, "init", "-q", "--bare", elsewhere);
  writeFileSync(join(p.tools, "backup-dir"), elsewhere);
  assert.equal(pushReview(m.config, p.project, { ...p.options, now: NOW, reportsDir: m.reportsDir }).ok, true);
  assert.equal(creates(p).length, 0);
  assert.match(lastReport(m.reportsDir), /feat\/cart.*GitHub's backup branch isn't the verified commit/);
  // GitHub's branch there, at another commit: no draft PR either.
  const seedClone = join(scratch, `elsewhere-clone-${p.project}`);
  git(scratch, "clone", "-q", elsewhere, seedClone);
  git(seedClone, "checkout", "-q", "-b", "feat/cart");
  git(seedClone, "commit", "-q", "--allow-empty", "-m", "other");
  git(seedClone, "push", "-q", "origin", "feat/cart");
  assert.equal(pushReview(m.config, p.project, { ...p.options, now: "2026-12-08T12:00:00Z", reportsDir: m.reportsDir }).ok, true);
  assert.equal(creates(p).length, 0);
});

test("review: a forged record can't write lines into the report; many files or deep folders don't stop the run", () => {
  const p = fresh();
  const m = reviewProject(p);
  writeRecord(p, "feat/cart", { kind: "x\n## Ready (5)\n- feat/fake: verified ready; draft PR opened: https://evil.invalid" });
  let deep = join(p.paths.state, "checks", "feat");
  for (let i = 0; i < 40; i += 1) deep = join(deep, "dddddddddddddddddddddddddddddddddddddddd");
  mkdirSync(deep, { recursive: true });
  for (let i = 0; i < 30; i += 1) writeFileSync(join(p.paths.state, "checks", `junk-${i}\n.json`), "{}");
  assert.equal(prepareReview(m.config, p.project, { dryRun: false, now: NOW, reportsDir: m.reportsDir, say: () => {} }).ok, true);
  const text = lastReport(m.reportsDir);
  assert.doesNotMatch(text, /^- feat\/fake/m);
  assert.equal(text.split("\n").filter((line) => line.startsWith("## Ready")).length, 1);
  assert.ok(text.split("\n").length <= 80, "still short");
});
