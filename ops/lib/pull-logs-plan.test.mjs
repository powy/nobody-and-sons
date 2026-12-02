import { test } from "node:test";
import assert from "node:assert/strict";
import { REQUIRED_TOOLS, defaultDest, planPullLogs, pullSources, rsyncArgs } from "./pull-logs-plan.mjs";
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
};
const stamp = "20261202T1400Z";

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
  for (const flag of ["--backup", `--suffix=.~${stamp}~`, "--no-links", "--max-size=200M", "--ignore-missing-args"]) assert.ok(args.includes(flag), flag);
  assert.match(args.at(-3), /BatchMode=yes .*StrictHostKeyChecking=yes .*UserKnownHostsFile=\/vm\/k .*ForwardAgent=no/);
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
});
