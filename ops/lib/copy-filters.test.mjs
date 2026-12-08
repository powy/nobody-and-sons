import { test } from "node:test";
import assert from "node:assert/strict";
import { receiverFilterArgs } from "./copy-filters.mjs";
import { LOG_MODULES } from "./log-serve.mjs";
import { copyArgs, planVmCopy } from "./hourly-copy.mjs";
import { REQUIRED_TOOLS, planPullLogs, pullSources, rsyncArgs } from "./pull-logs-plan.mjs";

const DIRECTOR_RULES = [
  "--filter=+ /.git/",
  "--filter=- /.git/config",
  "--filter=- /.git/config.worktree",
  "--filter=- /.git/hooks/***",
  "--filter=- /.git/info/***",
  "--filter=- /.git/modules/***",
  "--filter=- /.git/worktrees/***",
  "--filter=- /.git/rebase-merge/***",
  "--filter=- /.git/rebase-apply/***",
  "--filter=- /.git/sequencer/***",
  "--filter=- /.git/commondir",
  "--filter=- /.git/objects/info/alternates",
  "--filter=- /.git/objects/info/http-alternates",
  "--filter=+ /.git/HEAD",
  "--filter=- .git",
  "--filter=- HEAD",
  "--filter=- .gitattributes",
  "--filter=- .lfsconfig",
];

test("VM-Q8: the director's folder keeps its own repo's history, without git's command-bearing files", () => {
  assert.deepEqual(receiverFilterArgs({ directorRepo: true }), DIRECTOR_RULES);
});

test("VM-Q8: the log folders keep no repo at all: every .git and every HEAD left out", () => {
  assert.deepEqual(receiverFilterArgs({ directorRepo: false }), ["--filter=- .git", "--filter=- HEAD", "--filter=- .gitattributes", "--filter=- .lfsconfig"]);
});

const keys = { key: "/k/id", knownHostsFile: "/k/known_hosts" };

test("VM-Q8, HRLY-R6: the hourly copy filters each module, the director's as its repo", () => {
  for (const module of LOG_MODULES("shop")) {
    const args = copyArgs({ address: "192.168.122.50", keys, module, dest: "/a", stamp: "20261207T190000Z" });
    const expected = receiverFilterArgs({ directorRepo: module.to === "state" });
    const at = args.indexOf(expected[0]);
    assert.ok(at >= 0, module.module);
    assert.deepEqual(args.slice(at, at + expected.length), expected, module.module);
    assert.ok(args.indexOf("--rsh") > at, "the filters come before the source and destination");
  }
});

test("VM-Q8, VM-D9: pull-vm-logs filters each source the same way", () => {
  for (const source of pullSources("shop")) {
    const args = rsyncArgs({ address: "192.168.122.50", knownHostsFile: "/k", source, dest: "/a", stamp: "20261207T190000Z" });
    const expected = receiverFilterArgs({ directorRepo: source.to === "state" });
    const at = args.indexOf(expected[0]);
    assert.ok(at >= 0, source.to);
    assert.deepEqual(args.slice(at, at + expected.length), expected, source.to);
  }
});

test("VM-Q8: never --trust-sender: the receiver must check the sender's list against its rules", () => {
  const all = [
    ...LOG_MODULES("shop").flatMap((module) => copyArgs({ address: "192.168.122.50", keys, module, dest: "/a", stamp: "s" })),
    ...pullSources("shop").flatMap((source) => rsyncArgs({ address: "192.168.122.50", knownHostsFile: "/k", source, dest: "/a", stamp: "s" })),
  ];
  assert.ok(!all.includes("--trust-sender"));
});

// VM-Q8: what was copied before the filters stays (nothing is deleted): the plans say where, never run git there.

const hourlyFacts = {
  domain: "running",
  address: "192.168.122.50",
  keyExists: true,
  knownHostsExists: true,
  freeBytes: 50 * 1024 ** 3,
  historyExists: false,
  existingDirs: LOG_MODULES("shop").map(({ to }) => `/a/${to}`),
};

test("VM-Q8: an archive holding a .git/config copied before the filters: the hourly copy goes on and says so", () => {
  const plan = planVmCopy({ project: "shop", archive: "/a", stamp: "s", keys, facts: { ...hourlyFacts, gitConfigCopied: true } });
  assert.equal(plan.copies.length, 3);
  assert.match(plan.note, /\/a\/state\/\.git\/config/);
  assert.match(plan.note, /never run git/i);
  assert.equal(planVmCopy({ project: "shop", archive: "/a", stamp: "s", keys, facts: { ...hourlyFacts, gitConfigCopied: false } }).note, undefined);
});

test("VM-Q8: pull-vm-logs says the same of its folder", () => {
  const config = { hostName: "box", root: "/srv/nbs", libvirtPool: "scald", projects: [{ name: "shop", owner: "me", repo: "shop" }] };
  const facts = {
    projectName: "shop",
    commands: Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, `/usr/bin/${tool}`])),
    domainRunning: true,
    address: "192.168.122.50",
    knownHostsFile: "/vm/k",
    knownHostsExists: true,
    userKeyUsable: true,
    dest: { path: "/srv/nbs/archive/shop", exists: true, writable: true, explicit: false },
    existingDirs: [],
    poolError: null,
    freeBytes: 50 * 1024 ** 3,
    historyPath: "/srv/nbs/archive/shop/history/s",
    historyExists: false,
    gitConfigCopied: true,
  };
  const plan = planPullLogs(config, facts, "s");
  assert.deepEqual(plan.stops, []);
  assert.ok(plan.notes.some((note) => /\/srv\/nbs\/archive\/shop\/state\/\.git\/config/.test(note) && /never run git/i.test(note)), plan.notes.join("\n"));
});
