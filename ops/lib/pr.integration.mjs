// Integration test of nbs pr (PRM-S1, PRM-R1, R2, R9, R10) on scratch repos: GitHub stood in for by a local bare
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
  scratch = mkdtempSync(join(tmpdir(), "nbs-pr-"));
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
if (args[0] === "pr" && args[1] === "list") process.stdout.write(fs.existsSync(${JSON.stringify(join(dir, "prs.json"))}) ? fs.readFileSync(${JSON.stringify(join(dir, "prs.json"))}, "utf8") : "[]");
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
/** Every stop: nothing reached GitHub, neither the branch nor a PR. */
const nothingReachedGitHub = (p, branch) => {
  assert.equal(maybeRef(p.origin, `refs/heads/${branch}`), null, "pushed");
  assert.equal(creates(p).length, 0, "a PR was opened");
};

test("PRM-R1, R2: the branch goes mailbox → staging → checkout → origin, and its PR is opened with the branch's title", () => {
  const p = fresh();
  const result = runPr(config, p.project, "feat/cart", p.options);
  assert.equal(result.ok, true, result.error);
  const head = ref(p.paths.mailbox, "refs/heads/feat/cart");
  assert.equal(ref(p.paths.staging, "refs/heads/feat/cart"), head);
  assert.equal(ref(join(p.checkout, ".git"), "refs/heads/feat/cart"), head);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), head);
  const [create] = creates(p);
  assert.deepEqual(create.args, ["pr", "create", "--base", "main", "--head", "feat/cart", "--title", "feat(cart): add the cart", "--body-file", "-"]);
  assert.equal(create.stdin, "- wip\n- feat(cart): add the cart\n");
  assert.equal(create.cwd, p.checkout);
});

test("PRM-R1: no git process of the user runs in the mailbox: with the mailbox gone once bundled, the run still succeeds", () => {
  const p = fresh();
  const away = `${p.paths.mailbox}.away`;
  const bundle = () => {
    const result = bundleBranches(config, p.project);
    renameSync(p.paths.mailbox, away);
    return result;
  };
  const result = runPr(config, p.project, "feat/cart", { ...p.options, bundle });
  assert.equal(result.ok, true, result.error);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), ref(away, "refs/heads/feat/cart"));
});

test("PRM-R1: a second run with an open PR says so and opens none; new commits are pushed and the PR keeps them", () => {
  const p = fresh();
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ number: 1, url: "https://example.invalid/pr/1" }]));
  const said = [];
  assert.equal(runPr(config, p.project, "feat/cart", { ...p.options, say: (line) => said.push(line) }).ok, true);
  assert.match(said.join("\n"), /already open.*pr\/1/);
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "test(cart): more");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), ref(p.paths.mailbox, "refs/heads/feat/cart"));
  assert.equal(creates(p).length, 1);
});

test("PRM-R1: after the PR is gone and GitHub's branch deleted, new commits are pushed again and a new PR opened", () => {
  const p = fresh();
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  git(scratch, `--git-dir=${p.origin}`, "update-ref", "-d", "refs/heads/feat/cart");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "test(cart): after the merge");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), ref(p.paths.mailbox, "refs/heads/feat/cart"));
  assert.equal(creates(p).length, 2);
});

test("PRM-R1: a local branch of that name that diverged stops it; nothing reaches GitHub", () => {
  const p = fresh();
  git(p.checkout, "checkout", "-q", "-b", "feat/cart");
  git(p.checkout, "commit", "-q", "--allow-empty", "-m", "feat(cart): mine");
  git(p.checkout, "checkout", "-q", "main");
  const result = runPr(config, p.project, "feat/cart", p.options);
  assert.equal(result.ok, false);
  assert.match(result.error, /diverged|fast-forward|rejected/);
  nothingReachedGitHub(p, "feat/cart");
});

test("PRM-R1: GitHub's branch with a commit the mailbox lacks: the push is refused (fast-forward only), no PR", () => {
  const p = fresh();
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  const other = join(scratch, `other-${p.project}`);
  git(scratch, "clone", "-q", "-b", "feat/cart", p.origin, other);
  git(other, "commit", "-q", "--allow-empty", "-m", "feat(cart): on GitHub only");
  git(other, "push", "-q", "origin", "feat/cart");
  const onGitHub = ref(p.origin, "refs/heads/feat/cart");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "test(cart): in the mailbox");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const result = runPr(config, p.project, "feat/cart", p.options);
  assert.equal(result.ok, false);
  assert.match(result.error, /push/);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), onGitHub);
  assert.equal(creates(p).length, 1);
});

