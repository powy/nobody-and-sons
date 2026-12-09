// Integration: create-vm's SSH entry step on a scratch ~/.ssh (spec docs/specs/VM-project-vm.md, VM-R16).
// Prerequisite: none (a temporary folder; never the real ~/.ssh).
// Run: node --test ops/lib/ssh-entry.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applySshAction, observeSsh } from "./ssh-entry.mjs";
import { planSshEntry } from "./ssh-entry-plan.mjs";

const ENTRY = "Host nbs-shop\n  HostName 192.0.2.10\n  User agent\n  UserKnownHostsFile /pool/nbs-shop.known_hosts\n  ForwardAgent no\n";

const scratch = () => {
  const home = mkdtempSync(join(tmpdir(), "nbs-ssh-entry-"));
  mkdirSync(join(home, ".ssh"), { mode: 0o700 });
  return { home, ssh: join(home, ".ssh"), done: () => rmSync(home, { recursive: true, force: true }) };
};
const run = (ssh, stamp = "20261208T2300Z") => {
  const plan = planSshEntry({ project: "shop", entryText: ENTRY, observed: observeSsh(ssh, "shop"), stamp });
  for (const action of plan.actions) applySshAction(ssh, action);
  return plan;
};
const mode = (path) => statSync(path).mode & 0o777;

test("VM-R16: on a real folder, the entry and the include are written, the config backed up (600) and its mode kept; a second run plans nothing", () => {
  const { ssh, done } = scratch();
  try {
    writeFileSync(join(ssh, "config"), "Host github.com\n  User git\n", { mode: 0o640 });
    chmodSync(join(ssh, "config"), 0o640);
    const inodeBefore = statSync(join(ssh, "config")).ino;
    run(ssh);
    assert.notEqual(statSync(join(ssh, "config")).ino, inodeBefore, "written whole: a new file renamed over the old one");
    assert.equal(readFileSync(join(ssh, "config.d", "nbs-shop"), "utf8"), ENTRY);
    assert.equal(mode(join(ssh, "config.d")), 0o700);
    assert.equal(mode(join(ssh, "config.d", "nbs-shop")), 0o600);
    assert.equal(readFileSync(join(ssh, "config"), "utf8"), "Include config.d/nbs-*\nHost github.com\n  User git\n");
    assert.equal(mode(join(ssh, "config")), 0o640, "its mode kept");
    assert.equal(readFileSync(join(ssh, "config.bak-20261208T2300Z"), "utf8"), "Host github.com\n  User git\n");
    assert.equal(mode(join(ssh, "config.bak-20261208T2300Z")), 0o600);
    assert.deepEqual(readdirSync(ssh).filter((name) => name.includes("tmp")), [], "no temporary file left");
    assert.deepEqual(readdirSync(join(ssh, "config.d")), ["nbs-shop"]);
    assert.deepEqual(run(ssh, "20261208T2301Z").actions, []);
    // A changed entry (a new lease, here by hand) is rewritten whole, 600 again.
    writeFileSync(join(ssh, "config.d", "nbs-shop"), ENTRY.replace("192.0.2.10", "192.0.2.99"));
    chmodSync(join(ssh, "config.d", "nbs-shop"), 0o644);
    const entryInode = statSync(join(ssh, "config.d", "nbs-shop")).ino;
    assert.equal(run(ssh, "20261208T2302Z").actions.length, 1);
    assert.equal(readFileSync(join(ssh, "config.d", "nbs-shop"), "utf8"), ENTRY);
    assert.equal(mode(join(ssh, "config.d", "nbs-shop")), 0o600);
    assert.notEqual(statSync(join(ssh, "config.d", "nbs-shop")).ino, entryInode);
  } finally {
    done();
  }
});

test("VM-R16: a missing config is created 600 with the include alone", () => {
  const { ssh, done } = scratch();
  try {
    run(ssh);
    assert.equal(readFileSync(join(ssh, "config"), "utf8"), "Include config.d/nbs-*\n");
    assert.equal(mode(join(ssh, "config")), 0o600);
  } finally {
    done();
  }
});

test("VM-R16: a link in place of the config is observed as a link and never written through", () => {
  const { home, ssh, done } = scratch();
  try {
    writeFileSync(join(home, "real-config"), "Host x\n");
    symlinkSync(join(home, "real-config"), join(ssh, "config"));
    const plan = run(ssh);
    assert.deepEqual(plan.actions, []);
    assert.equal(lstatSync(join(ssh, "config")).isSymbolicLink(), true);
    assert.equal(readFileSync(join(home, "real-config"), "utf8"), "Host x\n");
    assert.equal(observeSsh(ssh, "shop").config.kind, "link");
  } finally {
    done();
  }
});

