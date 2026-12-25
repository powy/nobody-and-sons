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
import { factoryPaths, workspacePaths } from "./layout.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";

const OPS = fileURLToPath(new URL("..", import.meta.url));
const GIT = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim() || "/usr/bin/git";
const DEFAULTS = fileURLToPath(new URL("../../config/defaults.json", import.meta.url));
let scratch;
let engine;
let root;
let home;
let bin;
let calls;

const GIB = 2 ** 30;
const disk = (what, freeGiB) => ({ what, path: `/srv/${what}`, totalBytes: 1000 * GIB, usedBytes: (1000 - freeGiB) * GIB, freeBytes: freeGiB * GIB });
// The hourly service's disks record (PRN-R8), just written: with none, every report opens with a warning (HRLY-D12).
const recordDisks = (hostRoot, disks) => {
  const { index } = factoryPaths({ layout: "split", root: hostRoot });
  mkdirSync(join(hostRoot, "nbs-instance"), { recursive: true });
  mkdirSync(index, { recursive: true });
  writeFileSync(join(index, "disks.json"), JSON.stringify({ at: new Date().toISOString(), disks }));
};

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
  recordDisks(root, [disk("state", 500)]);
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
  const folder = join(root, "nbs-instance", "state", "reviews", "prvscratch");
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
  // PRV-R4: never a push, never a VM reached; nothing made in the root beside the instance folder and the disks record's (no project's exchange folder, no mailbox).
  assert.doesNotMatch(recorded(), /^git .*\bpush\b/m);
  assert.doesNotMatch(recorded(), /^ssh /m);
  assert.deepEqual(readdirSync(root).sort(), ["exchange", "nbs-instance"]);
  assert.deepEqual(readdirSync(join(root, "exchange")), ["state"]);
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

// The report a run wrote, read at the path its summary line gives.
const reportOf = (result, project) => {
  const path = result.stdout.match(new RegExp(`^${project}: (/.*\\.md); copy `, "m"))?.[1];
  assert.ok(path, result.stdout + result.stderr);
  return readFileSync(path, "utf8");
};

