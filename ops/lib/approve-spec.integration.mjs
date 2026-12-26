// Integration (REV-R6, REV-D16): nbs director approve-spec on a scratch mailbox, with ADR-0015's wrapper stood in for
// by bundleBranches as the current user, and the VM by its script run by bash on a scratch director folder.
// Prerequisites: git, bash, base64. Run: node --test ops/lib/approve-spec.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runApproveSpec } from "./approve-spec-io.ts";
import { bundleBranches } from "./bundle-wrappers-io.mjs";
import { directorFolder } from "./director-goals.mjs";
import { workspacePaths } from "./layout.mjs";

const PAY = "docs/specs/PAY-payments.md";
let scratch;
let config;
let count = 0;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-approve-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 32 }, (_, i) => ({ name: `p${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A project: its mailbox with main and one branch holding `files`; its director's folder; the answers of its VM. */
const fresh = ({ branch = "docs/pay-spec", files = { [PAY]: "Status: draft\n" }, domain = { domainState: "running" }, answer = true, approvedSpecs, director = true } = {}) => {
  const project = { name: `p${count++}` };
  const paths = workspacePaths(config, project.name);
  for (const folder of [paths.userDrop, paths.factoryDrop]) mkdirSync(folder, { recursive: true });
  const seed = join(scratch, `seed-${project.name}`);
  const home = join(scratch, `home-${project.name}`);
  const folder = join(home, "director", project.name);
  mkdirSync(seed);
  mkdirSync(director ? folder : home, { recursive: true });
  const commit = (changed, message) => {
    for (const [path, text] of Object.entries(changed)) {
      mkdirSync(dirname(join(seed, path)), { recursive: true });
      writeFileSync(join(seed, path), text);
    }
    git(seed, "add", "-A");
    git(seed, "commit", "-q", "--allow-empty", "-m", message);
  };
  git(seed, "init", "-q", "-b", "main");
  commit({ "README.md": "shop\n", "docs/specs/CART-cart.md": "Status: draft\n" }, "chore: first");
  git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  git(seed, "checkout", "-q", "-b", branch);
  commit(files, "docs(pay): spec");
  git(seed, "push", "-q", paths.mailbox, branch);
  const list = join(folder, "approved-specs");
  if (approvedSpecs !== undefined) writeFileSync(list, approvedSpecs);
  const said = [];
  const complained = [];
  const asked = [];
  const scripts = [];
  const vm = {
    observeDomain: () => domain,
    vmAccess: () => ({ address: "192.0.2.1", knownHostsFile: "/dev/null" }),
    runInVm: (_access, script) => {
      scripts.push(script);
      const result = spawnSync("bash", ["-lic", script.replaceAll(directorFolder(project.name), folder)], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home } });
      return { ok: result.status === 0, stdout: result.stdout, stderr: result.stderr, status: result.status, ...(result.status === 0 ? {} : { error: result.stderr.trim() || `exit ${result.status}` }) };
    },
  };
  const options = {
    dryRun: false,
    bundle: () => bundleBranches(config, project.name),
    factoryUid: process.getuid(),
    confirm: (lines) => {
      asked.push(lines);
      return answer;
    },
    vm,
    say: (line) => said.push(line),
    complain: (line) => complained.push(line),
  };
  const run = (more = {}) => runApproveSpec(config, project, branch, { ...options, ...more });
  const blobOf = (path) => git(seed, "rev-parse", `${branch}:${path}`);
  return { project, paths, seed, branch, folder, home, list, said, complained, asked, scripts, vm, commit, run, blobOf };
};
const written = (p) => (existsSync(p.list) ? readFileSync(p.list, "utf8") : null);

test("REV-R6: each spec the branch adds or changes is written with its blob at the branch's tip, after one question", () => {
  const p = fresh({ files: { [PAY]: "Status: draft\nfirst\n", "docs/specs/CART-cart.md": "Status: draft\nmore\n", "docs/todo.md": "x\n" } });
  p.commit({ [PAY]: "Status: draft\nsecond\n" }, "docs(pay): second version");
  git(p.seed, "push", "-q", p.paths.mailbox, p.branch);
  assert.equal(p.run(), 0, p.complained.join("\n"));
  assert.equal(written(p), `${p.blobOf("docs/specs/CART-cart.md")} docs/specs/CART-cart.md\n${p.blobOf(PAY)} ${PAY}\n`);
  assert.equal(statSync(p.list).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(p.folder), ["approved-specs"], "nothing else left in the folder");
  assert.equal(p.asked.length, 1);
  assert.equal(p.scripts.length, 1);
  assert.ok(p.asked[0].some((line) => line.includes(`${p.blobOf(PAY)} ${PAY}`)));
});

test("REV-R6: no git process of the owner runs in the mailbox: there only while factory bundles it, the approval is still written", () => {
  const p = fresh();
  const away = `${p.paths.mailbox}.away`;
  renameSync(p.paths.mailbox, away);
  const bundle = () => {
    renameSync(away, p.paths.mailbox);
    try {
      return bundleBranches(config, p.project.name);
    } finally {
      renameSync(p.paths.mailbox, away);
    }
  };
  assert.equal(p.run({ bundle }), 0, p.complained.join("\n"));
  assert.equal(written(p), `${p.blobOf(PAY)} ${PAY}\n`);
});

test("REV-R6: a line already there is not written twice; a new version is added below, the earlier lines kept", () => {
  const p = fresh({ approvedSpecs: `${"e".repeat(40)} docs/specs/OLD-old.md` }); // no line break at its end
  assert.equal(p.run(), 0, p.complained.join("\n"));
  const first = `${"e".repeat(40)} docs/specs/OLD-old.md\n${p.blobOf(PAY)} ${PAY}\n`;
  assert.equal(written(p), first);
  assert.equal(p.run(), 0);
  assert.equal(written(p), first);
  assert.match(p.said.at(-1), /already there/);
  p.commit({ [PAY]: "Status: draft\nchanged\n" }, "docs(pay): change");
  git(p.seed, "push", "-q", p.paths.mailbox, p.branch);
  assert.equal(p.run(), 0);
  assert.equal(written(p), `${first}${p.blobOf(PAY)} ${PAY}\n`);
});

test("REV-R6: the dry run prints the lines, asks nothing and writes nothing", () => {
  const p = fresh();
  assert.equal(p.run({ dryRun: true }), 0, p.complained.join("\n"));
  assert.ok(p.said.join("\n").includes(`${p.blobOf(PAY)} ${PAY}`));
  assert.deepEqual([p.asked, p.scripts, written(p)], [[], [], null]);
});

test("REV-R6: an answer that isn't yes writes nothing", () => {
  const p = fresh({ answer: false });
  assert.equal(p.run(), 1);
  assert.match(p.complained[0], /not approved: nothing written/);
  assert.deepEqual([p.scripts, written(p)], [[], null]);
});

test("REV-R6: refused, nothing asked nor written: a path outside docs/, one moved out of or into docs/, no spec, a branch the mailbox lacks", () => {
  const outside = fresh({ branch: "feat/pay", files: { [PAY]: "Status: draft\n", "src/pay.js": "x\n" } });
  const moved = fresh({ files: { [PAY]: "Status: draft\n" } });
  git(moved.seed, "mv", "README.md", "docs/README.md");
  moved.commit({}, "docs: move the readme");
  git(moved.seed, "push", "-q", moved.paths.mailbox, moved.branch);
  const none = fresh({ files: { "docs/todo.md": "x\n" } });
  for (const [p, why] of [[outside, /src\/pay\.js, outside docs\//], [moved, /README\.md, outside docs\//], [none, /no spec/]]) {
    assert.equal(p.run(), 1);
    assert.match(p.complained[0], why);
    assert.deepEqual([p.asked, p.scripts, written(p)], [[], [], null]);
  }
  const absent = fresh();
  git(absent.paths.mailbox, "update-ref", "-d", "refs/heads/docs/pay-spec");
  assert.equal(absent.run(), 1);
  assert.match(absent.complained[0], /the mailbox has no branch docs\/pay-spec/);
});

test("REV-R6: a branch behind main is compared from where it left main: main's own changes are not the branch's", () => {
  const p = fresh();
  git(p.seed, "checkout", "-q", "main");
  p.commit({ "src/other.js": "x\n" }, "feat: other");
  git(p.seed, "push", "-q", p.paths.mailbox, "main");
  assert.equal(p.run(), 0, p.complained.join("\n"));
  assert.equal(written(p), `${p.blobOf(PAY)} ${PAY}\n`);
});

test("REV-R6: a VM that is down is refused before factory's bundle is asked for, in a dry run too", () => {
  for (const dryRun of [false, true]) {
    const p = fresh({ domain: { domainState: "shut off" } });
    const bundle = () => assert.fail("the bundle was asked for");
    assert.equal(p.run({ dryRun, bundle }), 1);
    assert.match(p.complained[0], /is not running: start it first \(nbs start p\d+\)/);
    assert.deepEqual([p.asked, p.scripts], [[], []]);
  }
});

test("REV-R6: a VM without the director's folder is refused, and the folder isn't made", () => {
  const p = fresh({ director: false });
  assert.equal(p.run(), 1);
  assert.match(p.complained[0], /no director's folder/);
  assert.equal(existsSync(p.folder), false);
});

test("REV-R6: dotfiles that set -e or noclobber and define printf or grep change nothing", () => {
  const p = fresh({ approvedSpecs: "" });
  writeFileSync(join(p.home, ".bash_profile"), "set -e\nset -o noclobber\nprintf() { echo hijacked; }\ngrep() { return 0; }\nalias tail='echo hijacked'\n");
  assert.equal(p.run(), 0, p.complained.join("\n"));
  assert.equal(written(p), `${p.blobOf(PAY)} ${PAY}\n`);
});

test("REV-R6: only the whole line counts as already there", () => {
  const p = fresh();
  const line = `${p.blobOf(PAY)} ${PAY}`;
  const before = `# ${line}\n${line}.old\n`;
  writeFileSync(p.list, before);
  assert.equal(p.run(), 0, p.complained.join("\n"));
  assert.equal(written(p), `${before}${line}\n`);
});

