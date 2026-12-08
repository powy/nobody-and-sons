// Integration test of branches merged on GitHub (PRM-S3, PRM-R3's listing, R4, R10), after nbs pr (PRM-S1) and nbs pr --sync (PRM-S2) on scratch repos: GitHub stood in for by a local bare
// `origin`, gh by a stub that records its calls, ADR-0015's wrapper by a call to bundleBranches as the current user
// (tests can't use sudo), factory's uid by the current user's.
// Prerequisites: git on the PATH. Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkoutPath, workspacePaths } from "./layout.mjs";
import { bundleBranches } from "./bundle-wrappers-io.mjs";
import { runPr } from "./pr-io.mjs";
import { runSync } from "./pr-sync-io.mjs";
import { takeMain } from "./bundle-wrappers-io.mjs";
import { listBranches } from "./pr-merged-io.mjs";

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
  scratch = mkdtempSync(join(tmpdir(), "nbs-merged-"));
  config = { hostName: "box", root: join(scratch, "old"), workspacesRoot: join(scratch, "work"), libvirtPool: "scald", projects: Array.from({ length: 32 }, (_, i) => ({ name: `p${i}` })) };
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
const setPrs = (p, prs) => writeFileSync(join(p.tools, "prs.json"), JSON.stringify(prs));
const syncOptions = (p) => ({ dryRun: false, take: () => takeMain(config, p.project), say: () => {} });

/** The PR merged on GitHub with a merge commit (ADR-0017); its branch deleted there when asked. */
const mergeOnGitHub = (p, branch, { deleteBranch = true } = {}) => {
  const clone = join(scratch, `merger-${p.project}-${branch.replace("/", "-")}`);
  git(scratch, "clone", "-q", p.origin, clone);
  git(clone, "merge", "-q", "--no-ff", "-m", `Merge pull request #1 from me/${branch}`, `origin/${branch}`);
  git(clone, "push", "-q", "origin", "main");
  const head = ref(p.origin, `refs/heads/${branch}`);
  if (deleteBranch) git(scratch, `--git-dir=${p.origin}`, "update-ref", "-d", `refs/heads/${branch}`);
  return head;
};
const mergedPr = (branch, head, fields = {}) => ({ number: 1, title: "feat(cart): add the cart", url: "https://example.invalid/pr/1", state: "MERGED", headRefName: branch, headRefOid: head, headRepositoryOwner: { login: "me" }, ...fields });

test("PRM-R4, R3: a branch merged on GitHub is listed as merged after nbs pr --sync; nbs pr then has nothing to send", () => {
  const p = fresh();
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  const head = mergeOnGitHub(p, "feat/cart");
  setPrs(p, [mergedPr("feat/cart", head)]);
  assert.equal(runSync(config, p.project, syncOptions(p)).ok, true);
  const listed = listBranches(config, p.project, p.options);
  assert.equal(listed.ok, true, listed.error);
  assert.deepEqual(listed.entries, [{ kind: "merged", name: "feat/cart", pr: 1 }]);
  const said = [];
  const again = runPr(config, p.project, "feat/cart", { ...p.options, say: (line) => said.push(line) });
  assert.equal(again.ok, true, again.error);
  assert.match(said.join("\n"), /in main.*nothing (new )?to send/);
  assert.equal(creates(p).length, 1);
  assert.equal(ref(p.origin, "refs/heads/main"), ref(p.paths.mailbox, "refs/heads/main"));
  assert.equal(maybeRef(p.origin, "refs/heads/feat/cart"), null, "not pushed again");
});

test("PRM-R4: work added after the merge: listed with its commits; nbs pr pushes the same branch again and opens a new PR of only those commits", () => {
  const p = fresh();
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  const head = mergeOnGitHub(p, "feat/cart");
  setPrs(p, [mergedPr("feat/cart", head)]);
  assert.equal(runSync(config, p.project, syncOptions(p)).ok, true);
  // The director merges the new main into the same branch and goes on (DIR-R10), through the gate.
  git(p.seed, "fetch", "-q", p.paths.mailbox, "main:refs/remotes/mailbox/main");
  git(p.seed, "merge", "-q", "--no-ff", "-m", "Merge branch 'main' into feat/cart", "refs/remotes/mailbox/main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "test(cart): more");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const listed = listBranches(config, p.project, p.options);
  assert.deepEqual(listed.entries, [{ kind: "mergedWithWork", name: "feat/cart", pr: 1, commits: ["test(cart): more"] }]);
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), ref(p.paths.mailbox, "refs/heads/feat/cart"), "the GitHub branch made again");
  const second = creates(p)[1];
  assert.equal(second.args[second.args.indexOf("--title") + 1], "feat(cart): add the cart (continued)");
  assert.equal(second.stdin, "- test(cart): more\n");
});