test("PRM-R1: the branch checked out in the checkout stops it, saying so; nothing reaches GitHub", () => {
  const p = fresh();
  git(p.checkout, "checkout", "-q", "-b", "feat/cart");
  const result = runPr(config, p.project, "feat/cart", p.options);
  assert.equal(result.ok, false);
  assert.match(result.error, /checked out/);
  nothingReachedGitHub(p, "feat/cart");
});

test("PRM-R2: no commit with the branch's type stops before the push, printing the lines to finish by hand", () => {
  const p = fresh();
  git(p.seed, "checkout", "-q", "-b", "fix/other", "main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "something");
  git(p.seed, "push", "-q", p.paths.mailbox, "fix/other");
  const result = runPr(config, p.project, "fix/other", p.options);
  assert.equal(result.ok, false);
  assert.match(result.error, /git push origin refs\/heads\/fix\/other:refs\/heads\/fix\/other/);
  assert.match(result.error, /gh pr create --base main --head fix\/other --title/);
  nothingReachedGitHub(p, "fix/other");
});

test("PRM-R2, PRM-D12: commits and report counted from the mailbox's main: a merged newer main and a stale origin/main change nothing", () => {
  const p = fresh();
  // Another PR merged into main (on GitHub and so in the mailbox), with its report; the checkout's origin/main stays old.
  git(p.seed, "checkout", "-q", "main");
  mkdirSync(join(p.seed, "docs", "reports"), { recursive: true });
  writeFileSync(join(p.seed, "docs", "reports", "other.md"), "# Other\n");
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", "feat(other): x");
  git(p.seed, "push", "-q", p.paths.mailbox, "main");
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "merge", "-q", "--no-ff", "-m", "Merge branch 'main' into feat/cart", "main");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const result = runPr(config, p.project, "feat/cart", p.options);
  assert.equal(result.ok, true, result.error);
  const [create] = creates(p);
  assert.equal(create.args[create.args.indexOf("--title") + 1], "feat(cart): add the cart");
  assert.doesNotMatch(create.stdin, /Other|feat\(other\)/);
});

test("PRM-R2: the branch's one added report is the PR's body", () => {
  const p = fresh();
  mkdirSync(join(p.seed, "docs", "reports"), { recursive: true });
  writeFileSync(join(p.seed, "docs", "reports", "cart.md"), "# The cart\n\nWhy it is built so.\n");
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", "docs(cart): the report");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  assert.equal(creates(p)[0].stdin, "# The cart\n\nWhy it is built so.\n");
});

/** PRM-S7: the branch adds a kit report (the director's review document, DIR-D23) titled `title`. */
const withKitReport = (p, title) => {
  mkdirSync(join(p.seed, "docs", "reports"), { recursive: true });
  const report = [
    `# ${title}`,
    "",
    "- **Task ID:** 2026-12-12-1015Z_none_cart",
    "- **Spec / slice:** none",
    "- **Ticket:** none",
    "- **PR:** none yet · base: main",
    "- **Feature flag:** none",
    "",
    "## Context",
    "The cart, kept per session.",
    "",
    "## Decisions made during the work",
    "none",
    "",
    "## How to check",
    "npm test",
    "",
    "## Verification",
    "All green.",
    "",
  ].join("\n");
  writeFileSync(join(p.seed, "docs", "reports", "2026-12-12-1015Z_none_cart.md"), report);
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", "docs(cart): the review document");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
};

test("PRM-R2, PRM-D20: a branch's kit report gives its PR's title and description", () => {
  const p = fresh();
  withKitReport(p, "feat(cart): add the cart kept per session");
  const result = runPr(config, p.project, "feat/cart", p.options);
  assert.equal(result.ok, true, result.error);
  const [create] = creates(p);
  assert.equal(create.args[create.args.indexOf("--title") + 1], "feat(cart): add the cart kept per session");
  assert.equal(create.stdin, "The cart, kept per session.\n\nReport: docs/reports/2026-12-12-1015Z_none_cart.md\n");
});

