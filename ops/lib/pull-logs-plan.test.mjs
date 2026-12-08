import { test } from "node:test";
import assert from "node:assert/strict";
import { MIN_FREE_BYTES, REQUIRED_TOOLS, archiveOf, defaultDest, planPullLogs, pullSources, rsyncArgs, runStamp } from "./pull-logs-plan.mjs";
import { describeAction } from "./plan.mjs";

const config = { hostName: "box", root: "/srv/nbs", libvirtPool: "scald", projects: [{ name: "shop", owner: "me", repo: "shop" }] };
const facts = {
  projectName: "shop",
  commands: Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, `/usr/bin/${tool}`])),
  domainRunning: true,
  address: "192.168.122.50",
  knownHostsFile: "/vm/nbs-shop.known_hosts",
  knownHostsExists: true,
  userKeyUsable: true,
  dest: { path: "/srv/nbs/archive/shop", exists: true, writable: true, explicit: false },
  existingDirs: ["/srv/nbs/archive/shop/state"],
  poolError: null,
  freeBytes: 50 * 1024 ** 3,
  historyPath: "/srv/nbs/archive/shop/history/20261202T140005Z",
  historyExists: false,
};
const stamp = "20261202T140005Z";

test("VM-R10: the logs, Claude Code's raw transcripts and the director files go to the project's archive folder", () => {
  assert.deepEqual(pullSources("shop"), [
    { from: ".agent-workflow/logs/", to: "vm-logs/agent-workflow" },
    { from: ".claude/projects/", to: "vm-logs/claude" },
    { from: "director/shop/", to: "state" },
  ]);
  assert.equal(defaultDest("/srv/nbs", "shop"), "/srv/nbs/archive/shop");
});

test("VM-R10: missing archive sub-folders are created, then one copy per source", () => {
  const plan = planPullLogs(config, facts, stamp);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => [action.type, action.path ?? action.name]), [
    ["makeDir", "/srv/nbs/archive/shop/vm-logs/agent-workflow"],
    ["makeDir", "/srv/nbs/archive/shop/vm-logs/claude"],
    ["pullFromVm", "nbs-shop"],
    ["pullFromVm", "nbs-shop"],
    ["pullFromVm", "nbs-shop"],
  ]);
});

test("VM-D9: copies only — no deletion, changed files keep their previous copy, links skipped, size capped, no forwarding", () => {
  const args = rsyncArgs({ address: "192.168.122.50", knownHostsFile: "/vm/k", source: pullSources("shop")[2], dest: "/a", stamp });
  assert.ok(!args.some((arg) => /^--(delete|remove-source-files)/.test(arg)));
  for (const flag of ["--backup", `--backup-dir=/a/history/${stamp}/state`, "--no-links", "--no-inc-recursive", "--timeout=120", "--max-size=200M", "--info=skip1", "--ignore-missing-args"]) assert.ok(args.includes(flag), flag);
  assert.ok(!args.some((arg) => arg.startsWith("--suffix")), "backup names are never chosen inside a tree the VM writes into");
  assert.match(args.at(-3), /BatchMode=yes .*ServerAliveInterval=15 .*StrictHostKeyChecking=yes .*ForwardAgent=no .*UserKnownHostsFile=\/vm\/k$/);
  assert.deepEqual(args.slice(-2), ["agent@192.168.122.50:director/shop/", "/a/state/"]);
});

test("VM-R10: a folder given with --dest is created when missing", () => {
  const plan = planPullLogs(config, { ...facts, dest: { path: "/home/me/arch", exists: false, writable: false, explicit: true }, existingDirs: [] }, stamp);
  assert.deepEqual(plan.stops, []);
  assert.equal(plan.actions.filter((action) => action.type === "makeDir").length, 3);
});

test("VM-R10: the plan shows the exact rsync command", () => {
  const description = describeAction(planPullLogs(config, facts, stamp).actions[2]);
  assert.match(description, /^copy from nbs-shop: rsync --recursive .* "ssh -o BatchMode=yes .*" agent@192\.168\.122\.50:\.agent-workflow\/logs\/ \/srv\/nbs\/archive\/shop\/vm-logs\/agent-workflow\/$/);
});

test("VM-R10: stops before anything when the VM, its host key, your key or the archive folder is not ready", () => {
  const stop = (changes) => planPullLogs(config, { ...facts, ...changes }, stamp).stops[0];
  assert.match(stop({ projectName: "nope" }), /unknown project nope/);
  assert.match(stop({ domainRunning: false, address: null }), /nbs-shop is not running/);
  assert.match(stop({ address: null }), /no IPv4 address/);
  assert.match(stop({ knownHostsExists: false }), /no recorded host key/);
  assert.match(stop({ userKeyUsable: false }), /ssh-add/);
  assert.match(stop({ dest: { ...facts.dest, exists: false } }), /run install-host and add-project first, or give another folder with --dest/);
  assert.match(stop({ dest: { ...facts.dest, writable: false } }), /not writable/);
  assert.match(stop({ commands: { ...facts.commands, rsync: null } }), /missing tools: rsync/);
  assert.match(stop({ poolError: "not found", knownHostsFile: null, knownHostsExists: false }), /libvirt pool scald: not found \(is your user in group libvirt\?\)/);
  assert.match(stop({ freeBytes: MIN_FREE_BYTES - 1 }), /MiB free .* at least 5 GiB needed/);
  assert.match(stop({ historyExists: true }), /history\/20261202T140005Z already exists: wait a second/);
});

test("VM-D9: each run's history folder is named to the second, so two runs never share one", () => {
  assert.equal(runStamp(new Date("2026-12-02T14:00:05.678Z")), "20261202T140005Z");
  assert.notEqual(runStamp(new Date("2026-12-02T14:00:05Z")), runStamp(new Date("2026-12-02T14:00:06Z")));
});

test("WS-R3, WS-S3c: with the setting, the default archive folder is the project's development-logs, and the note says so", () => {
  assert.equal(archiveOf({ root: "/srv/nbs", workspacesRoot: "/home/me/work" }, "shop"), "/home/me/work/shop-ws/development-logs");
  assert.equal(archiveOf({ root: "/srv/nbs" }, "shop"), "/srv/nbs/archive/shop", "without the setting, as before");
  const dest = "/home/me/work/shop-ws/development-logs";
  const plan = planPullLogs({ ...config, workspacesRoot: "/home/me/work" }, { ...facts, dest: { ...facts.dest, path: dest, workspace: true } }, stamp);
  assert.ok(plan.notes.includes(`archive folder: ${dest} (the project's workspace)`), plan.notes.join("\n"));
  assert.ok(planPullLogs(config, facts, stamp).notes.includes("archive folder: /srv/nbs/archive/shop (from the config root)"), "without the setting, as before");
});
