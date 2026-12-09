// Integration test of the hourly copy (spec docs/specs/HRLY-hourly-service.md, HRLY-R6, HRLY-S3): a real pass, with
// a real rsync, against the VM's real nbs-log-serve wrapper serving a scratch home. No VM: stand-ins for virsh (the
// VM's state and address) and ssh (runs the wrapper as sshd's forced command would) come first on PATH; the key folder
// is a scratch one. Prerequisite: git, sh and rsync (3.2 or later). Changes nothing outside the scratch folder.
// Run: node --test ops/lib/hourly-copy.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPass } from "./hourly-pass.mjs";
import { logServeConfig, logServeScript } from "./log-serve.mjs";

let scratch;
let config;
let keysDir;
let vmHome;
const lines = [];
const say = (line) => lines.push(line);
const pass = (options = {}) => runPass(config, { dryRun: false, say, keysDir, ...options });

const write = (path, content) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
};
const script = (path, text) => {
  write(path, text);
  chmodSync(path, 0o755);
};

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-hourly-copy-"));
  const root = join(scratch, "srv");
  mkdirSync(join(root, "index"), { recursive: true });
  for (const project of ["shop", "idle", "nokey"]) execFileSync("git", ["init", "--quiet", "--bare", join(root, `${project}.git`)]);
  config = { hostName: "box", root, projects: [{ name: "idle" }, { name: "nokey" }, { name: "shop" }] };

  // The VM's home, and what must never leave it.
  vmHome = join(scratch, "vm-home");
  write(join(vmHome, ".agent-workflow/logs/shop/2026-12-06_main.md"), "first line\n");
  write(join(vmHome, ".claude/projects/-home-agent-shop/session.jsonl"), "{}\n");
  write(join(vmHome, ".claude/.credentials.json"), "SECRET-LOGIN\n");
  write(join(vmHome, ".ssh/nbs_push"), "SECRET-PUSH-KEY\n");
  write(join(vmHome, "director/shop/progress.md"), "progress\n");
  write(join(scratch, "log-serve.conf"), logServeConfig("shop", vmHome));
  // ccusage's stand-in runs usage.sh, which each test may change (the real one runs in the test host's VM).
  write(join(scratch, "usage.sh"), `printf '%s' '${JSON.stringify({ daily: [{ date: "2026-12-06", totalCost: 1.5 }] })}'\n`);
  script(join(scratch, "log-serve"), logServeScript("shop", join(scratch, "log-serve.conf"), `sh ${join(scratch, "usage.sh")}`));

  // factory's keys: shop's and nokey's VMs run; only shop has its key.
  keysDir = join(scratch, "vm-keys");
  write(join(keysDir, "shop/id_ed25519"), "not a real key: the stand-in for ssh ignores it\n");
  write(join(keysDir, "shop/known_hosts"), "192.0.2.10 ssh-ed25519 AAAA\n");

  const bin = join(scratch, "bin");
  script(
    join(bin, "virsh"),
    [
      "#!/bin/sh",
      'case "$*" in',
      '  *"domstate nbs-shop"*|*"domstate nbs-nokey"*) echo running ;;',
      '  *"domifaddr nbs-shop"*) printf " Name MAC address Protocol Address\\n----\\n vnet0 52:54:00:00:00:01 ipv4 192.0.2.10/24\\n" ;;',
      '  *"domifaddr nbs-nokey"*) printf " Name MAC address Protocol Address\\n----\\n vnet1 52:54:00:00:00:02 ipv4 192.0.2.11/24\\n" ;;',
      '  *) echo "error: failed to get domain \'$4\'" >&2; exit 1 ;;',
      "esac",
      "",
    ].join("\n"),
  );
  script(
    join(bin, "ssh"),
    [
      "#!/bin/sh",
      'while [ $# -gt 0 ]; do case "$1" in -l|-o|-i|-F) shift 2 ;; -*) shift ;; *) break ;; esac; done',
      "shift",
      `SSH_ORIGINAL_COMMAND="$*" HOME=${vmHome} exec /bin/sh ${join(scratch, "log-serve")} shop`,
      "",
    ].join("\n"),
  );
  process.env.PATH = `${bin}:${process.env.PATH}`;
});
after(() => rmSync(scratch, { recursive: true, force: true }));

const archive = () => join(config.root, "archive", "shop");
const filesUnder = (folder) => (existsSync(folder) ? readdirSync(folder, { recursive: true }).map(String) : []);

test("HRLY-R1: a dry run says what it would copy and copies nothing", async () => {
  lines.length = 0;
  await pass({ dryRun: true, now: new Date("2026-12-06T01:00:00Z") });
  assert.match(lines.join("\n"), /would copy .*nbs-shop/);
  assert.equal(existsSync(archive()), false);
});