test("SND-R8: a kit report whose title has another type than the branch gives the PR its title", () => {
  const p = fresh();
  withKitReport(p, "fix(cart): keep the items");
  const result = runPr(config, p.project, "feat/cart", p.options);
  assert.equal(result.ok, true, result.error);
  const [create] = creates(p);
  assert.equal(create.args[create.args.indexOf("--title") + 1], "fix(cart): keep the items");
});

test("PRM-D20: of several reports only the newest kit report is read, and gives the title and the description", () => {
  const p = fresh();
  const report = (title, context) => `# ${title}\n\n## Context\n${context}\n`;
  const newest = "docs/reports/2026-12-12-1015Z_none_cart.md";
  mkdirSync(join(p.seed, "docs/reports"), { recursive: true });
  writeFileSync(join(p.seed, "docs/reports/2026-12-11-0900Z_none_cart.md"), report("feat(cart): the older one", "Older."));
  writeFileSync(join(p.seed, newest), report("feat(cart): the newest one", "Newest."));
  writeFileSync(join(p.seed, "docs/reports/notes.md"), "# Notes\n");
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", "docs(cart): the reports");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const [bin, commands] = [join(p.tools, "bin"), join(p.tools, "git-commands")];
  mkdirSync(bin);
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$*" >> '${commands}'\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    const result = runPr(config, p.project, "feat/cart", p.options);
    assert.equal(result.ok, true, result.error);
  } finally {
    process.env.PATH = path;
  }
  const [create] = creates(p);
  assert.equal(create.args[create.args.indexOf("--title") + 1], "feat(cart): the newest one");
  assert.match(create.stdin, /^Newest\.\n/);
  const read = readFileSync(commands, "utf8").split("\n").filter((line) => / show .*:docs\/reports\//.test(line));
  assert.deepEqual(read.map((line) => line.split(":").at(-1)), [newest]);
});

test("SND-R8: a kit report's title past GitHub's limit stops before GitHub, whatever its type", () => {
  const p = fresh();
  withKitReport(p, `fix(cart): ${"x".repeat(300)}`);
  const result = runPr(config, p.project, "feat/cart", p.options);
  assert.equal(result.ok, false);
  assert.match(result.error, /longer than 256 characters/);
  assert.match(result.error, /kit report/);
  nothingReachedGitHub(p, "feat/cart");
});

test("SND-R8, PRM-D20: a kit report whose title a PR can't take stops before GitHub, naming the report", () => {
  const p = fresh();
  withKitReport(p, "style(cart): the cart");
  const result = runPr(config, p.project, "feat/cart", p.options);
  assert.equal(result.ok, false);
  assert.match(result.error, /2026-12-12-1015Z_none_cart\.md/);
  assert.match(result.error, /style\(cart\): the cart/);
  nothingReachedGitHub(p, "feat/cart");
});

test("PRM-R1: a branch the mailbox doesn't have, or a name the gate refuses, stops; nothing pushed", () => {
  const p = fresh();
  assert.match(runPr(config, p.project, "feat/none", p.options).error, /feat\/none/);
  assert.match(runPr(config, p.project, "main", p.options).error, /branch/);
  assert.equal(calls(p.tools).length, 0);
});

test("PRM-D12: no checkout, or no workspaces, stops before factory is asked for anything", () => {
  const p = fresh();
  let asked = 0;
  const options = { ...p.options, bundle: () => ((asked += 1), { ok: true }) };
  rmSync(p.checkout, { recursive: true });
  assert.match(runPr(config, p.project, "feat/cart", options).error, /checkout/);
  assert.match(runPr({ ...config, layout: undefined }, p.project, "feat/cart", options).error, /needs the split layout/);
  assert.equal(asked, 0);
});

test("PRM-R1: a fresh bundle each time: the wrapper failing stops, even with an older bundle in the drop", () => {
  const p = fresh();
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  const staging = git(scratch, `--git-dir=${p.paths.staging}`, "for-each-ref");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "test(cart): newer");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  const before = ref(p.origin, "refs/heads/feat/cart");
  const result = runPr(config, p.project, "feat/cart", { ...p.options, bundle: () => ({ ok: false, error: "sudo: a password is required" }) });
  assert.equal(result.ok, false);
  assert.match(result.error, /a password is required/);
  assert.equal(git(scratch, `--git-dir=${p.paths.staging}`, "for-each-ref"), staging);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), before);
});

