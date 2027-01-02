// Integration test of nbs pr --approve, a prepared plan sent without a terminal (SND-R7, SND-R12), and of the log every
// send leaves (SND-R11), on scratch repos: GitHub stood in for by a local bare `origin`, gh by a stub that records its
// calls, ADR-0015's wrapper by a call to bundleBranches as the current user, factory's uid by the current user's.
// nbs.mjs itself with --approve: pr-batch.integration.mjs, beside its --prepare.
// Prerequisites: git on the PATH. Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkoutPath, instanceFolder, userStatePaths, workspacePaths } from "./layout.mjs";
import { bundleBranches } from "./bundle-wrappers-io.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";
import { runApprove } from "./pr-approve-io.ts";
import { runBatch } from "./pr-batch-io.mjs";
import { runPrepare } from "./pr-prepare-io.ts";
import { runReady } from "./pr-ready-io.ts";
import { planDigest } from "./pr-send-plan.ts";

let scratch;
let config;
let count = 0;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();
const refOf = (gitDir, name) => {
  try {
    return git(scratch, `--git-dir=${gitDir}`, "rev-parse", "--verify", "--quiet", `refs/heads/${name}`);
  } catch {
    return null;
  }
};
const executable = (path, lines) => (writeFileSync(path, ["#!/bin/sh", ...lines, ""].join("\n"), { mode: 0o755 }), path);

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-approve-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: [] };
  // install-host makes it on a real host.
  mkdirSync(instanceFolder(config), { recursive: true });
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** gh stood in for: each call recorded (args and stdin); `pr list` answers from prs.json; `pr create` numbers from 101. */
const ghStub = (tools) => {
  const path = join(tools, "gh");
  const [callsFile, prsFile] = ["calls.jsonl", "prs.json"].map((name) => JSON.stringify(join(tools, name)));
  writeFileSync(
    path,
    `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
const of = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const stdin = args.includes("--body-file") ? fs.readFileSync(0, "utf8") : "";
fs.appendFileSync(${callsFile}, JSON.stringify({ args, stdin }) + "\\n");
if (args[1] === "list") {
  const all = fs.existsSync(${prsFile}) ? JSON.parse(fs.readFileSync(${prsFile}, "utf8")) : [];
  process.stdout.write(JSON.stringify(all.filter((pr) => (of("--state") === "all" || pr.state === of("--state").toUpperCase()) && (!of("--head") || pr.headRefName === of("--head")))));
}
if (args[1] === "create") {
  const made = fs.readFileSync(${callsFile}, "utf8").split("\\n").filter((line) => line.includes('"create"')).length;
  process.stdout.write("https://example.invalid/me/shop/pull/" + (100 + made) + "\\n");
}
`,
    { mode: 0o755 },
  );
  return path;
};
const creates = (p) => {
  const file = join(p.tools, "calls.jsonl");
  if (!existsSync(file)) return [];
  const made = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter(({ args }) => args[1] === "create");
  return made.map(({ args, stdin }) => ({ ...Object.fromEntries(["head", "base", "title"].map((name) => [name, args[args.indexOf(`--${name}`) + 1]])), body: stdin }));
};