test("VM-R16: the observation of each path: missing, file with its text and mode, folder with its mode, link", () => {
  const { home, ssh, done } = scratch();
  try {
    assert.deepEqual(observeSsh(ssh, "shop"), { sshDir: { kind: "dir" }, config: { kind: "missing" }, configDir: { kind: "missing" }, entry: { kind: "missing" } });
    mkdirSync(join(ssh, "config.d"), { mode: 0o755 });
    chmodSync(join(ssh, "config.d"), 0o755);
    writeFileSync(join(ssh, "config.d", "nbs-shop"), ENTRY);
    writeFileSync(join(ssh, "config"), "Host y\n", { mode: 0o600 });
    const facts = observeSsh(ssh, "shop");
    assert.deepEqual(facts.configDir, { kind: "dir", mode: 0o755 });
    assert.deepEqual(facts.entry, { kind: "file", text: ENTRY, mode: mode(join(ssh, "config.d", "nbs-shop")) });
    assert.equal(facts.config.text, "Host y\n");
    assert.equal(observeSsh(join(home, "none"), "shop").sshDir.kind, "missing");
  } finally {
    done();
  }
});

test("VM-R16: config.d or the entry as a link is observed as a link (lstat), and its target is never written", () => {
  const { home, ssh, done } = scratch();
  try {
    // config.d a link to another folder.
    mkdirSync(join(home, "elsewhere"));
    symlinkSync(join(home, "elsewhere"), join(ssh, "config.d"));
    assert.equal(observeSsh(ssh, "shop").configDir.kind, "link");
    assert.deepEqual(run(ssh).actions, []);
    assert.deepEqual(readdirSync(join(home, "elsewhere")), []);
    rmSync(join(ssh, "config.d"));
    // The entry a link to another file.
    mkdirSync(join(ssh, "config.d"), { mode: 0o700 });
    writeFileSync(join(home, "target"), "mine\n");
    symlinkSync(join(home, "target"), join(ssh, "config.d", "nbs-shop"));
    assert.equal(observeSsh(ssh, "shop").entry.kind, "link");
    assert.deepEqual(run(ssh).actions, []);
    assert.equal(readFileSync(join(home, "target"), "utf8"), "mine\n");
    assert.equal(lstatSync(join(ssh, "config.d", "nbs-shop")).isSymbolicLink(), true);
  } finally {
    done();
  }
});

test("VM-R16 (review): a temporary file left by a stopped run is cleared, and the rerun completes", () => {
  const { ssh, done } = scratch();
  try {
    writeFileSync(join(ssh, "config"), "Host github.com\n");
    mkdirSync(join(ssh, "config.d"), { mode: 0o700 });
    writeFileSync(join(ssh, "config.d", ".nbs-shop.tmp"), "half");
    writeFileSync(join(ssh, ".config.nbs.tmp"), "half");
    run(ssh);
    assert.equal(readFileSync(join(ssh, "config.d", "nbs-shop"), "utf8"), ENTRY);
    assert.equal(readFileSync(join(ssh, "config"), "utf8"), "Include config.d/nbs-*\nHost github.com\n");
    assert.deepEqual(readdirSync(join(ssh, "config.d")), ["nbs-shop"]);
    assert.ok(!readdirSync(ssh).includes(".config.nbs.tmp"));
  } finally {
    done();
  }
});

test("VM-R16 (review): when dotfiles drop the line, the next run adds it back without a second backup of the same file", () => {
  const { ssh, done } = scratch();
  try {
    writeFileSync(join(ssh, "config"), "Host github.com\n");
    run(ssh, "20261208T2300Z");
    writeFileSync(join(ssh, "config"), "Host github.com\n");
    const again = run(ssh, "20261208T2310Z");
    assert.ok(!again.actions.some((action) => action.type === "sshBackupConfig"));
    assert.deepEqual(readdirSync(ssh).filter((name) => name.startsWith("config.bak-")), ["config.bak-20261208T2300Z"]);
    assert.equal(readFileSync(join(ssh, "config"), "utf8"), "Include config.d/nbs-*\nHost github.com\n");
  } finally {
    done();
  }
});

test("VM-R16 (review): a hard-linked or non-UTF-8 config is observed as such and left byte for byte", () => {
  const { home, ssh, done } = scratch();
  try {
    writeFileSync(join(home, "dotfile"), "Host github.com\n");
    linkSync(join(home, "dotfile"), join(ssh, "config"));
    assert.equal(observeSsh(ssh, "shop").config.kind, "hardlinked");
    assert.deepEqual(run(ssh).actions, []);
    assert.equal(readFileSync(join(home, "dotfile"), "utf8"), "Host github.com\n");
    rmSync(join(ssh, "config"));
    const latin1 = Buffer.from("# caf\xe9\nHost github.com\n", "latin1");
    writeFileSync(join(ssh, "config"), latin1);
    assert.equal(observeSsh(ssh, "shop").config.kind, "not-utf8");
    assert.deepEqual(run(ssh).actions, []);
    assert.ok(readFileSync(join(ssh, "config")).equals(latin1));
  } finally {
    done();
  }
});

test("VM-R16 (review): an unreadable config gives an error to report, not a throw", { skip: process.getuid?.() === 0 && "root reads everything" }, () => {
  const { ssh, done } = scratch();
  try {
    writeFileSync(join(ssh, "config"), "Host github.com\n");
    chmodSync(join(ssh, "config"), 0o000);
    const facts = observeSsh(ssh, "shop");
    assert.equal(facts.error, "EACCES");
    assert.deepEqual(planSshEntry({ project: "shop", entryText: ENTRY, observed: facts, stamp: "20261208T2300Z" }).actions, []);
  } finally {
    done();
  }
});