test("ADR-0015: branches.bundle not factory's, a link or a FIFO is refused before git reads it; nothing reaches GitHub", { timeout: 10_000 }, () => {
  const p = fresh();
  assert.match(runPr(config, p.project, "feat/cart", { ...p.options, factoryUid: process.getuid() + 1 }).error, /not factory's/);
  const target = join(scratch, `secret-${p.project}`);
  writeFileSync(target, "x");
  const linked = { ...p.options, bundle: () => (rmSync(p.paths.branchesBundle, { force: true }), symlinkSync(target, p.paths.branchesBundle), { ok: true }) };
  assert.match(runPr(config, p.project, "feat/cart", linked).error, /not a regular file|link/);
  const fifo = { ...p.options, bundle: () => (rmSync(p.paths.branchesBundle, { force: true }), execFileSync("mkfifo", [p.paths.branchesBundle]), { ok: true }) };
  assert.match(runPr(config, p.project, "feat/cart", fifo).error, /not a regular file/);
  assert.equal(existsSync(p.paths.staging) && maybeRef(p.paths.staging, "refs/heads/feat/cart") !== null, false);
  nothingReachedGitHub(p, "feat/cart");
});

test("ADR-0015: a malformed object in the mailbox's bundle is refused by the staging repo's checks; nothing reaches GitHub", () => {
  const p = fresh();
  const tree = git(p.seed, "rev-parse", "HEAD^{tree}");
  const file = join(p.tools, "bad");
  writeFileSync(file, `tree ${tree}\nparent ${git(p.seed, "rev-parse", "HEAD")}\nauthor nobody 1700000000 +0000\ncommitter nobody 1700000000 +0000\n\nbad\n`);
  const bad = git(scratch, `--git-dir=${p.paths.mailbox}`, "hash-object", "--literally", "-t", "commit", "-w", file);
  git(scratch, `--git-dir=${p.paths.mailbox}`, "update-ref", "refs/heads/feat/cart", bad);
  const result = runPr(config, p.project, "feat/cart", p.options);
  assert.equal(result.ok, false);
  assert.match(result.error, /fsck|index-pack|strict|objects fail|fails git/);
  assert.equal(maybeRef(p.paths.staging, "refs/heads/feat/cart"), null);
  nothingReachedGitHub(p, "feat/cart");
});

test("PRM-R9: the dry run changes nothing: no bundle asked, no staging repo, no push, no gh call", () => {
  const p = fresh();
  let asked = false;
  const said = [];
  const result = runPr(config, p.project, "feat/cart", { ...p.options, dryRun: true, bundle: () => ((asked = true), { ok: true }), say: (line) => said.push(line) });
  assert.equal(result.ok, true, result.error);
  assert.equal(asked, false);
  assert.equal(existsSync(p.paths.staging), false);
  assert.equal(maybeRef(join(p.checkout, ".git"), "refs/heads/feat/cart"), null);
  assert.equal(calls(p.tools).length, 0);
  assert.match(said.join("\n"), /gh pr create/);
});

test("review: a report with an accented name is the body, whole", () => {
  const p = fresh();
  mkdirSync(join(p.seed, "docs", "reports"), { recursive: true });
  writeFileSync(join(p.seed, "docs", "reports", "décision.md"), "# Décision\n");
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", "docs(cart): the report");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  assert.equal(creates(p)[0].stdin, "# Décision\n");
});

test("review: a title with control characters stops before the push; nothing printed carries them", () => {
  const p = fresh();
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "x");
  git(p.seed, "checkout", "-q", "-b", "fix/esc", "main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "fix(esc): a\x1b]52;c;aGk=\x07b");
  git(p.seed, "push", "-q", p.paths.mailbox, "fix/esc");
  const said = [];
  const result = runPr(config, p.project, "fix/esc", { ...p.options, say: (line) => said.push(line) });
  assert.equal(result.ok, false);
  assert.match(result.error, /control/);
  assert.doesNotMatch([...said, result.error].join("\n"), /[\x00-\x08\x0b-\x1f\x7f]/);
  nothingReachedGitHub(p, "fix/esc");
});

test("review: the staging repo keeps one pack, not a copy per run", () => {
  const p = fresh();
  for (let run = 0; run < 3; run += 1) {
    git(p.seed, "commit", "-q", "--allow-empty", "-m", `test(cart): run ${run}`);
    git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
    assert.equal(runPr(config, p.project, "feat/cart", p.options).ok, true);
  }
  const packs = readdirSync(join(p.paths.staging, "objects", "pack")).filter((name) => name.endsWith(".pack"));
  assert.equal(packs.length, 1, packs.join(", "));
});