/** A project: origin (GitHub) and the checkout cloned from it, with main; the mailbox with main, feat/cart, and feat/menu on it. */
const fresh = () => {
  const project = `p${count++}`;
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  const [origin, tools, seed] = ["origin", "tools", "seed"].map((name) => join(scratch, `${name}-${project}`));
  for (const folder of [tools, paths.userDrop, paths.factoryDrop, seed]) mkdirSync(folder, { recursive: true });
  git(seed, "init", "-q", "-b", "main");
  git(seed, "commit", "-q", "--allow-empty", "-m", "chore: first");
  git(scratch, "clone", "-q", "--bare", seed, origin);
  git(scratch, "clone", "-q", origin, checkout);
  git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  const options = { dryRun: false, bundle: () => bundleBranches(config, project), factoryUid: process.getuid(), gh: ghStub(tools), sync: () => ({ ok: true }) };
  const folder = join(userStatePaths(config, process.env, homedir()).sent, project);
  const p = { project, paths, checkout, origin, tools, seed, options, folder, log: join(folder, "sent.jsonl") };
  commitOn(p, "feat/cart", "feat(cart): add the cart", "main");
  commitOn(p, "feat/menu", "feat(menu): the menu", "feat/cart");
  return p;
};
/** A commit on a branch of the mailbox, made from `from` when given. */
const commitOn = (p, name, subject, from) => {
  git(p.seed, "checkout", "-q", ...(from ? ["-b", name, from] : [name]));
  git(p.seed, "commit", "-q", "--allow-empty", "-m", subject);
  git(p.seed, "push", "-q", p.paths.mailbox, name);
};
const tipOf = (p, name) => refOf(p.paths.mailbox, name);
const prsOnGitHub = (p, prs) => writeFileSync(join(p.tools, "prs.json"), JSON.stringify(prs.map((pr) => ({ state: "OPEN", baseRefName: "main", url: `https://example.invalid/me/shop/pull/${pr.number}`, ...pr }))));
const recordOf = (p, branch, fields = {}) => {
  const path = join(p.paths.state, "checks", `${branch}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ sha: tipOf(p, branch), result: "pass", kind: "full", level: "full", at: new Date(Date.now() - 60_000).toISOString(), log: "", ...fields }));
};
const STACK = ["feat/cart", "feat/menu"];

/** A plan prepared: its digest and its file's path. names null: --ready. */
const prepared = (p, names = STACK) => {
  const said = [];
  const result = runPrepare(config, p.project, names, { ...p.options, say: (line) => said.push(line) });
  assert.equal(result.ok, true, result.error);
  const digest = said.at(-1).replace("digest: ", "");
  return { digest, path: join(p.folder, "plans", `${digest}.json`) };
};
const approving = (p, digest, options = {}) => {
  const said = [];
  const result = runApprove(options.config ?? config, p.project, digest, { ...p.options, say: (line) => said.push(line), ...options });
  return { ...result, said };
};
const sentFile = (p, digest) => join(p.folder, "sent", `${digest}.json`);
const logOf = (p) => (existsSync(p.log) ? readFileSync(p.log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
const onGitHub = (p) => STACK.map((name) => refOf(p.origin, name));
const modeOf = (path) => statSync(path).mode & 0o777;

/** An approval refused: nothing sent, the plan still there, no line in the log. */
const refuses = (p, { digest, path }, words, options) => {
  const refs = () => git(scratch, `--git-dir=${p.origin}`, "for-each-ref");
  const before = refs();
  const { ok, error } = approving(p, digest, options);
  assert.equal(ok, false);
  for (const expected of [words].flat()) assert.match(error, expected);
  assert.equal(refs(), before, "nothing pushed");
  assert.deepEqual(creates(p), [], "no pull request opened");
  assert.equal(existsSync(path), true, "the plan stays");
  assert.equal(existsSync(sentFile(p, digest)), false);
  assert.deepEqual(logOf(p), []);
  return error;
};

test("SND-R7: an approved plan is sent as it was written, bases first, then kept in sent/; a second approval is refused", () => {
  const p = fresh();
  const plan = prepared(p, ["feat/menu", "feat/cart"]);
  const written = JSON.parse(readFileSync(plan.path, "utf8"));
  const { ok, error, said } = approving(p, plan.digest);
  assert.equal(ok, true, error);
  assert.deepEqual(onGitHub(p), written.branches.map(({ tip }) => tip));
  assert.deepEqual(creates(p), written.branches.map(({ branch, base, title, description }) => ({ head: branch, base, title, body: description })));
  assert.deepEqual(creates(p).map(({ head, base }) => [head, base]), [["feat/cart", "main"], ["feat/menu", "feat/cart"]]);
  assert.match(said.join("\n"), /1\. feat\/cart → main: feat\(cart\): add the cart[\s\S]*2\. feat\/menu → feat\/cart/, "what is sent is said");
  assert.ok(said.every((line) => !line.endsWith("?")), "no question");
  assert.equal(existsSync(plan.path), false);
  assert.deepEqual(JSON.parse(readFileSync(sentFile(p, plan.digest), "utf8")), written);
  assert.deepEqual([modeOf(sentFile(p, plan.digest)), modeOf(join(p.folder, "sent"))], [0o600, 0o700]);

  const again = approving(p, plan.digest, { sync: () => assert.fail("no sync for a used plan") });
  assert.equal(again.ok, false);
  assert.match(again.error, /^this plan was used on \d{4}-\d\d-\d\d at \d\d:\d\d UTC: a plan is used once/);
  // Put back by hand, it is still used.
  writeFileSync(plan.path, JSON.stringify(written));
  assert.match(approving(p, plan.digest).error, /used once/);
  assert.equal(creates(p).length, 2);
});

test("SND-R7: an approved plan is refused after a tip moved, naming what to run next", () => {
  const p = fresh();
  const plan = prepared(p);
  const before = tipOf(p, "feat/menu").slice(0, 7);
  commitOn(p, "feat/menu", "fix(menu): more");
  const error = refuses(p, plan, new RegExp(`feat/menu moved since the plan \\(${before} then, ${tipOf(p, "feat/menu").slice(0, 7)} now\\)`));
  assert.match(error, new RegExp(`nbs pr ${p.project} feat/cart feat/menu --prepare`));
});

test("SND-R7, SND-D8: main is synced before the comparison: one that moved refuses the plan", () => {
  const p = fresh();
  const plan = prepared(p);
  const sync = ({ dryRun }) => {
    assert.equal(dryRun, false);
    git(p.seed, "checkout", "-q", "main");
    git(p.seed, "commit", "-q", "--allow-empty", "-m", "chore: merged since");
    git(p.seed, "push", "-q", p.paths.mailbox, "main");
    return { ok: true };
  };
  refuses(p, plan, /main moved since the plan/, { sync });
});

test("SND-R7: a branch merged since, or a base that changed with it, refuses the plan", () => {
  const p = fresh();
  const plan = prepared(p);
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart:main");
  refuses(p, plan, [/main moved/, /feat\/cart is in main now/, /feat\/menu's base/]);
  // Nothing left to send is a refusal too, never a success.
  const q = fresh();
  const alone = prepared(q, ["feat/cart"]);
  git(q.seed, "push", "-q", q.paths.mailbox, "feat/cart:main");
  refuses(q, alone, [/main moved/, /feat\/cart is in main now/]);
});

test("SND-R7: a pull request opened or closed since refuses the plan", () => {
  const p = fresh();
  const plan = prepared(p);
  prsOnGitHub(p, [{ number: 5, headRefName: "feat/cart", headRefOid: refOf(p.origin, "main") }]);
  refuses(p, plan, /#5/);
  const other = prepared(p);
  prsOnGitHub(p, []);
  refuses(p, other, /#5.*no longer open/);
});

test("SND-R7, FLW-R14: a pull request's head moved by the timer is accepted; one the approved commit doesn't hold refuses the plan", () => {
  const p = fresh();
  commitOn(p, "fix/typo", "fix(menu): the typo", "main");
  const before = tipOf(p, "fix/typo");
  commitOn(p, "fix/typo", "test(menu): more");
  commitOn(p, "fix/typo", "test(menu): still more");
  const pr = { number: 5, headRefName: "fix/typo" };
  prsOnGitHub(p, [{ ...pr, headRefOid: before }]);
  const plan = prepared(p, ["fix/typo"]);
  git(p.checkout, "fetch", "-q", p.paths.mailbox, "fix/typo");
  git(p.checkout, "commit", "-q", "--allow-empty", "-m", "made elsewhere");
  prsOnGitHub(p, [{ ...pr, headRefOid: git(p.checkout, "rev-parse", "HEAD") }]);
  refuses(p, plan, /fix\/typo's pull request #5/);

  prsOnGitHub(p, [{ ...pr, headRefOid: git(p.seed, "rev-parse", "fix/typo~1") }]);
  const { ok, error } = approving(p, plan.digest);
  assert.equal(ok, true, error);
  assert.equal(refOf(p.origin, "fix/typo"), tipOf(p, "fix/typo"));
  assert.equal(creates(p).length, 0, "its pull request is open");
  assert.deepEqual(logOf(p).map(({ branches }) => branches[0].pullRequest), [5]);
});

test("SND-R7, SND-R1: every check is made again before anything is sent: a branch checked out since, a base's pull request closed since", () => {
  const p = fresh();
  const plan = prepared(p);
  git(p.checkout, "fetch", "-q", p.paths.mailbox, "feat/menu:feat/menu");
  git(p.checkout, "checkout", "-q", "feat/menu");
  refuses(p, plan, /feat\/menu is checked out in /);
  git(p.checkout, "checkout", "-q", "main");

  prsOnGitHub(p, [{ number: 5, headRefName: "feat/cart", headRefOid: tipOf(p, "feat/cart") }]);
  const onBase = prepared(p, ["feat/menu"]);
  prsOnGitHub(p, []);
  refuses(p, onBase, /feat\/cart/);
});

test("SND-R7: a warning the plan didn't show refuses it: checks that failed since, new work in the VM; a full pass since doesn't", () => {
  const p = fresh();
  recordOf(p, "feat/cart");
  const plan = prepared(p);
  recordOf(p, "feat/cart", { result: "fail" });
  mkdirSync(join(p.paths.state, "tasks"), { recursive: true });
  writeFileSync(join(p.paths.state, "tasks", "menu.json"), JSON.stringify({ id: "menu", branch: "feat/menu", state: "running", attempts: [] }));
  refuses(p, plan, [/feat\/cart.*failed/, /feat\/menu.*an attempt is running/]);
  rmSync(join(p.paths.state, "tasks"), { recursive: true });
  for (const name of STACK) recordOf(p, name);
  const { ok, error } = approving(p, plan.digest);
  assert.equal(ok, true, error);
});

test("SND-R7: no plan of that digest, a link, a file too big, one edited by hand or too old: refused before any sync", () => {
  const p = fresh();
  const untouched = { sync: () => assert.fail("no sync"), bundle: () => assert.fail("no bundle is asked") };
  const none = "0".repeat(64);
  const missing = new RegExp(`^no plan ${none} for ${p.project}: run nbs pr ${p.project} .*--prepare`);
  assert.match(approving(p, none, untouched).error, missing);
  const plan = prepared(p);
  assert.match(approving(fresh(), plan.digest, untouched).error, /^no plan /, "another project's");
  const aside = join(p.tools, "plan.json");
  renameSync(plan.path, aside);
  symlinkSync(aside, plan.path);
  refuses(p, plan, /can't be read/, untouched);
  rmSync(plan.path);
  renameSync(aside, plan.path);

  const written = JSON.parse(readFileSync(plan.path, "utf8"));
  const old = { ...written, at: new Date(Date.now() - 40.5 * 60_000).toISOString() };
  const oldPlan = { digest: planDigest(old), path: join(p.folder, "plans", `${planDigest(old)}.json`) };
  writeFileSync(oldPlan.path, JSON.stringify(old));
  refuses(p, oldPlan, /^the plan is 41 min old \(30 at most\): nothing was sent; prepare it again/, untouched);

  writeFileSync(plan.path, JSON.stringify({ ...written, project: p.project, main: tipOf(p, "feat/cart") }));
  refuses(p, plan, /^the plan's content does not give its digest: nothing was sent/, untouched);
  writeFileSync(plan.path, Buffer.alloc(33 * 1024 * 1024, " "));
  refuses(p, plan, /can't be read/, untouched);
});

test("SND-R7: of two approvals of one plan at once, only one sends", () => {
  const p = fresh();
  const plan = prepared(p);
  let other;
  // The second run does all its work while the first, its plan already read, syncs main.
  const first = approving(p, plan.digest, { sync: () => ((other = approving(p, plan.digest)), { ok: true }) });
  assert.equal(other.ok, true, other.error);
  assert.equal(first.ok, false);
  assert.match(first.error, /used once/);
  assert.equal(creates(p).length, 2);
  assert.equal(logOf(p).length, 1);
});

/** GitHub's `name` holds a commit of someone else's: its push is refused. */
const divergeOnGitHub = (p, name) => {
  const other = join(scratch, `other-${p.project}`);
  git(scratch, "clone", "-q", p.origin, other);
  git(other, "checkout", "-q", "-b", name);
  git(other, "commit", "-q", "--allow-empty", "-m", "someone else");
  git(other, "push", "-q", "origin", name);
};

test("SND-R7, SND-R11: a failure half-way says what was sent, what was not and what to run; the plan is used, the log says partial", () => {
  const p = fresh();
  commitOn(p, "fix/typo", "fix(menu): the typo", "main");
  const plan = prepared(p, [...STACK, "fix/typo"]);
  divergeOnGitHub(p, "feat/menu");
  const { ok, error } = approving(p, plan.digest);
  assert.equal(ok, false);
  assert.match(error, /feat\/menu: the push to GitHub failed/);
  assert.match(error, /\bsent: feat\/cart\b/);
  assert.match(error, /not sent: feat\/menu, fix\/typo/);
  assert.match(error, new RegExp(`nbs pr ${p.project} feat/menu fix/typo --prepare`));
  assert.equal(refOf(p.origin, "fix/typo"), null);
  assert.deepEqual(logOf(p).map(({ result, branches }) => [result, branches]), [["partial", [{ branch: "feat/cart", tip: tipOf(p, "feat/cart"), base: "main", pullRequest: 101 }]]]);
  assert.equal(existsSync(sentFile(p, plan.digest)), true);
  assert.match(approving(p, plan.digest).error, /used once/);
});

test("SND-R7, SND-R11: a branch pushed whose pull request can't be opened is said so, and is in the log without one", () => {
  const p = fresh();
  const plan = prepared(p);
  writeFileSync(p.options.gh, readFileSync(p.options.gh, "utf8").replace('if (args[1] === "create") {', 'if (args[1] === "create") process.exit(1);\nif (args[1] === "create") {'));
  const { ok, error } = approving(p, plan.digest);
  assert.equal(ok, false);
  assert.match(error, /feat\/cart: gh pr create failed/);
  assert.match(error, /pushed without its pull request: feat\/cart/);
  assert.match(error, new RegExp(`nbs pr ${p.project} feat/cart feat/menu --prepare`));
  assert.deepEqual(logOf(p).map(({ result, branches }) => [result, branches.map(({ branch, pullRequest }) => [branch, pullRequest])]), [["partial", [["feat/cart", null]]]]);
});

/** A hook of the checkout's that runs these shell lines as a push starts. */
const onPush = (p, lines) => executable(join(p.checkout, ".git", "hooks", "pre-push"), lines);

test("SND-R7: a pull request the approval said is open, closed meanwhile, is a failure and none is created, by a digest or on the terminal", () => {
  for (const byDigest of [true, false]) {
    const p = fresh();
    prsOnGitHub(p, [{ number: 5, headRefName: "feat/cart", headRefOid: refOf(p.origin, "main") }]);
    const { digest } = prepared(p, ["feat/cart"]);
    onPush(p, [`echo "$GIT_TERMINAL_PROMPT" > '${join(p.tools, "prompt")}'`, `echo '[]' > '${join(p.tools, "prs.json")}'`]);
    const { ok, error } = byDigest ? approving(p, digest) : runBatch(config, p.project, ["feat/cart"], { ...p.options, say: () => {}, confirm: () => true });
    assert.equal(ok, false);
    assert.equal(readFileSync(join(p.tools, "prompt"), "utf8"), byDigest ? "0\n" : "\n", "only the terminal form lets git ask");
    assert.match(error, /pull request #5 is no longer open/);
    assert.deepEqual(creates(p), []);
    assert.deepEqual(logOf(p).map(({ result, approved }) => [result, approved]), [["partial", byDigest ? digest : "terminal"]]);
  }
});

test("SND-R7: with an origin pushed to another address than the project's repository, nothing is pushed", () => {
  const p = fresh();
  const plan = prepared(p);
  const declared = { ...config, projects: [{ name: p.project, owner: "me", repo: "shop" }] };
  git(p.checkout, "config", "remote.origin.url", "https://github.com/me/shop.git");
  git(p.checkout, "config", "remote.origin.pushurl", p.origin);
  // GitHub's list names the owner's pull requests only: none here.
  const { ok, error } = approving(p, plan.digest, { config: declared });
  assert.equal(ok, false);
  assert.match(error, /pushes to .*not github\.com\/me\/shop/);
  assert.deepEqual([onGitHub(p), creates(p)], [[null, null], []]);
  assert.deepEqual(logOf(p).map(({ result, branches }) => [result, branches]), [["failed", []]]);
});

test("SND-R7, SND-Q11: an approval never lets git ask, gives each network command 10 minutes, and reads under the lock", () => {
  const p = fresh();
  const plan = prepared(p);
  onPush(p, [`echo "$GIT_TERMINAL_PROMPT,$GIT_ASKPASS,$SSH_ASKPASS_REQUIRE" >> '${join(p.tools, "push-env")}'`]);
  const limits = [];
  const real = childProcess.spawnSync;
  childProcess.spawnSync = (command, args, options) => {
    if (command === p.options.gh || args.includes("push")) limits.push(options.timeout);
    return real(command, args, options);
  };
  syncBuiltinESMExports();
  const lock = join(p.paths.userDrop, "sync.lock");
  const locked = [];
  try {
    assert.equal(approving(p, plan.digest, { bundle: () => (locked.push(existsSync(lock)), p.options.bundle()) }).ok, true);
  } finally {
    childProcess.spawnSync = real;
    syncBuiltinESMExports();
  }
  assert.ok(limits.length >= 8, "two pushes, and gh before and after them");
  assert.deepEqual([...new Set(limits)], [600_000]);
  assert.equal(readFileSync(join(p.tools, "push-env"), "utf8"), "0,,never\n0,,never\n");
  assert.deepEqual([locked, existsSync(lock)], [[true], false]);
});

test("SND-R7: a push that never ends is, at the time limit, a failure that says so", () => {
  const p = fresh();
  const plan = prepared(p, ["feat/cart"]);
  onPush(p, ["exec sleep 20"]);
  const { ok, error } = approving(p, plan.digest, { timeoutMs: 3000 });
  assert.equal(ok, false);
  assert.match(error, /feat\/cart: the push to GitHub failed.*no answer in 3 s/);
  assert.deepEqual(logOf(p).map(({ result }) => result), ["failed"]);
});

test("SND-R7: what concerns the whole run stops the approval, the plan kept", () => {
  const p = fresh();
  const plan = prepared(p);
  refuses(p, plan, /^main has diverged \(nothing was pushed\)$/, { sync: () => ({ ok: false, error: "main has diverged" }), bundle: () => assert.fail("no bundle is asked") });
  refuses(p, plan, /^factory's bundle: no$/, { bundle: () => ({ ok: false, error: "no" }) });
  const lock = join(p.paths.userDrop, "sync.lock");
  assert.equal(takeLock(lock, "nbs: the timer's pass", new Date()).ok, true);
  refuses(p, plan, /nbs: the timer's pass, pid/);
  releaseLock(lock);
  writeFileSync(join(p.folder, "sent"), "not a folder");
  const { ok, error } = approving(p, plan.digest);
  assert.equal(ok, false);
  assert.match(error, /can't be moved to .*nothing was sent/);
  assert.deepEqual([onGitHub(p), existsSync(plan.path)], [[null, null], true]);
  const elsewhere = { ...config, root: join(scratch, "bare-root") };
  assert.match(approving(p, plan.digest, { config: elsewhere }).error, /nbs-instance is missing: run install-host first/);
});

test("SND-R7, PRM-R9: the dry run compares and says what would be sent; it syncs, moves, pushes and logs nothing", () => {
  const p = fresh();
  const plan = prepared(p);
  const synced = [];
  const dry = { dryRun: true, sync: (options) => (synced.push(options.dryRun), { ok: true }) };
  const { ok, error, said } = approving(p, plan.digest, dry);
  assert.equal(ok, true, error);
  assert.deepEqual(synced, [true]);
  assert.match(said.join("\n"), /1\. feat\/cart → main/);
  assert.deepEqual([onGitHub(p), creates(p), existsSync(plan.path), readdirSync(p.folder)], [[null, null], [], true, ["plans"]]);
  commitOn(p, "feat/menu", "fix(menu): more");
  refuses(p, plan, /feat\/menu moved/, dry);
});

test("SND-R7: a plan of --ready is approved the same way", () => {
  const p = fresh();
  commitOn(p, "fix/typo", "fix(menu): the typo", "main");
  for (const name of STACK) recordOf(p, name);
  const plan = prepared(p, null);
  const { ok, error } = approving(p, plan.digest);
  assert.equal(ok, true, error);
  assert.deepEqual(creates(p).map(({ head }) => head), STACK);
});

/** feat/dish on feat/menu, whose open pull request holds its tip, on feat/cart, which has none; a plan of --ready made. */
const planOverSent = (p, { above = [] } = {}) => {
  commitOn(p, "feat/dish", "feat(dish): the dish", refOf(join(p.seed, ".git"), "feat/dish") ? undefined : "feat/menu");
  for (const [name, from] of above) commitOn(p, name, `feat(${name.split("/")[1]}): more`, from);
  prsOnGitHub(p, [{ number: 7, headRefName: "feat/menu", headRefOid: tipOf(p, "feat/menu"), baseRefName: "feat/cart" }]);
  for (const name of ["feat/dish", ...above.map(([added]) => added)]) recordOf(p, name);
  return prepared(p, null);
};

test("SND-R7, SND-R5: a plan of --ready on a base in an open pull request is sent, whatever is under that base", () => {
  const p = fresh();
  const plan = planOverSent(p, { above: [["feat/wine", "feat/dish"]] });
  const { ok, error } = approving(p, plan.digest);
  assert.equal(ok, true, error);
  assert.deepEqual(creates(p).map(({ head, base }) => [head, base]), [["feat/dish", "feat/menu"], ["feat/wine", "feat/dish"]]);

  // Under it, one whose open pull request lacks its last commits.
  const q = fresh();
  commitOn(q, "feat/dish", "feat(dish): the dish", "feat/menu");
  prsOnGitHub(q, [
    { number: 6, headRefName: "feat/cart", headRefOid: git(q.seed, "rev-parse", "main") },
    { number: 7, headRefName: "feat/menu", headRefOid: tipOf(q, "feat/menu"), baseRefName: "feat/cart" },
  ]);
  recordOf(q, "feat/dish");
  const lagging = approving(q, prepared(q, null).digest);
  assert.equal(lagging.ok, true, lagging.error);

  // The base's pull request got a commit made on the host since the plan: it still holds the base's tip.
  const ahead = fresh();
  const { digest } = planOverSent(ahead);
  git(ahead.checkout, "fetch", "-q", ahead.paths.mailbox, "feat/menu");
  git(ahead.checkout, "checkout", "-q", "--detach", "FETCH_HEAD");
  git(ahead.checkout, "commit", "-q", "--allow-empty", "-m", "ci: made on the host");
  prsOnGitHub(ahead, [{ number: 7, headRefName: "feat/menu", headRefOid: git(ahead.checkout, "rev-parse", "HEAD"), baseRefName: "feat/cart" }]);
  const accepted = approving(ahead, digest);
  assert.equal(accepted.ok, true, accepted.error);
});

test("SND-R7, PRM-D21: what is under a shown base is passed over only while its pull request holds its tip; a send of named branches never does", () => {
  const without = /feat\/dish is built on feat\/cart, not in the batch and with no open PR/;
  // The base moved up inside the branch's own history: its pull request lacks that commit.
  const moved = fresh();
  git(moved.seed, "checkout", "-q", "feat/menu");
  git(moved.seed, "commit", "-q", "--allow-empty", "-m", "fix(menu): later");
  const plan = planOverSent(moved);
  git(moved.seed, "push", "-q", moved.paths.mailbox, "feat/menu");
  refuses(moved, plan, [without, /feat\/menu has commits its open PR #7 lacks/]);

  // A branch without a pull request at the base's own commit, or between the base and the branch.
  for (const commit of ["feat/menu", "feat/dish~1"]) {
    const between = fresh();
    git(between.seed, "checkout", "-q", "-b", "feat/dish", "feat/menu");
    git(between.seed, "commit", "-q", "--allow-empty", "-m", "test(dish): first");
    git(between.seed, "checkout", "-q", "main");
    const known = planOverSent(between);
    git(between.seed, "push", "-q", between.paths.mailbox, `${commit}:refs/heads/feat/new`);
    refuses(between, known, /feat\/dish is built on feat\/new, not in the batch/);
  }

  // The pull request on GitHub and the mailbox's base each hold commits the other lacks.
  const diverged = fresh();
  const old = planOverSent(diverged);
  git(diverged.checkout, "fetch", "-q", diverged.paths.mailbox, "feat/cart");
  git(diverged.checkout, "checkout", "-q", "--detach", "FETCH_HEAD");
  git(diverged.checkout, "commit", "-q", "--allow-empty", "-m", "ci: made on the host");
  prsOnGitHub(diverged, [{ number: 7, headRefName: "feat/menu", headRefOid: git(diverged.checkout, "rev-parse", "HEAD"), baseRefName: "feat/cart" }]);
  refuses(diverged, old, [without, /feat\/menu's open PR #7 and the mailbox's feat\/menu each hold commits the other lacks/]);

  // A shown base that is above the judged branch, not under it, excuses nothing.
  const above = fresh();
  recordOf(above, "feat/cart");
  const both = planOverSent(above);
  git(above.seed, "push", "-q", above.paths.mailbox, "feat/cart:refs/heads/feat/new");
  refuses(above, both, /feat\/cart is built on feat\/new, not in the batch/);

  const named = fresh();
  planOverSent(named);
  const { ok, error } = runBatch(config, named.project, ["feat/dish"], { ...named.options, say: () => {}, confirm: () => true });
  assert.equal(ok, false);
  assert.match(error, without);
});

// SND-R11: the log of what was sent and how it was approved.

test("SND-R11: a send on the terminal, one of --ready and one by a digest each add one line, private, and the file only grows", () => {
  const p = fresh();
  commitOn(p, "fix/typo", "fix(menu): the typo", "main");
  const answered = (answer) => ({ ...p.options, say: () => {}, confirm: () => answer });
  const sent = (name, pullRequest, base = "main") => ({ branch: name, tip: tipOf(p, name), base, pullRequest });
  const expected = [];
  let before = "";
  const added = (approved, branches) => {
    expected.push({ kind: "send", project: p.project, approved, branches, result: "sent" });
    const text = readFileSync(p.log, "utf8");
    assert.ok(text.startsWith(before) && text.endsWith("\n"), "the file only grows");
    before = text;
    const lines = logOf(p);
    assert.deepEqual(lines.map(({ at, ...rest }) => rest), expected);
    assert.ok(Math.abs(Date.now() - Date.parse(lines.at(-1).at)) < 60_000 && lines.at(-1).at.endsWith("Z"));
  };
  assert.equal(runBatch(config, p.project, ["fix/typo"], answered(true)).ok, true);
  added("terminal", [sent("fix/typo", 101)]);
  assert.equal(modeOf(p.log), 0o600);
  recordOf(p, "feat/cart");
  assert.equal(runReady(config, p.project, answered(true)).ok, true);
  added("terminal", [sent("feat/cart", 102)]);
  prsOnGitHub(p, [{ number: 102, headRefName: "feat/cart", headRefOid: tipOf(p, "feat/cart") }]);
  const { digest } = prepared(p, ["feat/menu"]);
  assert.equal(approving(p, digest).ok, true);
  added(digest, [sent("feat/menu", 103, "feat/cart")]);
});

test("SND-R11: a run that sends nothing adds no line: declined, a dry run, a --prepare", () => {
  const p = fresh();
  prepared(p);
  for (const options of [{ confirm: () => false }, { dryRun: true }]) runBatch(config, p.project, STACK, { ...p.options, say: () => {}, ...options });
  assert.equal(existsSync(p.log), false);
});

test("SND-R11: a line that can't be written is said, and the send stands", () => {
  for (const unwritable of [(p) => mkdirSync(p.log), (p) => symlinkSync(join(p.tools, "elsewhere"), p.log)]) {
    const p = fresh();
    const { digest } = prepared(p, ["feat/cart"]);
    unwritable(p);
    const { ok, error, said } = approving(p, digest);
    assert.equal(ok, true, error);
    assert.match(said.join("\n"), /sent\.jsonl.*can't be written/);
    assert.equal(refOf(p.origin, "feat/cart"), tipOf(p, "feat/cart"));
    assert.equal(existsSync(join(p.tools, "elsewhere")), false, "a link isn't followed");
    // Without its line, a used plan is refused without a date.
    assert.match(approving(p, digest).error, /^this plan was used: a plan is used once/);
  }
});

test("SND-R11: after a line cut short, the next send still has a line of its own, and what was there is kept", () => {
  const p = fresh();
  const { digest } = prepared(p, ["feat/cart"]);
  const cut = '{"at":"2026-12-24T10:04:00.000Z","kind":"se';
  writeFileSync(p.log, cut, { mode: 0o600 });
  const { ok, error } = approving(p, digest);
  assert.equal(ok, true, error);
  const lines = readFileSync(p.log, "utf8").split("\n");
  assert.deepEqual([lines.length, lines[0], lines[2]], [3, cut, ""]);
  const { approved, result } = JSON.parse(lines[1]);
  assert.deepEqual([approved, result], [digest, "sent"]);
  assert.match(approving(p, digest).error, /^this plan was used on \d{4}-\d\d-\d\d at /);
});

test("SND-R11: without the instance folder a send on the terminal still goes; the log is said missing, and no folder is made", () => {
  const p = fresh();
  const folder = instanceFolder(config);
  const said = [];
  renameSync(folder, `${folder}.away`);
  try {
    const result = runBatch(config, p.project, ["feat/cart"], { ...p.options, say: (line) => said.push(line), confirm: () => true });
    assert.equal(result.ok, true, result.error);
    assert.equal(existsSync(folder), false);
  } finally {
    renameSync(`${folder}.away`, folder);
  }
  assert.match(said.join("\n"), /sent\.jsonl.*can't be written.*nbs-instance is missing/);
});

test("SND-R12, ADR-0015: no git command of --approve names the mailbox", () => {
  const p = fresh();
  const { digest } = prepared(p);
  const bin = join(p.tools, "bin");
  const commands = join(p.tools, "git-commands");
  mkdirSync(bin);
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  executable(join(bin, "git"), [`echo "$PWD: $*" >> '${commands}'`, `exec '${realGit}' "$@"`]);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    assert.equal(approving(p, digest).ok, true);
  } finally {
    process.env.PATH = path;
  }
  const lines = readFileSync(commands, "utf8").split("\n");
  assert.ok(lines.some((line) => / push /.test(line)), "the commands are recorded");
  assert.deepEqual(lines.filter((line) => line.includes(p.paths.mailbox)), []);
});
