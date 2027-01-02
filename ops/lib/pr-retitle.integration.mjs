// Integration test of nbs pr --retitle (SND-R10) and of the line it leaves in the log (SND-R11), on scratch repos: GitHub
// stood in for by a local bare `origin`, gh by a stub that records its calls and edits prs.json, ADR-0015's wrapper by a
// call to bundleBranches as the current user, factory's uid by the current user's.
// nbs.mjs itself with --retitle: pr-batch.integration.mjs, beside its --prepare and --approve.
// Prerequisites: git on the PATH. Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { checkoutPath, instanceFolder, userStatePaths, workspacePaths } from "./layout.mjs";
import { bundleBranches } from "./bundle-wrappers-io.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";
import { runApprove } from "./pr-approve-io.ts";
import { runPrepareRetitle } from "./pr-prepare-io.ts";
import { runRetitle } from "./pr-retitle-io.ts";

let scratch;
let config;
let count = 0;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-retitle-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: [] };
  // install-host makes it on a real host.
  mkdirSync(instanceFolder(config), { recursive: true });
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** gh stood in for: each call recorded (args and stdin); `pr list` gives the fields asked for; `pr edit` changes prs.json. */
const ghStub = (tools) => {
  const path = join(tools, "gh");
  const [callsFile, prsFile] = ["calls.jsonl", "prs.json"].map((name) => JSON.stringify(join(tools, name)));
  writeFileSync(
    path,
    `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
const of = (flag) => args[args.indexOf(flag) + 1];
const stdin = args.includes("--body-file") ? fs.readFileSync(0, "utf8") : "";
fs.appendFileSync(${callsFile}, JSON.stringify({ args, stdin }) + "\\n");
const all = JSON.parse(fs.readFileSync(${prsFile}, "utf8"));
if (args[1] === "list") {
  const fields = of("--json").split(",");
  const kept = all.filter((pr) => pr.state === of("--state").toUpperCase() && pr.headRefName === of("--head"));
  process.stdout.write(JSON.stringify(kept.map((pr) => Object.fromEntries(fields.map((field) => [field, pr[field]])))));
}
if (args[1] === "edit") {
  const edited = all.map((pr) => (String(pr.number) === args[2] ? { ...pr, title: of("--title"), body: stdin } : pr));
  fs.writeFileSync(${prsFile}, JSON.stringify(edited));
}
`,
    { mode: 0o755 },
  );
  return path;
};
const edits = (p) => {
  const file = join(p.tools, "calls.jsonl");
  const made = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  assert.ok(made.every(({ args }) => ["list", "edit"].includes(args[1])), "no pull request is opened");
  return made.filter(({ args }) => args[1] === "edit").map(({ args, stdin }) => ({ number: args[2], title: args[args.indexOf("--title") + 1], body: stdin }));
};

const REPORT = "docs/reports/CART/S1_2026-12-24-1000Z_none_cart.md";
const reportText = (title, context) => `# ${title}\n\n- **Spec / slice:** none\n\n## Context\n${context}\n\n## Verification\nnone\n`;
const bodyOf = (context) => `${context}\n\nReport: ${REPORT}\n`;
const OLD = { title: "feat(cart): add the cart", body: bodyOf("The cart, first words.") };
const NEW = { title: "fix(cart): keep the cart", body: bodyOf("The cart, as it ended.") };