test("HRLY-R6: a pass copies the three folders of a running VM into its archive; nothing else", async () => {
  lines.length = 0;
  const status = await pass({ now: new Date("2026-12-06T01:00:00Z") });
  assert.equal(readFileSync(join(archive(), "vm-logs/agent-workflow/shop/2026-12-06_main.md"), "utf8"), "first line\n");
  assert.equal(readFileSync(join(archive(), "vm-logs/claude/-home-agent-shop/session.jsonl"), "utf8"), "{}\n");
  assert.equal(readFileSync(join(archive(), "state/progress.md"), "utf8"), "progress\n");
  assert.ok(!filesUnder(archive()).some((path) => /credentials|nbs_push/.test(path)), filesUnder(archive()).join(", "));
  // A project with no VM is a note; a running VM without its key is an error: the pass goes on, and ends with 1.
  assert.match(lines.join("\n"), /idle.*nothing copied/);
  assert.match(lines.join("\n"), /nokey.*vm-log-key\.mjs nokey/);
  // HRLY-R7: usage is asked only of a VM that was copied.
  for (const project of ["idle", "nokey"]) assert.equal(existsSync(join(config.root, "archive", project, "usage.json")), false, project);
  assert.equal(status, 1);
  assert.ok(existsSync(join(config.root, "index", "to-review.md")), "the queue is still written");
});

test("HRLY-R6: raw logs are never deleted or rewritten: a file changed in the VM is copied again, its previous copy kept; one deleted there stays", async () => {
  write(join(vmHome, ".agent-workflow/logs/shop/2026-12-06_main.md"), "first line\nsecond line\n");
  rmSync(join(vmHome, "director/shop/progress.md"));
  await pass({ now: new Date("2026-12-06T02:00:00Z") });
  assert.equal(readFileSync(join(archive(), "vm-logs/agent-workflow/shop/2026-12-06_main.md"), "utf8"), "first line\nsecond line\n");
  assert.equal(readFileSync(join(archive(), "history/20261206T020000Z/vm-logs/agent-workflow/shop/2026-12-06_main.md"), "utf8"), "first line\n");
  assert.equal(readFileSync(join(archive(), "state/progress.md"), "utf8"), "progress\n");
  assert.ok(existsSync(join(vmHome, ".agent-workflow/logs/shop/2026-12-06_main.md")), "nothing deleted in the VM");
});

test("HRLY-D9: a module that fails (a file the VM made unreadable) never stops the others; the pass ends with 1", async () => {
  const locked = join(vmHome, ".agent-workflow/logs/shop/locked.md");
  write(locked, "unreadable\n");
  chmodSync(locked, 0);
  write(join(vmHome, "director/shop/after-the-failure.md"), "copied anyway\n");
  lines.length = 0;
  try {
    const status = await pass({ now: new Date("2026-12-06T03:00:00Z") });
    assert.equal(readFileSync(join(archive(), "state/after-the-failure.md"), "utf8"), "copied anyway\n");
    assert.match(lines.join("\n"), /shop not copied: agent-workflow-logs: .*code 23/);
    assert.equal(status, 1);
  } finally {
    chmodSync(locked, 0o600);
  }
});

test("HRLY-D9: a history folder with nothing in it is not kept", async () => {
  await pass({ now: new Date("2026-12-06T04:00:00Z") });
  assert.equal(existsSync(join(archive(), "history/20261206T040000Z")), false);
});

test("HRLY-D9 (S3-B2): a copy that eats the free space is stopped while it runs; the modules after it wait for the next pass", async () => {
  const { statfsSync } = await import("node:fs");
  const big = join(vmHome, ".agent-workflow/logs/shop/big.bin");
  write(big, Buffer.alloc(150 * 1024 ** 2));
  write(join(vmHome, "director/shop/after-the-stop.md"), "not this pass\n");
  const stats = statfsSync(config.root);
  lines.length = 0;
  try {
    // The floor is 50 MB under the free space now: met at the start, crossed while the 150 MB file arrives.
    const status = await pass({ now: new Date("2026-12-06T05:00:00Z"), minFreeBytes: stats.bavail * stats.bsize - 50 * 1024 ** 2, freeCheckMs: 20 });
    assert.match(lines.join("\n"), /shop not copied: agent-workflow-logs stopped, and the modules after it not copied: only \d+ MiB free/);
    assert.equal(existsSync(join(archive(), "state/after-the-stop.md")), false);
    assert.equal(status, 1);
  } finally {
    rmSync(big);
  }
});

