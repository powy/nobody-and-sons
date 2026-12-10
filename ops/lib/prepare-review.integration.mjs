// Integration test of prepare review on demand (spec docs/specs/PRV-prepare-review.md, PRV-S1: PRV-R2, R4, R6, R8): the
// real nbs review prepare, run from a copy of ops/ in a scratch folder whose config/hosts/scratch.json sets layout
// "split" and a scratch root (its instance folder made, as install-host would), with stubs of sudo and systemctl first
// on the PATH that record their calls and change nothing. The installed engine's config is never this scratch's, so the
// pass's start is refused (LOGS-D6's refusal: the project, prvscratch, is declared by no installed engine): the
// "started and waited for" and "failed" paths are the test host's (PRV test plan). PRV-R4: git and ssh recorded too
// (git through to the real one), so a push or a VM reached would show; the mailbox and staging repo are never made.
// Prerequisite: node on the PATH. Changes nothing outside the scratch folder.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const OPS = fileURLToPath(new URL("..", import.meta.url));
const GIT = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim() || "/usr/bin/git";
const DEFAULTS = fileURLToPath(new URL("../../config/defaults.json", import.meta.url));
let scratch;
let engine;
let root;
let home;
let bin;
let calls;

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-prepare-review-"));
  engine = join(scratch, "engine");
  root = join(scratch, "root");
  home = join(scratch, "home");
  bin = join(scratch, "bin");
  calls = join(scratch, "calls.log");
  cpSync(OPS, join(engine, "ops"), { recursive: true });
  mkdirSync(join(engine, "config", "hosts"), { recursive: true });
  cpSync(DEFAULTS, join(engine, "config", "defaults.json"));
  const host = { layout: "split", paths: { root }, libvirt: { pool: "nbs-prepare-none" }, projects: { prvscratch: { github: "me/prvscratch" } } };
  writeFileSync(join(engine, "config", "hosts", "scratch.json"), `${JSON.stringify(host, null, 2)}\n`);
  // A host still on the old layout (no "layout": "split"), its root elsewhere in the scratch.
  const old = { paths: { root: join(scratch, "old-root") }, libvirt: { pool: "nbs-prepare-none" }, projects: { prvscratch: { github: "me/prvscratch" } } };
  writeFileSync(join(engine, "config", "hosts", "oldlayout.json"), `${JSON.stringify(old, null, 2)}\n`);
  mkdirSync(join(root, "nbs-instance"), { recursive: true });
  mkdirSync(home);
  mkdirSync(bin);
  // The stubs: each call recorded as one line; is-enabled says the timer runs, every other call succeeds; ssh fails.
  for (const name of ["sudo", "systemctl"]) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${calls}"\ncase "$1" in is-enabled) echo enabled ;; is-active) echo inactive ;; esac\nexit 0\n`);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(join(bin, "ssh"), `#!/bin/sh\necho "ssh $*" >> "${calls}"\nexit 255\n`);
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho "git $*" >> "${calls}"\nexec ${GIT} "$@"\n`);
  chmodSync(join(bin, "ssh"), 0o755);
  chmodSync(join(bin, "git"), 0o755);
});
after(() => rmSync(scratch, { recursive: true, force: true }));

const nbsOn = (host, ...args) =>
  spawnSync(process.execPath, [join(engine, "ops", "nbs.mjs"), ...args, "--host", host], {
    encoding: "utf8",
    env: { ...process.env, HOME: home, XDG_STATE_HOME: join(scratch, "xdg"), PATH: `${bin}:${process.env.PATH}` },
  });
const nbs = (...args) => nbsOn("scratch", ...args);
const reports = () => {
  const folder = join(root, "nbs-instance", "state", "meetings", "prvscratch");
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".md")) : [];
};
const recorded = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");
const fresh = () => rmSync(calls, { force: true });

test("PRV-R8: the dry run says whether the pass would be started, starts nothing and writes nothing", () => {
  fresh();
  const result = nbs("review", "prepare", "prvscratch", "--dry-run");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /would not start the hourly pass \(.+\)/);
  assert.doesNotMatch(recorded(), /start/);
  assert.deepEqual(reports(), []);
});

test("PRV-R2, PRV-Q3, PRV-Q5: a start refused: the report written from the last copy, the summary line says the copy's age and why it wasn't refreshed, exit 0", () => {
  fresh();
  const result = nbs("review", "prepare", "prvscratch");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(recorded(), /\bstart\b/, "no pass started");
  // PRV-R4: never a push, never a VM reached; nothing made in the root beside the instance folder (no exchange/, no mailbox).
  assert.doesNotMatch(recorded(), /^git .*\bpush\b/m);
  assert.doesNotMatch(recorded(), /^ssh /m);
  assert.deepEqual(readdirSync(root).sort(), ["nbs-instance"]);
  assert.equal(reports().length, 1);
  const summary = result.stdout.split("\n").find((line) => line.startsWith("prvscratch: ") && line.includes(".md"));
  assert.ok(summary, result.stdout);
  assert.match(summary, /copy age unknown, not refreshed \(.+\);/);
  assert.match(summary, /0 ready, 0 not ready, 0 waiting for your answer$/);
});

test("PRV-R2: --no-copy never asks systemctl or sudo anything, and says the copy wasn't refreshed", () => {
  fresh();
  const result = nbs("review", "prepare", "prvscratch", "--no-copy");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(recorded(), /^(sudo|systemctl|ssh) /m);
  assert.doesNotMatch(recorded(), /^git .*\bpush\b/m);
  assert.match(result.stdout, /^prvscratch: .*\.md; copy age unknown, not refreshed \(--no-copy\);/m);
});

test("PRV-D4: the timer's --new run never starts the pass and prints no summary of the copy", () => {
  fresh();
  const result = nbs("review", "prepare", "--new");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(recorded(), /\bstart\b/);
  assert.doesNotMatch(result.stdout, /not refreshed/);
});

test("PRV-D4: the timer's --new run for one project goes through the same path and starts nothing either", () => {
  fresh();
  const result = nbs("review", "prepare", "prvscratch", "--new");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(recorded(), /^(sudo|systemctl) /m);
  assert.doesNotMatch(result.stdout, /not refreshed/);
});

test("PRV-R2 (review of PRV-S1): on the old layout, the prepare is refused before the pass: no password asked, nothing run as root", () => {
  fresh();
  const result = nbsOn("oldlayout", "review", "prepare", "prvscratch");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /split layout/);
  assert.doesNotMatch(recorded(), /^(sudo|systemctl) /m);
});