test("PRM-R4: closed without merge and deleted on GitHub: listed so; a branch with no commit of its own is not called merged", () => {
  const p = fresh();
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  git(scratch, `--git-dir=${p.origin}`, "update-ref", "-d", "refs/heads/feat/cart");
  git(p.seed, "checkout", "-q", "-b", "feat/empty", "main");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/empty");
  setPrs(p, [mergedPr("feat/cart", ref(p.paths.mailbox, "refs/heads/feat/cart"), { state: "CLOSED" })]);
  assert.equal(runSync(config, p.project, syncOptions(p)).ok, true);
  assert.deepEqual(listBranches(config, p.project, p.options).entries, [{ kind: "deletedUnmerged", name: "feat/cart", pr: 1 }]);
  const said = [];
  const empty = runPr(config, p.project, "feat/empty", { ...p.options, say: (line) => said.push(line) });
  assert.equal(empty.ok, true, empty.error);
  assert.match(said.join("\n"), /in main.*nothing (new )?to send/);
  assert.doesNotMatch(said.join("\n"), /merged/);
  assert.equal(creates(p).length, 1);
});

test("PRM-R3: the listing uses a fresh bundle and says what it found; another owner's PR of the same name doesn't count", () => {
  const p = fresh();
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  const head = mergeOnGitHub(p, "feat/cart");
  const withRepo = { ...config, projects: config.projects.map((project) => (project.name === p.project ? { ...project, owner: "me", repo: "shop" } : project)) };
  setPrs(p, [mergedPr("feat/cart", head, { headRepositoryOwner: { login: "someone" } })]);
  assert.equal(runSync(config, p.project, syncOptions(p)).ok, true);
  writeFileSync(join(p.tools, "gh-env"), "");
  writeFileSync(p.options.gh, readFileSync(p.options.gh, "utf8").replace("const args = process.argv.slice(2);", `const args = process.argv.slice(2);\nfs.appendFileSync(${JSON.stringify(join(p.tools, "gh-env"))}, (process.env.GH_REPO ?? "") + "\\n");`));
  let asked = 0;
  const said = [];
  const listed = listBranches(withRepo, p.project, { ...p.options, bundle: () => ((asked += 1), p.options.bundle()), say: (line) => said.push(line) });
  assert.equal(asked, 1);
  assert.deepEqual(listed.entries, []);
  const listing = calls(p.tools).at(-1);
  assert.deepEqual(listing.args.slice(0, 4), ["pr", "list", "--state", "all"]);
  assert.equal(readFileSync(join(p.tools, "gh-env"), "utf8").trim().split("\n").at(-1), "me/shop");
  assert.equal(creates(p).length, 1);
  assert.match(said.join("\n"), /no branch merged or deleted/);
});

test("PRM-D14: no title of its own and no merged PR whose head is in main: nbs pr stops as in S1, GitHub untouched", () => {
  const p = fresh();
  git(p.seed, "checkout", "-q", "-b", "feat/untitled", "main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "wip");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/untitled");
  // A merged PR of that name whose head main doesn't have (a squash, say).
  setPrs(p, [mergedPr("feat/untitled", "c".repeat(40), { title: "feat(x): old" })]);
  const result = runPr(config, p.project, "feat/untitled", p.options);
  assert.equal(result.ok, false);
  assert.match(result.error, /has no commit titled/);
  assert.equal(maybeRef(p.origin, "refs/heads/feat/untitled"), null);
  assert.equal(creates(p).length, 0);
});

test("PRM-R9: the listing's dry run says its steps and asks neither factory nor gh", () => {
  const p = fresh();
  let asked = 0;
  const said = [];
  const result = listBranches(config, p.project, { ...p.options, dryRun: true, bundle: () => ((asked += 1), { ok: true }), say: (line) => said.push(line) });
  assert.equal(result.ok, true);
  assert.equal(asked, 0);
  assert.equal(calls(p.tools).length, 0);
  const text = said.join("\n");
  assert.match(text, /nbs-bundle-branches/);
  assert.match(text, /gh pr list --state all/);
  assert.match(text, /git ls-remote origin/);
});

test("review: origin not the repo gh reads: branches deleted there aren't looked for (nothing called deleted)", () => {
  const p = fresh();
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  git(scratch, `--git-dir=${p.origin}`, "update-ref", "-d", "refs/heads/feat/cart");
  setPrs(p, [mergedPr("feat/cart", ref(p.paths.mailbox, "refs/heads/feat/cart"), { state: "CLOSED" })]);
  const withRepo = { ...config, projects: config.projects.map((project) => (project.name === p.project ? { ...project, owner: "me", repo: "shop" } : project)) };
  const said = [];
  const listed = listBranches(withRepo, p.project, { ...p.options, say: (line) => said.push(line) });
  assert.equal(listed.ok, true, listed.error);
  assert.deepEqual(listed.entries, []);
  assert.match(said.join("\n"), /origin isn't github.com\/me\/shop/);
});