test("HRLY-D9: a copy that eats the free inodes (many empty files) is stopped while it runs", async (t) => {
  const { statfsSync } = await import("node:fs");
  const many = join(vmHome, ".agent-workflow/logs/shop/many");
  if (statfsSync(config.root).files === 0) return t.skip("no fixed inode count here (btrfs)");
  for (let index = 0; index < 10000; index += 1) write(join(many, `f${index}`), "");
  write(join(vmHome, "director/shop/after-the-inode-stop.md"), "not this pass\n");
  // Read after the VM's files are made: the scratch "VM" shares the archive's filesystem.
  const stats = statfsSync(config.root);
  lines.length = 0;
  try {
    // The floor is 1000 inodes under what is free now: met at the start, crossed while 10 000 files arrive.
    const status = await pass({ now: new Date("2026-12-06T05:30:00Z"), minFreeInodes: stats.ffree - 1000, freeCheckMs: 5 });
    assert.match(lines.join("\n"), /shop not copied: agent-workflow-logs stopped, and the modules after it not copied: only \d+ inodes free/);
    assert.equal(existsSync(join(archive(), "state/after-the-inode-stop.md")), false);
    assert.equal(status, 1);
  } finally {
    rmSync(many, { recursive: true, force: true });
  }
});

test("HRLY-R7: after the copy, the VM's usage report is written whole as usage.json; an answer that isn't one keeps the last", async () => {
  lines.length = 0;
  await pass({ now: new Date("2026-12-06T06:00:00Z") });
  const usage = join(archive(), "usage.json");
  assert.equal(JSON.parse(readFileSync(usage, "utf8")).daily[0].totalCost, 1.5);
  const good = readFileSync(join(scratch, "usage.sh"), "utf8");
  // Not a report; a VM that never answers (HRLY-D11: the pass waits at most its limit); more than 1 MiB.
  const bad = [
    ["echo 'ccusage: something went wrong'", /shop: usage not recorded: .*JSON/],
    ["sleep 30", /shop: usage not recorded: no answer in time/],
    // A VM that never stops writing: the reading stops at the limit, not at the time limit.
    ["cat /dev/zero", /shop: usage not recorded: .*over 1048576 bytes/],
  ];
  try {
    for (const [answer, reported] of bad) {
      write(join(scratch, "usage.sh"), `${answer}\n`);
      lines.length = 0;
      const started = Date.now();
      await pass({ now: new Date("2026-12-06T07:00:00Z"), usageTimeoutMs: 1000 });
      assert.ok(Date.now() - started < 15 * 1000, `${answer}: the pass took ${Date.now() - started} ms`);
      assert.equal(JSON.parse(readFileSync(usage, "utf8")).daily[0].totalCost, 1.5, `${answer}: the last good report stays`);
      assert.match(lines.join("\n"), reported, answer);
      // The logs were copied: the usage report alone never makes the project "not copied".
      assert.doesNotMatch(lines.join("\n"), /shop not copied/, answer);
      assert.deepEqual(readdirSync(archive()).filter((name) => name.startsWith("usage.json.")), [], "no temporary file left");
    }
  } finally {
    write(join(scratch, "usage.sh"), good);
  }
});

test("WS-R5, WS-S3b: with the setting, the copy lands in the workspace's development-logs, and paths.root is never touched", async () => {
  const workspaces = join(scratch, "home", "work");
  execFileSync("git", ["init", "--quiet", "--bare", join(workspaces, "shop-ws", "development-buffer.git")]);
  const state = join(scratch, "factory-state");
  mkdirSync(join(state, "index"), { recursive: true });
  const factory = { state, hourlyLock: join(state, "hourly.lock"), index: join(state, "index"), toReview: join(state, "index", "to-review.md") };
  const noRoot = join(scratch, "no-root");
  const moved = { ...config, root: noRoot, workspacesRoot: workspaces, libvirtPool: "nbs", projects: [{ name: "shop" }] };
  // An earlier test removed progress.md from the VM: a director file of this test.
  write(join(vmHome, "director/shop/workspaces.md"), "in the workspace\n");
  lines.length = 0;
  const status = await runPass(moved, { dryRun: false, say, keysDir, factory, now: new Date("2026-12-06T05:00:00Z") });
  assert.equal(status, 0, lines.join("\n"));
  const logs = join(workspaces, "shop-ws", "development-logs");
  // The VM file as the earlier tests left it.
  assert.match(readFileSync(join(logs, "vm-logs/agent-workflow/shop/2026-12-06_main.md"), "utf8"), /^first line\n/);
  assert.equal(readFileSync(join(logs, "state/workspaces.md"), "utf8"), "in the workspace\n");
  assert.equal(existsSync(noRoot), false, "nothing under paths.root");
  assert.ok(existsSync(factory.toReview));
});