test("review: gh is pointed at the project's own repo (GH_REPO), whatever the checkout's other remotes", () => {
  const p = fresh();
  const withRepo = { ...config, projects: config.projects.map((project) => (project.name === p.project ? { ...project, owner: "me", repo: "shop" } : project)) };
  writeFileSync(join(p.tools, "gh-env"), "");
  const stub = readFileSync(p.options.gh, "utf8").replace("const args = process.argv.slice(2);", `const args = process.argv.slice(2);\nfs.appendFileSync(${JSON.stringify(join(p.tools, "gh-env"))}, (process.env.GH_REPO ?? "") + "\\n");`);
  writeFileSync(p.options.gh, stub);
  // origin names GitHub's repo, for the push too (SND-R7); the ssh command leads to the local stand-in.
  const ssh = join(p.tools, "ssh");
  writeFileSync(ssh, `#!/bin/sh\nexec git receive-pack '${p.origin}'\n`, { mode: 0o755 });
  git(p.checkout, "config", "core.sshCommand", ssh);
  git(p.checkout, "config", "ssh.variant", "simple");
  git(p.checkout, "config", "remote.origin.url", "git@github.com:Me/shop.git");
  assert.equal(runPr(withRepo, p.project, "feat/cart", p.options).ok, true);
  assert.deepEqual(readFileSync(join(p.tools, "gh-env"), "utf8").trim().split("\n"), ["me/shop", "me/shop"]);
});

test("review: origin not the host file's GitHub repo stops before the push", () => {
  const p = fresh();
  const withRepo = { ...config, projects: config.projects.map((project) => (project.name === p.project ? { ...project, owner: "me", repo: "shop" } : project)) };
  git(p.checkout, "config", "remote.origin.pushurl", p.origin);
  git(p.checkout, "config", "remote.origin.url", "git@github.com:someone/shop.git");
  const result = runPr(withRepo, p.project, "feat/cart", p.options);
  assert.equal(result.ok, false);
  assert.match(result.error, /someone\/shop/);
  nothingReachedGitHub(p, "feat/cart");
});

test("SND-R7: an origin pushed to another address than the host file's GitHub repo stops before the push", () => {
  const p = fresh();
  const withRepo = { ...config, projects: config.projects.map((project) => (project.name === p.project ? { ...project, owner: "me", repo: "shop" } : project)) };
  git(p.checkout, "config", "remote.origin.url", "git@github.com:me/shop.git");
  git(p.checkout, "config", "remote.origin.pushurl", p.origin);
  const pushesElsewhere = () => {
    const { ok, error } = runPr(withRepo, p.project, "feat/cart", p.options);
    assert.equal(ok, false);
    assert.ok(error.includes(`pushes to ${p.origin}`), error);
    nothingReachedGitHub(p, "feat/cart");
  };
  pushesElsewhere();
  // git pushes to every address: one of another repo is enough to stop.
  git(p.checkout, "config", "--replace-all", "remote.origin.pushurl", "git@github.com:me/shop.git");
  git(p.checkout, "config", "--add", "remote.origin.pushurl", p.origin);
  pushesElsewhere();
});

test("SND-R7: a refused address of origin is said without the credential it holds", () => {
  const p = fresh();
  const withRepo = { ...config, projects: config.projects.map((project) => (project.name === p.project ? { ...project, owner: "me", repo: "shop" } : project)) };
  const withToken = "https://someone:s3cret@github.com/me/shop.git";
  const refusedSaying = (words) => {
    const { ok, error } = runPr(withRepo, p.project, "feat/cart", p.options);
    assert.equal(ok, false);
    assert.ok(error.includes(words), error);
    assert.doesNotMatch(error, /s3cret|someone/);
    nothingReachedGitHub(p, "feat/cart");
  };
  git(p.checkout, "config", "remote.origin.url", "https://github.com/me/shop.git");
  git(p.checkout, "config", "remote.origin.pushurl", withToken);
  refusedSaying("origin pushes to https://…@github.com/me/shop.git, not github.com/me/shop");
  git(p.checkout, "config", "--unset", "remote.origin.pushurl");
  git(p.checkout, "config", "remote.origin.url", withToken);
  refusedSaying("origin is https://…@github.com/me/shop.git, not github.com/me/shop");
});