/** The branch's report written and committed on feat/cart, in the mailbox. */
const report = (p, title, context) => {
  mkdirSync(join(p.seed, "docs/reports/CART"), { recursive: true });
  writeFileSync(join(p.seed, REPORT), reportText(title, context));
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", "docs(cart): report");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
};
const prOf = (p) => JSON.parse(readFileSync(join(p.tools, "prs.json"), "utf8"))[0];
/** The pull request #5 on GitHub, with these fields changed. */
const onGitHub = (p, fields) => {
  const held = existsSync(join(p.tools, "prs.json")) ? prOf(p) : { number: 5, url: "https://example.invalid/me/shop/pull/5", state: "OPEN", headRefName: "feat/cart", baseRefName: "main", ...OLD };
  writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ ...held, ...fields }]));
};
/** A project whose feat/cart has a pull request #5 with its report's first words; the mailbox's report says NEW since. */
const fresh = () => {
  const project = `p${count++}`;
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  const [origin, tools, seed] = ["origin", "tools", "seed"].map((name) => join(scratch, `${name}-${project}`));
  for (const folder of [tools, paths.userDrop, paths.factoryDrop, seed]) mkdirSync(folder, { recursive: true });
  git(seed, "init", "-q", "-b", "main");
  git(seed, "commit", "-q", "--allow-empty", "-m", "chore: first");
  git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  const folder = join(userStatePaths(config, process.env, homedir()).sent, project);
  const options = { dryRun: false, bundle: () => bundleBranches(config, project), factoryUid: process.getuid(), gh: ghStub(tools), sync: () => ({ ok: true }) };
  const p = { project, paths, checkout, origin, tools, seed, options, folder, log: join(folder, "sent.jsonl") };
  git(seed, "checkout", "-q", "-b", "feat/cart");
  report(p, OLD.title, "The cart, first words.");
  git(scratch, "clone", "-q", "--bare", seed, origin);
  git(scratch, "clone", "-q", "-b", "main", origin, checkout);
  onGitHub(p, { headRefOid: git(seed, "rev-parse", "HEAD") });
  report(p, NEW.title, "The cart, as it ended.");
  return p;
};
const textsOf = ({ title, body }) => ({ title, body });
const tipOf = (p) => git(scratch, `--git-dir=${p.paths.mailbox}`, "rev-parse", "refs/heads/feat/cart");
const logOf = (p) => (existsSync(p.log) ? readFileSync(p.log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
const refsOf = (p) => [p.origin, p.checkout].map((cwd) => git(cwd, "for-each-ref"));

/** A run on the terminal: its result, what it asked and what it said. answer: what the user does at the question. */
const retitling = (p, answer = () => true, { branch = "feat/cart", ...options } = {}) => {
  const [asked, said] = [[], []];
  const result = runRetitle(config, p.project, branch, { ...p.options, say: (line) => said.push(line), confirm: (lines) => (asked.push(lines.join("\n")), answer()), ...options });
  return { ...result, asked, said };
};
const NO_QUESTION = () => assert.fail("nothing is asked");
const prepared = (p, branch = "feat/cart") => {
  const said = [];
  const result = runPrepareRetitle(config, p.project, branch, { ...p.options, say: (line) => said.push(line) });
  assert.equal(result.ok, true, result.error);
  const digest = said.at(-1).replace("digest: ", "");
  return { said, digest, path: join(p.folder, "plans", `${digest}.json`) };
};
const approving = (p, digest, options = {}) => runApprove(config, p.project, digest, { ...p.options, say: () => {}, ...options });
/** Nothing was edited, and no line was added to the log. */
const untouched = (p, { ok, error }, words) => {
  assert.equal(ok, false);
  assert.match(error, words);
  assert.deepEqual([edits(p), logOf(p)], [[], []]);
};

test("SND-R10, SND-R11: the texts on GitHub and the report's are shown, then replaced after one approval; no commit is pushed; the log says so", () => {
  const p = fresh();
  const refs = refsOf(p);
  const { ok, error, asked } = retitling(p);
  assert.equal(ok, true, error);
  assert.equal(asked.length, 1);
  for (const words of [OLD.title, NEW.title, "The cart, first words.", "The cart, as it ended.", "#5 is behind the mailbox's tip"]) assert.ok(asked[0].includes(words), words);
  assert.match(asked[0], /#5[^\n]*\?$/);
  assert.deepEqual(edits(p), [{ number: "5", ...NEW }]);
  assert.deepEqual(textsOf(prOf(p)), NEW);
  assert.deepEqual(refsOf(p), refs);
  const [{ at, ...line }, ...others] = logOf(p);
  assert.deepEqual([line, others], [{ kind: "retitle", project: p.project, approved: "terminal", branches: [{ branch: "feat/cart", tip: tipOf(p), base: "main", pullRequest: 5 }], result: "edited" }, []]);
  assert.match(at, /^\d{4}-\d\d-\d\dT/);
  // A second run has nothing to change.
  const again = retitling(p, NO_QUESTION);
  assert.equal(again.ok, true, again.error);
  assert.equal(again.said.length, 1, again.said.join("\n"));
  assert.match(again.said[0], /^feat\/cart's pull request #5 already has .*: nothing to change$/);
  assert.deepEqual([edits(p).length, logOf(p).length], [1, 1]);
});

test("SND-R10: declined, nothing is edited and nothing is logged", () => {
  const p = fresh();
  untouched(p, retitling(p, () => false), /^not approved: nothing was edited$/);
});

test("SND-R10: a title, a description, a head or a base changed on GitHub during the question: nothing is edited", () => {
  for (const change of [{ title: "feat(cart): by hand" }, { body: "By hand." }, { headRefOid: "e".repeat(40) }, { baseRefName: "feat/other" }, { state: "CLOSED" }]) {
    const p = fresh();
    untouched(p, retitling(p, () => (onGitHub(p, change), true)), /nothing was edited/);
  }
});

test("SND-R10: refused before any question: no open pull request, no such branch, a name the gate refuses, a base the mailbox lacks", () => {
  const p = fresh();
  onGitHub(p, { baseRefName: "feat/gone" });
  untouched(p, retitling(p, NO_QUESTION), /#5 goes against feat\/gone, which the mailbox doesn't have/);
  onGitHub(p, { state: "MERGED", baseRefName: "main" });
  untouched(p, retitling(p, NO_QUESTION), /^feat\/cart has no open pull request/);
  untouched(p, retitling(p, NO_QUESTION, { branch: "feat/nothere" }), /the mailbox has no branch feat\/nothere/);
  untouched(p, retitling(p, NO_QUESTION, { branch: "--web", sync: () => assert.fail("no sync") }), /not a branch the gate accepts/);
});

test("SND-R10, SND-R8: a report whose title a pull request can't take, or a branch without any title, is refused", () => {
  const p = fresh();
  report(p, "a cart", "The cart.");
  untouched(p, retitling(p, NO_QUESTION), /title "a cart" is not/);
  git(p.seed, "checkout", "-q", "-b", "feat/bare", "main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "no title");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/bare");
  onGitHub(p, { headRefName: "feat/bare" });
  const bare = retitling(p, NO_QUESTION, { branch: "feat/bare" });
  untouched(p, bare, /feat\/bare has no kit report and no commit titled/);
  assert.doesNotMatch(bare.error, /git push|gh pr create/, "no commands of a send");
});

test("SND-R10: the texts are read against the pull request's own base", () => {
  const p = fresh();
  git(p.seed, "checkout", "-q", "-b", "feat/menu");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "feat(menu): the menu");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/menu");
  onGitHub(p, { headRefName: "feat/menu", baseRefName: "feat/cart" });
  const { ok, error } = retitling(p, () => true, { branch: "feat/menu" });
  assert.equal(ok, true, error);
  assert.deepEqual(textsOf(prOf(p)), { title: "feat(menu): the menu", body: "- feat(menu): the menu\n" });
  // The plan names the base's own pull request (Contracts).
  const menu = prOf(p);
  const cart = { ...menu, number: 4, headRefName: "feat/cart", baseRefName: "main", url: null, headRefOid: tipOf(p) };
  writeFileSync(join(p.tools, "prs.json"), JSON.stringify([{ ...menu, ...OLD }, cart]));
  const { path } = prepared(p, "feat/menu");
  const [{ base, basePullRequest }] = JSON.parse(readFileSync(path, "utf8")).branches;
  assert.deepEqual([base, basePullRequest], ["feat/cart", { number: 4, url: null, head: tipOf(p) }]);
});

test("SND-R10: a control character of either description never reaches the terminal as it is", () => {
  const p = fresh();
  report(p, NEW.title, "The cart\u001b[2J.");
  onGitHub(p, { body: "Old\u001b[2J." });
  const { asked } = retitling(p, () => false);
  assert.equal(asked.length, 1);
  const { said } = prepared(p);
  assert.match(said.join("\n"), /\\x1b\[2J/);
  assert.ok([...asked, ...said].every((line) => !line.includes("\u001b")));
});

test("SND-R10: a report over GitHub's limit is cut as a send cuts it, and its plan can be approved", () => {
  const p = fresh();
  report(p, NEW.title, "x".repeat(70_000));
  const { digest } = prepared(p);
  const { ok, error } = approving(p, digest);
  assert.equal(ok, true, error);
  const [{ body }] = edits(p);
  assert.equal(body.length, 65_000);
  assert.match(body, /\(cut at 65000 characters/);
});

/** gh pr edit refused by GitHub from now on; returns what puts the stub back. */
const editRefused = (p) => {
  const stub = readFileSync(p.options.gh, "utf8");
  writeFileSync(p.options.gh, stub.replace('if (args[1] === "edit") {', 'if (args[1] === "edit") { console.error("no rights"); process.exit(1); }\nif (args[1] === "edit") {'));
  return () => writeFileSync(p.options.gh, stub);
};
const sentFile = (p, digest) => join(p.folder, "sent", `${digest}.json`);

test("SND-R10, SND-R11: a gh pr edit that fails is a failure that says to look on GitHub, and is logged as failed", () => {
  const p = fresh();
  editRefused(p);
  const { ok, error } = retitling(p);
  assert.equal(ok, false);
  assert.match(error, /gh pr edit failed: no rights.*look on GitHub/);
  assert.deepEqual(logOf(p).map(({ kind, result, branches }) => [kind, result, branches]), [["retitle", "failed", []]]);
});

test("SND-R10, SND-R7, SND-R11: a plan whose edit failed is used all the same; the log only grows", () => {
  const p = fresh();
  const { digest, path } = prepared(p);
  const restore = editRefused(p);
  const { ok, error } = approving(p, digest);
  assert.equal(ok, false);
  assert.match(error, /gh pr edit failed: no rights/);
  assert.match(error, new RegExp(`nbs pr ${p.project} --retitle feat/cart --prepare`));
  assert.deepEqual([existsSync(path), existsSync(sentFile(p, digest))], [false, true]);
  assert.deepEqual(logOf(p).map(({ approved, result, branches }) => [approved, result, branches]), [[digest, "failed", []]]);
  const before = readFileSync(p.log, "utf8");
  restore();
  assert.match(approving(p, digest).error, /^this plan was used on /);
  assert.equal(retitling(p).ok, true);
  assert.ok(readFileSync(p.log, "utf8").startsWith(before));
  assert.deepEqual(logOf(p).map(({ approved, result }) => [approved, result]), [[digest, "failed"], ["terminal", "edited"]]);
});

test("SND-R10, SND-R7: a plan that can't be moved to sent/ edits nothing, and is kept", () => {
  const p = fresh();
  const { digest, path } = prepared(p);
  writeFileSync(join(p.folder, "sent"), "not a folder");
  untouched(p, approving(p, digest), /can't be moved to .*nothing was edited/);
  assert.equal(existsSync(path), true);
});

test("SND-R11: a retitle's line that can't be written is said, and the edit stands", () => {
  const p = fresh();
  mkdirSync(p.log, { recursive: true });
  const { ok, error, said } = retitling(p);
  assert.equal(ok, true, error);
  assert.deepEqual(textsOf(prOf(p)), NEW);
  assert.match(said.join("\n"), /this retitle's line in the log .*sent\.jsonl can't be written/);
});

test("SND-R10, PRM-R9: the dry run shows both texts; it asks, syncs, edits and logs nothing", () => {
  const p = fresh();
  const synced = [];
  const { ok, error, said } = retitling(p, NO_QUESTION, { dryRun: true, sync: ({ dryRun }) => (synced.push(dryRun), { ok: true }) });
  assert.equal(ok, true, error);
  assert.deepEqual(synced, [true]);
  for (const words of [OLD.title, NEW.title, "gh pr edit 5"]) assert.ok(said.join("\n").includes(words), words);
  assert.deepEqual([edits(p), logOf(p)], [[], []]);
});

test("SND-R10, SND-D8, SND-Q11: main is synced first, a failure of it stops the run, and the branch is read under the sync's lock", () => {
  const p = fresh();
  untouched(p, retitling(p, NO_QUESTION, { sync: () => ({ ok: false, error: "main has diverged" }), bundle: () => assert.fail("no bundle is asked") }), /^main has diverged/);
  const lock = join(p.paths.userDrop, "sync.lock");
  assert.equal(takeLock(lock, "nbs: the timer's pass", new Date()).ok, true);
  untouched(p, retitling(p, NO_QUESTION), /nbs: the timer's pass, pid/);
  releaseLock(lock);
  const held = [];
  const { ok, error } = retitling(p, () => (held.push(existsSync(lock)), true), { bundle: () => (held.push(existsSync(lock)), p.options.bundle()) });
  assert.equal(ok, true, error);
  assert.deepEqual(held, [true, false], "held for the bundle, never during the question");
});

test("SND-R10, SND-D8: --prepare syncs main first; one that moved before the approval refuses the plan", () => {
  const p = fresh();
  const synced = [];
  const result = runPrepareRetitle(config, p.project, "feat/cart", { ...p.options, say: () => {}, sync: ({ dryRun }) => (synced.push(dryRun), { ok: false, error: "main has diverged" }) });
  assert.deepEqual([result.ok, synced], [false, [false]]);
  const { digest, path } = prepared(p);
  git(p.seed, "checkout", "-q", "main");
  git(p.seed, "commit", "-q", "--allow-empty", "-m", "chore: merged since");
  const sync = () => (git(p.seed, "push", "-q", p.paths.mailbox, "main"), { ok: true });
  untouched(p, approving(p, digest, { sync }), /main moved since the plan/);
  assert.equal(existsSync(path), true);
});

test("SND-R10: the forms that ask nothing give each gh call 10 minutes, the edit included", () => {
  const p = fresh();
  const limits = [];
  const real = childProcess.spawnSync;
  childProcess.spawnSync = (command, args, options) => {
    if (command === p.options.gh) limits.push([args[1], options.timeout]);
    return real(command, args, options);
  };
  syncBuiltinESMExports();
  try {
    const { digest } = prepared(p);
    assert.equal(approving(p, digest).ok, true);
  } finally {
    childProcess.spawnSync = real;
    syncBuiltinESMExports();
  }
  assert.equal(limits.at(-1)?.[0], "edit");
  assert.ok(limits.every(([, limit]) => limit === 600_000), JSON.stringify(limits));
});

test("SND-R10: the plan holds the branch's checks and the work in its VM as they are; a retitle pushes no commit, so neither stops it", () => {
  const p = fresh();
  const at = new Date(Date.now() - 60_000).toISOString();
  const [checks, tasks] = ["checks/feat", "tasks"].map((name) => join(p.paths.state, name));
  for (const folder of [checks, tasks]) mkdirSync(folder, { recursive: true });
  const record = (result) => writeFileSync(join(checks, "cart.json"), JSON.stringify({ sha: tipOf(p), result, kind: "full", level: "full", at, log: "" }));
  const task = (fields) => writeFileSync(join(tasks, "cart.json"), JSON.stringify({ id: "cart", branch: "feat/cart", state: "done", attempts: [], ...fields }));
  record("pass");
  task({ state: "running" });
  const { digest, path } = prepared(p);
  const [branch] = JSON.parse(readFileSync(path, "utf8")).branches;
  assert.deepEqual(branch.checks, { state: "full-pass", at });
  assert.match(branch.vmWork.join("\n"), /an attempt is running/);
  record("fail");
  task({ upkeep: { state: "due" } });
  const { ok, error } = approving(p, digest);
  assert.equal(ok, true, error);
});

test("SND-R10, SND-R7: --prepare writes the plan and edits nothing; --approve edits once, without a question", () => {
  const p = fresh();
  const { said, digest, path } = prepared(p);
  assert.ok(said.join("\n").includes(NEW.title));
  assert.ok(said.every((line) => !line.endsWith("?")));
  assert.deepEqual([edits(p), logOf(p)], [[], []]);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const { at, main, branches, ...plan } = JSON.parse(readFileSync(path, "utf8"));
  assert.deepEqual(plan, { version: 1, kind: "retitle", project: p.project });
  assert.deepEqual([typeof at, main], ["string", git(p.seed, "rev-parse", "main")]);
  const [{ pullRequest, ...branch }] = branches;
  assert.deepEqual(branch, { branch: "feat/cart", tip: tipOf(p), base: "main", title: NEW.title, description: NEW.body, basePullRequest: null, checks: { state: "none", at: null }, vmWork: [], conflicts: [], replaces: { title: OLD.title, description: OLD.body } });
  assert.equal(pullRequest.number, 5);

  const dry = approving(p, digest, { dryRun: true });
  assert.deepEqual([dry.ok, edits(p), existsSync(path)], [true, [], true], dry.error);
  const refs = refsOf(p);
  const { ok, error } = approving(p, digest);
  assert.equal(ok, true, error);
  assert.deepEqual([edits(p), refsOf(p)], [[{ number: "5", ...NEW }], refs]);
  assert.deepEqual(logOf(p).map(({ kind, approved, result, branches: done }) => [kind, approved, result, done[0].pullRequest]), [["retitle", digest, "edited", 5]]);
  assert.match(approving(p, digest).error, /^this plan was used on .*: a plan is used once/);
  assert.equal(edits(p).length, 1);
});

test("SND-R10, SND-R7: an approval is refused, the plan kept, when GitHub's texts, the head, the tip or the pull request moved since", () => {
  const moves = [
    [(p) => onGitHub(p, { title: "feat(cart): by hand" }), /title on GitHub is now: feat\(cart\): by hand/],
    [(p) => onGitHub(p, { body: "By hand." }), /description on GitHub changed/],
    [(p) => onGitHub(p, { headRefOid: tipOf(p) }), /#5 moved/],
    [(p) => report(p, NEW.title, "Other words."), /feat\/cart moved since the plan.*\n.*description changed since the plan/],
    [(p) => onGitHub(p, { state: "CLOSED" }), /no open pull request/],
  ];
  for (const [move, words] of moves) {
    const p = fresh();
    const { digest, path } = prepared(p);
    move(p);
    untouched(p, approving(p, digest), words);
    assert.equal(existsSync(path), true, "the plan stays");
  }
});

test("SND-R10: a text changed on GitHub after the comparison, just before the edit, is not overwritten", () => {
  const p = fresh();
  const { digest, path } = prepared(p);
  const callsFile = join(p.tools, "calls.jsonl");
  const calls = () => readFileSync(callsFile, "utf8").trim().split("\n").length;
  // What a dry run reads is the comparison; the title changes right after as many calls.
  const before = calls();
  assert.equal(approving(p, digest, { dryRun: true }).ok, true);
  const compared = calls() + (calls() - before);
  const list = 'if (args[1] === "list") {';
  const count = `fs.readFileSync(${JSON.stringify(callsFile)}, "utf8").trim().split("\\n").length`;
  writeFileSync(p.options.gh, readFileSync(p.options.gh, "utf8").replace(list, `if (${count} > ${compared}) all[0].title = "feat(cart): by hand";\n${list}`));
  untouched(p, approving(p, digest), /title on GitHub is now: feat\(cart\): by hand/);
  assert.ok(calls() > compared, "GitHub is read again after the comparison");
  assert.equal(existsSync(path), true, "the plan stays");
});

test("SND-R10, SND-R6: with nothing to change --prepare writes no plan; a dry run writes none either", () => {
  const p = fresh();
  const said = [];
  const run = (options) => runPrepareRetitle(config, p.project, "feat/cart", { ...p.options, say: (line) => said.push(line), ...options });
  const dry = run({ dryRun: true });
  assert.equal(dry.ok, true, dry.error);
  assert.equal(said.some((line) => line.startsWith("digest: ")), false);
  onGitHub(p, NEW);
  const result = run({});
  assert.equal(result.ok, true, result.error);
  assert.match(said.at(-1), /nothing to change$/);
  assert.deepEqual(existsSync(join(p.folder, "plans")) ? readdirSync(join(p.folder, "plans")) : [], []);
});

test("SND-R12, ADR-0015: no git command of --retitle names the mailbox, and none pushes", () => {
  const p = fresh();
  const bin = join(p.tools, "bin");
  const commands = join(p.tools, "git-commands");
  mkdirSync(bin);
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$PWD: $*" >> '${commands}'\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
  // The bundle is factory's: made before, outside what is recorded.
  assert.equal(p.options.bundle().ok, true);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  p.options.bundle = () => ({ ok: true });
  try {
    const { digest } = prepared(p);
    const byDigest = approving(p, digest);
    assert.equal(byDigest.ok, true, byDigest.error);
    onGitHub(p, OLD);
    const { ok, error } = retitling(p);
    assert.equal(ok, true, error);
  } finally {
    process.env.PATH = path;
  }
  const lines = readFileSync(commands, "utf8").split("\n").filter(Boolean);
  assert.ok(lines.length > 0);
  assert.deepEqual(lines.filter((line) => line.includes(p.paths.mailbox) || / push /.test(line)), []);
});