test("PRV-D5: the report written from a copy that was not refreshed says so on its first line, with the summary line's reason: --no-copy, and each project's own refusal", () => {
  const noCopy = nbs("review", "prepare", "prvscratch", "--no-copy");
  assert.equal(noCopy.status, 0, noCopy.stdout + noCopy.stderr);
  assert.doesNotMatch(noCopy.stderr, /^Warning: /m, "the healthy disks record is the one read");
  assert.match(reportOf(noCopy, "prvscratch"), /^Copy not refreshed: --no-copy, age unknown\.\n\n# Review: prvscratch, /);
  twoHost();
  const refused = nbsOn("two", "review", "prepare");
  assert.equal(refused.status, 0, refused.stdout + refused.stderr);
  for (const project of ["prvscratch", "prvother"]) {
    const why = refused.stdout.match(new RegExp(`^${project}: .*, not refreshed \\((.+)\\); \\d+ ready`, "m"))?.[1];
    assert.ok(why, refused.stdout);
    assert.equal(reportOf(refused, project).split("\n")[0], `Copy not refreshed: ${why}, age unknown.`);
  }
});

// A checks record no report covered: what makes the timer's run write one (PRM-D19).
const newChecksRecord = (hostRoot) => {
  const checks = join(workspacePaths({ layout: "split", root: hostRoot }, "prvscratch").state, "checks", "feat");
  mkdirSync(checks, { recursive: true });
  writeFileSync(join(checks, "cart.json"), JSON.stringify({ sha: "a".repeat(40), result: "pass", kind: "checks", level: "full", at: "2026-12-11T09:00:00Z", log: "x" }));
};

test("PRV-D4, PRV-D5: the timer's --new run, right after a pass, writes its report with no line about the copy", () => {
  const timerRoot = join(scratch, "timer-root");
  const timer = { layout: "split", paths: { root: timerRoot }, libvirt: { pool: "nbs-prepare-none" }, projects: { prvscratch: { github: "me/prvscratch" } } };
  writeFileSync(join(engine, "config", "hosts", "timer.json"), `${JSON.stringify(timer, null, 2)}\n`);
  recordDisks(timerRoot, [disk("state", 500)]);
  newChecksRecord(timerRoot);
  const result = nbsOn("timer", "review", "prepare", "--new");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(reportOf(result, "prvscratch"), /^# Review: prvscratch, /);
});

test("HRLY-D12: each project's report opens with the disk warnings that concern it, after the line of a copy not refreshed; the exit status stays 0", () => {
  twoHost();
  recordDisks(twoRoot(), [disk("state", 4), disk("logs of prvscratch", 6), disk("logs of prvother", 500)]);
  const result = nbsOn("two", "review", "prepare", "--no-copy");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const opening = (project) => reportOf(result, project).split("# Review: ")[0].split("\n\n").filter(Boolean);
  const [stale, state, logs, ...rest] = opening("prvscratch");
  assert.equal(stale, "Copy not refreshed: --no-copy, age unknown.");
  assert.match(state, /^Warning: low disk space: state \(\/srv\/state\) has 4\.0 GiB free .*$/);
  assert.match(logs, /^Warning: low disk space: logs of prvscratch \(.*\) has 6\.0 GiB free .*$/);
  assert.deepEqual(rest, []);
  assert.deepEqual(opening("prvother"), [stale, state], "never another project's logs");
});

test("HRLY-D12: the timer's --new run prints no disk warning, and the report it writes has them", () => {
  const lowRoot = join(scratch, "low-root");
  const low = { layout: "split", paths: { root: lowRoot }, libvirt: { pool: "nbs-prepare-none" }, projects: { prvscratch: { github: "me/prvscratch" } } };
  writeFileSync(join(engine, "config", "hosts", "low.json"), `${JSON.stringify(low, null, 2)}\n`);
  recordDisks(lowRoot, [disk("state", 4)]);
  newChecksRecord(lowRoot);
  const result = nbsOn("low", "review", "prepare", "--new");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /low disk space/);
  assert.match(reportOf(result, "prvscratch"), /^Warning: low disk space: state .*\n\n# Review: prvscratch, /);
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

// ---- PRV-S2: every project, one pass for all; one prepare at a time (PRV-R3, R5) ----

const twoRoot = () => join(scratch, "two-root");
const twoReports = (project) => {
  const folder = join(twoRoot(), "nbs-instance", "state", "reviews", project);
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".md")) : [];
};
const prepareLock = () => join(twoRoot(), "nbs-instance", "state", "reviews", ".prepare.lock");
// The two-project host, made by each test that needs it (each runs alone too).
const twoHost = () => {
  mkdirSync(join(twoRoot(), "nbs-instance", "state", "reviews"), { recursive: true });
  const two = { layout: "split", paths: { root: twoRoot() }, libvirt: { pool: "nbs-prepare-none" }, projects: { prvscratch: { github: "me/prvscratch" }, prvother: { github: "me/prvother" } } };
  writeFileSync(join(engine, "config", "hosts", "two.json"), `${JSON.stringify(two, null, 2)}\n`);
};
const STARTED = new Date("2026-12-11T09:58:00Z");

test("PRV-R3, PRV-Q6: nbs review prepare without a project prepares every declared project, one summary line each, after one check of the pass", () => {
  twoHost();
  fresh();
  const before = { prvscratch: twoReports("prvscratch").length, prvother: twoReports("prvother").length };
  const result = nbsOn("two", "review", "prepare");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const project of ["prvscratch", "prvother"]) {
    assert.equal(twoReports(project).length, before[project] + 1, project);
    assert.match(result.stdout, new RegExp(`^${project}: .*\\.md; copy age unknown, not refreshed \\(.+\\); `, "m"));
  }
  assert.doesNotMatch(recorded(), /\bstart\b/);
  assert.equal(existsSync(prepareLock()), false, "the lock released");
});

test("PRV-R5, PRV-Q4: while a prepare runs, another one is refused at once with exit 75 (by hand, one project, and the timer's --new), writing nothing; the dry run isn't refused", () => {
  twoHost();
  const taken = takeLock(prepareLock(), "nbs review prepare", STARTED);
  assert.equal(taken.ok, true, JSON.stringify(taken));
  try {
    for (const args of [["review", "prepare"], ["review", "prepare", "prvscratch"], ["review", "prepare", "--new"]]) {
      fresh();
      const before = [twoReports("prvscratch").length, twoReports("prvother").length];
      const result = nbsOn("two", ...args);
      assert.equal(result.status, 75, `${args.join(" ")}\n${result.stdout}${result.stderr}`);
      assert.ok(result.stderr.includes(`another review is being prepared (nbs review prepare, PID ${process.pid}, since ${STARTED.toISOString()}): run again when it is done`), result.stderr);
      assert.deepEqual([twoReports("prvscratch").length, twoReports("prvother").length], before, "no report written");
      assert.doesNotMatch(recorded(), /^(sudo|systemctl) /m, "nothing asked of sudo or systemctl");
    }
    // PRV-R8: the dry run writes nothing, so it isn't refused; it says the real run would be.
    const dry = nbsOn("two", "review", "prepare", "--dry-run");
    assert.equal(dry.status, 0, dry.stdout + dry.stderr);
    assert.match(dry.stdout, /another review is being prepared .*: the real run would be refused \(exit 75\)/);
  } finally {
    releaseLock(prepareLock());
  }
  assert.equal(nbsOn("two", "review", "prepare", "prvscratch", "--no-copy").status, 0, "free again once released");
});

test("PRV-R5: the lock is released after a run that fails (exit 1), and a stale lock (its run gone) refuses nothing", () => {
  twoHost();
  // A plain file where prvother's report folder goes (as root too, unlike a mode): its report fails, the run ends with 1.
  const blocked = join(twoRoot(), "nbs-instance", "state", "reviews", "prvother");
  rmSync(blocked, { recursive: true, force: true });
  writeFileSync(blocked, "not a folder\n");
  try {
    const reportsBefore = twoReports("prvscratch").length;
    const failed = nbsOn("two", "review", "prepare", "--no-copy");
    assert.equal(failed.status, 1, failed.stdout + failed.stderr);
    // PRM-D19, review of PRV-S2: one project failing never stops the others; its message names it.
    assert.equal(twoReports("prvscratch").length, reportsBefore + 1, "prvscratch's report written all the same");
    assert.match(failed.stderr, /^prvother: /m);
  } finally {
    rmSync(blocked, { force: true });
  }
  assert.equal(existsSync(prepareLock()), false, "the lock released after a failed run");
  // A lock taken by a process that is gone: stale, replaced.
  const gone = spawnSync(process.execPath, ["--input-type=module", "-e", `import { takeLock } from ${JSON.stringify(join(OPS, "lib", "pool-lock.mjs"))}; const r = takeLock(${JSON.stringify(prepareLock())}, "nbs review prepare", new Date()); if (!r.ok) process.exit(3);`], { encoding: "utf8" });
  assert.equal(gone.status, 0, gone.stderr);
  assert.equal(existsSync(prepareLock()), true, "the dead run's lock left behind");
  const after = nbsOn("two", "review", "prepare", "prvscratch", "--no-copy");
  assert.equal(after.status, 0, after.stdout + after.stderr);
});

test("PRV-R3 (review of PRV-S2): without a project, a failure names its project even when only one is declared; with none declared, it says so", () => {
  const blocked = join(root, "nbs-instance", "state", "reviews", "prvscratch");
  rmSync(blocked, { recursive: true, force: true });
  mkdirSync(join(root, "nbs-instance", "state", "reviews"), { recursive: true });
  writeFileSync(blocked, "not a folder\n");
  try {
    const failed = nbs("review", "prepare", "--no-copy");
    assert.equal(failed.status, 1, failed.stdout + failed.stderr);
    assert.match(failed.stderr, /^prvscratch: /m);
    const named = nbs("review", "prepare", "prvscratch", "--no-copy");
    assert.equal(named.status, 1, named.stdout + named.stderr);
    assert.match(named.stderr, /^Cannot continue: /m);
  } finally {
    rmSync(blocked, { force: true });
  }
  mkdirSync(join(scratch, "none-root", "nbs-instance"), { recursive: true });
  const none = { layout: "split", paths: { root: join(scratch, "none-root") }, libvirt: { pool: "nbs-prepare-none" }, projects: {} };
  writeFileSync(join(engine, "config", "hosts", "none.json"), `${JSON.stringify(none, null, 2)}\n`);
  const empty = nbsOn("none", "review", "prepare", "--no-copy");
  assert.equal(empty.status, 0, empty.stdout + empty.stderr);
  assert.match(empty.stdout, /no project is declared/);
});

test("PRV-R8 (review of PRV-S2): a dry run whose lock can't be read says so, never a stack trace", () => {
  const notAFolder = join(scratch, "odd-root", "nbs-instance", "state", "reviews");
  mkdirSync(join(scratch, "odd-root", "nbs-instance", "state"), { recursive: true });
  writeFileSync(notAFolder, "not a folder\n");
  const odd = { layout: "split", paths: { root: join(scratch, "odd-root") }, libvirt: { pool: "nbs-prepare-none" }, projects: { prvscratch: { github: "me/prvscratch" } } };
  writeFileSync(join(engine, "config", "hosts", "odd.json"), `${JSON.stringify(odd, null, 2)}\n`);
  const dry = nbsOn("odd", "review", "prepare", "--dry-run", "--no-copy");
  assert.doesNotMatch(dry.stderr, /^\s+at /m, dry.stderr);
  assert.match(dry.stdout + dry.stderr, /the prepare lock .* can't be read/);
  // The real run: refused with the reason, never a stack trace.
  const real = nbsOn("odd", "review", "prepare", "--no-copy");
  assert.equal(real.status, 1, real.stdout + real.stderr);
  assert.doesNotMatch(real.stderr, /^\s+at /m, real.stderr);
  assert.match(real.stderr, /^Cannot continue: .*reviews/m);
});

// PRV-R9, PRV-D9 (PRV-S4): while <state>/meetings/ is there (nbs factory update not run since PRV-S4), a prepare would
// make <state>/reviews/ beside it and the rename would be refused for good: refused before writing anything, every
// form of it (a project, every project, the timer's --new), the dry run saying the real run would be.
test("PRV-R9: while <state>/meetings/ exists, nbs review prepare is refused before writing anything, saying to run nbs factory update", () => {
  const legacyRoot = join(scratch, "legacy-root");
  const state = join(legacyRoot, "nbs-instance", "state");
  mkdirSync(join(state, "meetings", "prvscratch"), { recursive: true });
  writeFileSync(join(state, "meetings", "prvscratch", "2026-12-08T080000Z.md"), "# Meeting: prvscratch\n");
  const legacy = { layout: "split", paths: { root: legacyRoot }, libvirt: { pool: "nbs-prepare-none" }, projects: { prvscratch: { github: "me/prvscratch" } } };
  writeFileSync(join(engine, "config", "hosts", "legacy.json"), `${JSON.stringify(legacy, null, 2)}\n`);
  for (const args of [["prvscratch", "--no-copy"], ["--no-copy"], ["--new"], ["prvscratch"]]) {
    fresh();
    const refused = nbsOn("legacy", "review", "prepare", ...args);
    assert.equal(refused.status, 1, `${args.join(" ")}\n${refused.stdout}${refused.stderr}`);
    assert.match(refused.stdout + refused.stderr, /meetings.*nbs factory update/, args.join(" "));
    assert.equal(existsSync(join(state, "reviews")), false, `${args.join(" ")}: reviews/ made`);
    assert.doesNotMatch(recorded(), /systemctl/, `${args.join(" ")}: no pass started`);
  }
  // PRV-D6's rule for a dry run: never refused itself (exit 0), it says the real run would be.
  const dry = nbsOn("legacy", "review", "prepare", "prvscratch", "--dry-run");
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.match(dry.stdout + dry.stderr, /meetings.*nbs factory update/);
  // Review of PRV-S4 (design m8): said after the command's heading, which it is about.
  const lines = dry.stdout.split("\n");
  const heading = lines.findIndex((line) => line.startsWith("nbs review prepare prvscratch"));
  const refusedLine = lines.findIndex((line) => /real run would be refused/.test(line));
  assert.ok(heading >= 0 && refusedLine > heading, dry.stdout);
  // nbs review push writes into the reports' folder too (its -push report): refused the same way.
  const push = nbsOn("legacy", "review", "push", "prvscratch");
  assert.equal(push.status, 1, push.stdout + push.stderr);
  assert.match(push.stderr, /meetings.*nbs factory update/);
  assert.equal(existsSync(join(state, "reviews")), false);
  // The old name too (REV-S5's alias).
  assert.equal(nbsOn("legacy", "meeting", "prepare", "prvscratch", "--no-copy").status, 1);
});
