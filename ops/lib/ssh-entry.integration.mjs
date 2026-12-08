// Integration: create-vm's SSH entry step on a scratch ~/.ssh (spec docs/specs/VM-project-vm.md, VM-R16).
// Prerequisite: none (a temporary folder; never the real ~/.ssh).
// Run: node --test ops/lib/ssh-entry.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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
    run(ssh);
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