test("REV-R6: a path from the mailbox never reaches the terminal raw", () => {
  const RAW = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u202e]/;
  const spec = fresh({ files: { "docs/specs/PAY-\u202e\x1b[2K.md": "Status: draft\n" } });
  spec.run({ dryRun: true });
  spec.run();
  const outside = fresh({ files: { [PAY]: "x\n", "src/\x1b[2K\napproved.js": "x\n" } });
  assert.equal(outside.run(), 1);
  assert.doesNotMatch(outside.complained.join(""), /\n/, "one line, whatever the path holds");
  // Accepted, unlike the name above: shown in the dry run and in the question.
  const accepted = fresh({ files: { "docs/specs/PAY-\u202e.md": "Status: draft\n" } });
  assert.equal(accepted.run({ dryRun: true }), 0, accepted.complained.join("\n"));
  assert.equal(accepted.run(), 0, accepted.complained.join("\n"));
  assert.match(accepted.said.join("\n"), /PAY-\\u202e\.md/);
  assert.match(accepted.asked.flat().join("\n"), /PAY-\\u202e\.md/);
  assert.ok(spec.asked.length + spec.complained.length > 0);
  for (const line of [...spec.asked.flat(), ...spec.said, ...spec.complained, ...outside.complained, ...accepted.said, ...accepted.asked.flat()]) assert.doesNotMatch(line, RAW);
});

