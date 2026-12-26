// Integration (CUT-R11): `nbs-director check <folder>` on scratch folders, run through the launcher in a scratch home
// without a director's folder or a running loop.
// Prerequisite: node, bash. Run: node --test skills/director/director-check.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { VM_LAYER } from "../../ops/lib/base-image-content.mjs";

const repo = new URL("../../", import.meta.url).pathname;
const launcher = new URL("nbs-director", import.meta.url).pathname;
const helper = new URL("director-check.mjs", import.meta.url).pathname;
const scratch = mkdtempSync(join(tmpdir(), "nbs-director-check-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A home holding `sent/` with these files ({ path: text }). */
const makeHome = (name, files) => {
  const home = join(scratch, name);
  mkdirSync(join(home, "sent"), { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(home, "sent", path)), { recursive: true });
    writeFileSync(join(home, "sent", path), text);
  }
  return home;
};
const run = (home, args, env = { NBS_DIRECTOR_CHECK: helper }) =>
  spawnSync("bash", [launcher, ...args], { cwd: home, encoding: "utf8", timeout: 30_000, env: { PATH: process.env.PATH, HOME: home, NBS_NODE: process.execPath, ...env } });
const lines = (text) => text.split("\n").filter(Boolean);
/** Every path under a folder, with its content and the time it last changed. */
const snapshot = (folder) =>
  readdirSync(folder, { recursive: true }).sort().map((path) => {
    const stat = statSync(join(folder, path));
    return [path, stat.mtimeMs, stat.isFile() ? readFileSync(join(folder, path), "utf8") : null];
  });

const CLEAN = { "roadmap.md": "- a: A\n- b: B\n  - after: a\n- stop: wait\n- c: C\n", "settings.json": '{"keepGoing": true}', "goals.md": "# Goals\n", "cuts/one.md": "## a\n", "cuts/two.md": "## b\n" };

test("CUT-R11: a clean folder: its counts on stdout, exit 0, and nothing changed in the home", () => {
  const home = makeHome("clean", CLEAN);
  const before = snapshot(home);
  const result = run(home, ["check", "sent"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "roadmap folder checked: items 3, chains 2, stop lines 1\n");
  assert.equal(result.stderr, "");
  assert.deepEqual(snapshot(home), before);
});

test("CUT-R11: every problem on a line of stderr, exit 1, no success line, nothing changed", () => {
  const home = makeHome("wrong", { ...CLEAN, "settings.json": '{"keepGoing": 1, "nope": 1}', "cuts/two.md": "## a\n## z\n" });
  mkdirSync(join(home, "sent", "cuts", "old"));
  const before = snapshot(home);
  const result = run(home, ["check", join(home, "sent")]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  const found = lines(result.stderr);
  assert.equal(found.length, 5, result.stderr);
  for (const [index, pattern] of [/^settings\.json: keepGoing/, /^settings\.json: unknown key nope/, /^cuts\/old: /, /^cuts\/: a has 2 sections/, /^cuts\/two\.md line 2: /].entries()) assert.match(found[index], pattern);
  assert.deepEqual(snapshot(home), before);
});

test("CUT-R11: only roadmap.md is needed; a folder without it, or that isn't there, is refused", () => {
  assert.equal(run(makeHome("alone", { "roadmap.md": "- a: A\n" }), ["check", "sent"]).status, 0);
  for (const folder of ["sent", "nowhere"]) {
    const result = run(makeHome(`none-${folder}`, { "goals.md": "x\n" }), ["check", folder]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^roadmap\.md: not in the folder/);
  }
  const file = run(makeHome("cuts-a-file", { "roadmap.md": "- a: A\n", cuts: "x\n" }), ["check", "sent"]);
  assert.equal(file.status, 1);
  assert.match(file.stderr, /^cuts\/: /);
});

test("CUT-R11: a link to nothing in cuts/ is a problem, not a file left out", () => {
  const home = makeHome("dangling", CLEAN);
  symlinkSync("gone.md", join(home, "sent", "cuts", "three.md"));
  const result = run(home, ["check", "sent"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^cuts\/three\.md: /);
});

test("CUT-R11: roadmap.md, settings.json or cuts being a link to nothing is a problem, not an absent file", () => {
  for (const name of ["roadmap.md", "settings.json", "cuts"]) {
    const files = Object.fromEntries(Object.entries(CLEAN).filter(([path]) => !path.startsWith(name)));
    const home = makeHome(`dangling-${name}`, files);
    symlinkSync("gone", join(home, "sent", name));
    const result = run(home, ["check", "sent"]);
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, new RegExp(`^${name}/?: a link to nothing`));
  }
});

test("CUT-R11: an argument it doesn't know, or an empty folder name, is refused: usage, exit 2", () => {
  const home = makeHome("usage", CLEAN);
  for (const args of [["sent", "more"], ["--against", "shop"], ["sent", "more", "shop"], ["sent", "--dry-run"], ["--dry-run"], [""]]) {
    const result = run(home, ["check", ...args]);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, /usage: nbs-director check <folder>/);
    assert.equal(result.stdout, "");
  }
});

test("CUT-R11: `nbs-director check` alone is still the project of that name", () => {
  const result = run(makeHome("project", {}), ["check"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No repo at .*\/check/);
});

test("CUT-R11: the files the image installs are enough, at the path the launcher takes without its test override", () => {
  const home = makeHome("installed", CLEAN);
  const prefix = "/home/agent/";
  for (const { source, target } of VM_LAYER.filter((file) => file.target.startsWith(prefix))) {
    mkdirSync(dirname(join(home, target.slice(prefix.length))), { recursive: true });
    cpSync(join(repo, source), join(home, target.slice(prefix.length)));
  }
  const result = run(home, ["check", "sent"], {});
  assert.equal(result.status, 0, result.stderr);
});

/** A home holding `sent/`, and the director's folder of the project shop with these files and tasks ({ id: fields }). */
const makeProject = (name, sent, live, tasks = {}) => {
  const home = makeHome(name, sent);
  const director = join(home, "director", "shop");
  mkdirSync(join(director, "tasks"), { recursive: true });
  for (const [path, text] of Object.entries(live)) {
    mkdirSync(dirname(join(director, path)), { recursive: true });
    writeFileSync(join(director, path), text);
  }
  for (const [id, fields] of Object.entries(tasks)) writeFileSync(join(director, "tasks", `${id}.json`), JSON.stringify({ id, branch: `feat/${id}`, state: "done", attempts: [], ...fields }));
  return home;
};
const against = (home) => run(home, ["check", "sent", "--against", "shop"]);
const LIVE = { "roadmap.md": "- a: A\n- b: B\n  - after: a\n- c: C\n", "settings.json": '{"keepGoing": true}', "cuts/one.md": "## b\n" };

test("CUT-D23: --against: a started item changed or vanished is a problem; the others that go are listed after the success line; nothing changes", () => {
  const refused = makeProject("against-started", { "roadmap.md": "- a: Another\n- c: C\n", "cuts/one.md": "## a\n" }, LIVE, { a: {}, b: { state: "blocked" } });
  const before = snapshot(refused);
  const result = against(refused);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^roadmap\.md: a is already started.*\nroadmap\.md: b is already started/);
  assert.deepEqual(snapshot(refused), before);
  const accepted = against(makeProject("against-removed", { "roadmap.md": "- a: A\n- b: B\n  - after: a\n" }, LIVE, { a: {} }));
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(accepted.stdout, "roadmap folder checked: items 2, chains 1, stop lines 0\nremoved from the roadmap: c: C\n");
});

test("CUT-Q18: --against checks the folder as it would be: what the sent folder lacks is the project's, a sent cuts/ replaces the whole one", () => {
  const wrongSettings = against(makeProject("against-settings", { "roadmap.md": LIVE["roadmap.md"] }, { ...LIVE, "settings.json": '{"nope": 1}' }));
  assert.equal(wrongSettings.status, 1);
  assert.match(wrongSettings.stderr, /^settings\.json: unknown key nope/);
  const staleSection = against(makeProject("against-cuts", { "roadmap.md": "- a: A\n" }, LIVE));
  assert.equal(staleSection.status, 1);
  assert.match(staleSection.stderr, /^cuts\/one\.md line 1: "b" names no item/);
  assert.equal(against(makeProject("against-new-cuts", { "roadmap.md": "- a: A\n", "cuts/two.md": "## a\n" }, LIVE)).status, 0);
  assert.equal(against(makeProject("against-goals", { "goals.md": "# Goals\n" }, LIVE, { a: {} })).status, 0, "a folder without a roadmap keeps the project's");
  assert.equal(against(makeProject("against-empty", { "goals.md": "# Goals\n" }, {})).status, 1, "no roadmap on either side");
});

test("CUT-Q19: --against knows a merged item by its task file, or by the mailbox's main as last fetched", () => {
  const sent = { "roadmap.md": "- b: B\n- c: C\n", "cuts/one.md": "## b\n" };
  const retired = against(makeProject("against-retired", sent, LIVE, { a: { merged: "2026-12-26T10:00:00.000Z" }, b: {} }));
  assert.equal(retired.status, 0, retired.stderr);
  assert.match(retired.stdout, /^removed from the roadmap \(merged\): a: A$/m);

  const home = makeProject("against-in-main", sent, LIVE, { a: {} });
  const git = (cwd, ...args) => {
    const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } });
    assert.equal(result.status, 0, result.stderr);
  };
  const origin = join(home, "origin");
  mkdirSync(origin);
  git(origin, "init", "-q", "-b", "main");
  git(origin, "commit", "-q", "--allow-empty", "-m", "a's work");
  git(origin, "branch", "feat/a");
  git(origin, "checkout", "-q", "-b", "feat/b");
  git(origin, "commit", "-q", "--allow-empty", "-m", "b's work, not in main");
  git(origin, "checkout", "-q", "main");
  git(home, "clone", "-q", "origin", "shop");
  const inMain = against(home);
  assert.equal(inMain.status, 0, inMain.stderr);
  assert.match(inMain.stdout, /^removed from the roadmap \(merged\): a: A$/m);

  writeFileSync(join(home, "director", "shop", "tasks", "b.json"), JSON.stringify({ id: "b", branch: "feat/b", state: "done", attempts: [] }));
  writeFileSync(join(home, "sent", "roadmap.md"), "- c: C\n");
  writeFileSync(join(home, "sent", "cuts", "one.md"), "## c\n");
  const notInMain = against(home);
  assert.equal(notInMain.status, 1);
  assert.equal(lines(notInMain.stderr).length, 1, notInMain.stderr);
  assert.match(notInMain.stderr, /^roadmap\.md: b is already started/);
});

test("CUT-D23: --against a project without a director's folder, a task file that can't be read, or a wrong argument, is refused", () => {
  const home = makeProject("against-refused", { "roadmap.md": "- a: A\n" }, LIVE);
  const unknown = run(home, ["check", "sent", "--against", "nowhere"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /no director's folder.*nowhere/);
  for (const args of [["sent", "--against"], ["sent", "--against", ""], ["sent", "--against", "../shop"], ["sent", "--against", "shop", "more"]]) assert.equal(run(home, ["check", ...args]).status, 2, args.join(" "));
  const other = makeProject("against-broken-task", { "roadmap.md": LIVE["roadmap.md"] }, LIVE);
  writeFileSync(join(other, "director", "shop", "tasks", "a.json"), '{\n  "id": a,\n  "x": 1\n}\n');
  const broken = against(other);
  assert.equal(broken.status, 1);
  assert.equal(lines(broken.stderr).length, 1, broken.stderr);
  assert.match(broken.stderr, /^tasks\/: /);
});