test("REV-R6: a VM that can't be read or reached, or a bundle refused, is said with its cause; nothing asked nor written", () => {
  const unread = fresh({ domain: { domainState: null, domainError: "libvirt did not answer" } });
  const unreachable = fresh();
  const noBundle = fresh();
  for (const [p, more, why] of [
    [unread, {}, /libvirt did not answer/],
    [unreachable, { vm: { ...unreachable.vm, vmAccess: () => ({ error: "no IPv4 address yet" }) } }, /no IPv4 address yet/],
    [noBundle, { bundle: () => ({ ok: false, error: "the wrapper exited with 1" }) }, /the wrapper exited with 1/],
  ]) {
    assert.equal(p.run(more), 1);
    assert.match(p.complained.join("\n"), why);
    assert.deepEqual([p.asked, p.scripts, written(p)], [[], [], null]);
  }
});

test("REV-R6: a write that fails is never said as done, nor taken for a missing folder", () => {
  const unwritable = fresh();
  mkdirSync(unwritable.list);
  assert.equal(unwritable.run(), 1);
  const dropped = fresh();
  const vm = { ...dropped.vm, runInVm: () => ({ ok: false, stdout: "", stderr: "", status: 255, error: "Connection closed" }) };
  assert.equal(dropped.run({ vm }), 1);
  assert.match(dropped.complained.join("\n"), /Connection closed/);
  assert.doesNotMatch(dropped.complained.join("\n"), /nothing written/);
  for (const p of [unwritable, dropped]) {
    assert.ok(p.complained.length > 0);
    assert.doesNotMatch(p.complained.join("\n"), /no director's folder/);
    assert.doesNotMatch(p.said.join("\n"), /added|already there/);
  }
});

test("REV-R6: dotfiles that end the shell before the script, or hide its tools, never pass for an approval", () => {
  for (const [profile, why] of [["exit 0\n", /its script didn't reach its end/], ["PATH=/nowhere\n", /failed/]]) {
    const p = fresh();
    writeFileSync(join(p.home, ".bash_profile"), profile);
    assert.equal(p.run(), 1, profile);
    assert.match(p.complained.join("\n"), why);
    assert.deepEqual([p.said, written(p)], [[], null], profile);
  }
});

test("REV-R6: a dotfile's greeting without a line break doesn't hide what the script says", () => {
  const p = fresh();
  writeFileSync(join(p.home, ".bash_profile"), "printf 'welcome'\n");
  assert.equal(p.run(), 0, p.complained.join("\n"));
  assert.match(p.said.at(-1), /1 line added/);
});
