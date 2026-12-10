// PRN-S8 (PRN-R11, PRN-D17): nbs project remove: the VM and its disk files go only once the mailbox holds every branch
// of the VM and nothing else in it holds work.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine } from "./nbs-plan.mjs";
import { describeAction, formatPlan } from "./plan.mjs";
import { parseUnpulled, parseVmBranches, planProjectRemove, recheckResult, runRemoveActions, unpulledScript, vmBranchesScript } from "./project-remove-plan.mjs";

const SHA = (digit) => digit.repeat(40);
const FILES = [
  { path: "/pool/nbs-shop.qcow2", kind: "file" },
  { path: "/pool/nbs-shop.seed", kind: "dir" },
  { path: "/pool/nbs-shop.seed.iso", kind: "file" },
  { path: "/pool/nbs-shop.push.pub", kind: "file" },
  { path: "/pool/nbs-shop.known_hosts", kind: "file" },
];
const ANSWER = `branch ${SHA("a")} refs/heads/main\nbranch ${SHA("b")} refs/heads/feat/x\nend\n`;
const IDLE = { ok: true, value: { repo: true, goals: true, director: false, branch: "main", clean: true } };
const clean = () => ({
  workspaces: true,
  domainState: "running",
  probe: IDLE,
  vm: parseVmBranches(ANSWER),
  staging: { ok: true },
  checks: [
    { name: "main", sha: SHA("a"), contained: true },
    { name: "feat/x", sha: SHA("b"), contained: true },
  ],
  pool: "/pool",
  files: FILES,
  mailbox: "/home/me/work/exchange/shop/mailbox.git",
  hostFile: "config/hosts/box.json",
});
const plan = (facts) => planProjectRemove("shop", { ...clean(), ...facts });
const stopsOf = (facts) => {
  const result = plan(facts);
  assert.deepEqual(result.actions, [], `no action when refused: ${JSON.stringify(facts)}`);
  assert.ok(result.stops.length, `refused: ${JSON.stringify(facts)}`);
  return result.stops.join("\n");
};

test("PRN-R11: nbs project remove <project> [--dry-run] is parsed; a project is required", () => {
  assert.deepEqual(parseCommandLine(["project", "remove", "shop", "--dry-run"]), { ok: true, help: false, command: "project", action: "remove", target: "shop", host: undefined, dryRun: true });
  assert.equal(parseCommandLine(["project", "remove"]).ok, false);
});

test("PRN-R11: the VM is asked, read-only, for its branches, each worktree's uncommitted work and detached HEAD, its stashes", () => {
  const script = vmBranchesScript("shop");
  assert.match(script, /for-each-ref --format='branch %\(objectname\) %\(refname\)' refs\/heads\//);
  assert.match(script, /worktree list --porcelain/);
  assert.match(script, /status --porcelain/);
  assert.match(script, /symbolic-ref/);
  assert.match(script, /stash list/);
  assert.match(script, /echo end$/, "an end marker, printed only once every read succeeded (B3: the integration test runs it)");
  // Arbiter-approved change (the earlier /\b(push|commit|reset|checkout|rm|prune|gc)\b/ also matched the no-checkout
  // answer line): git's writing subcommands on any git line, the shell's own deleting or moving commands anywhere.
  assert.doesNotMatch(script, /\bgit\b[^\n]*\s(push|commit|reset|checkout|switch|restore|clean|rm|prune|gc|update-ref|fetch|pull|merge|rebase|drop|pop|clear|apply|remove|add)\b/, "git only reads");
  assert.doesNotMatch(script, /(^|[\s;&|({])(rm|mv|truncate)\s/m, "no shell command that deletes or moves");
});

test("PRN-R11: the VM's answer is read into branches, dirty worktrees, detached HEADs and stashes; a cut or odd answer is an error", () => {
  assert.deepEqual(parseVmBranches(ANSWER), { ok: true, checkout: true, branches: [{ name: "main", sha: SHA("a") }, { name: "feat/x", sha: SHA("b") }], dirty: [], detached: [], stash: false });
  const busy = parseVmBranches(`branch ${SHA("a")} refs/heads/main\ndirty /home/agent/shop\ndetached /home/agent/shop wt ${SHA("c")} off-branch\nstash\nend\n`);
  assert.deepEqual([busy.dirty, busy.detached, busy.stash], [["/home/agent/shop"], [{ tree: "/home/agent/shop wt", sha: SHA("c"), onBranch: false }], true]);
  assert.deepEqual(parseVmBranches("no-checkout\nend\n"), { ok: true, checkout: false, branches: [], dirty: [], detached: [], stash: false });
  for (const odd of [
    `branch ${SHA("a")} refs/heads/main\n`, // no end marker
    `branch nothex refs/heads/main\nend\n`,
    `branch ${SHA("a")} refs/heads/../../etc\nend\n`, // a name never passed to git on the host
    `branch ${SHA("a")} refs/heads/-x\nend\n`,
    `branch ${SHA("a")} refs/heads/a\u001bb\nend\n`,
    `warning: ignoring broken ref refs/heads/bad\nbranch ${SHA("a")} refs/heads/main\nend\n`, // a branch git skipped
    `detached /x ${SHA("c")} maybe\nend\n`,
  ]) {
    assert.equal(parseVmBranches(odd).ok, false, JSON.stringify(odd));
  }
});

test("PRN-R11: all checks pass: logs pulled, the VM read again, then the domain stopped, undefined, its files removed", () => {
  const result = plan({});
  assert.deepEqual(result.stops, []);
  assert.deepEqual(result.actions, [
    { type: "pullLogs", name: "nbs-shop", project: "shop" },
    { type: "recheckRemove", name: "nbs-shop", project: "shop" },
    { type: "destroyDomain", name: "nbs-shop" },
    { type: "undefineDomain", name: "nbs-shop" },
    { type: "removeVmFile", path: "/pool/nbs-shop.qcow2", recursive: false },
    { type: "removeVmFile", path: "/pool/nbs-shop.seed", recursive: true },
    { type: "removeVmFile", path: "/pool/nbs-shop.seed.iso", recursive: false },
    { type: "removeVmFile", path: "/pool/nbs-shop.push.pub", recursive: false },
    { type: "removeVmFile", path: "/pool/nbs-shop.known_hosts", recursive: false },
  ]);
  const notes = result.notes.join("\n");
  assert.match(notes, /kept.*mailbox\.git.*archive/s, "PRN-D10");
  assert.match(notes, /authorized_keys.*shop/s, "the gate's line for this VM, to remove by hand");
  assert.match(notes, /config\/hosts\/box\.json/, "the project's entry, to remove by hand");
  assert.match(notes, /checked: 2 branches/);
});

test("PRN-R11: a branch the mailbox lacks (or holds behind) refuses, naming each with its tip", () => {
  const stops = stopsOf({ checks: [clean().checks[0], { ...clean().checks[1], contained: false }] });
  assert.match(stops, /feat\/x \(bbbbbbb\)/);
  assert.match(stops, /push/);
});

test("PRN-R11 (m1): the VM's main, or a name the hook refuses, can't be pushed: the advice is to move its commits to a branch it accepts", () => {
  const stops = stopsOf({ checks: [{ ...clean().checks[0], contained: false }, clean().checks[1]] });
  assert.match(stops, /main \(aaaaaaa\)/);
  assert.match(stops, /main.*(hook|can't be pushed).*branch/s);
  const odd = stopsOf({ vm: parseVmBranches(`branch ${SHA("d")} refs/heads/wip\nend\n`), checks: [{ name: "wip", sha: SHA("d"), contained: false }] });
  assert.match(odd, /wip \(ddddddd\).*(hook|can't be pushed)/s);
});

test("PRN-R11: a check that can't be made refuses, saying why", () => {
  for (const [facts, reason] of [
    [{ domainState: null, domainError: "failed to connect" }, /failed to connect/],
    [{ domainState: "shut off" }, /nbs start shop/],
    [{ probe: { ok: false, error: "ssh: timed out" } }, /ssh: timed out/],
    [{ vm: { ok: false, error: "the VM's answer was cut short" } }, /cut short/],
    [{ vm: parseVmBranches("no-checkout\nend\n") }, /no checkout/],
    [{ checks: [{ name: "main", sha: SHA("a"), contained: null, error: "staging unreadable" }, clean().checks[1]] }, /main.*staging unreadable/s],
  ]) {
    assert.match(stopsOf(facts), reason);
  }
});

test("PRN-R11 (m3): a VM paused, shutting down or crashed is refused: bring it back to running", () => {
  for (const state of ["paused", "in shutdown", "crashed"]) assert.match(stopsOf({ domainState: state }), new RegExp(`${state}.*running`, "s"));
});

test("PRN-R11 (B5, ADR-0015): the mailbox is read only through factory's bundle and the staging repo; any failure there refuses", () => {
  for (const error of [
    "factory's bundle: the mailbox /w/development-buffer.git has no branch yet: nothing to bundle",
    "factory's bundle: sudo: a password is required",
    "the mailbox's bundle fails git's checks: fatal: index-pack failed",
  ]) {
    assert.ok(stopsOf({ staging: { ok: false, error }, checks: [] }).includes(error), error);
  }
});

test("PRN-R11 (B5): the old layout has no bundle to read the mailbox through (ADR-0015): refused, naming the split layout", () => {
  assert.match(stopsOf({ workspaces: false }), /needs the split layout/);
});

test("PRN-R11, PRN-D13: a VM whose domain is already gone can't be checked: refused, its files named for removal by hand", () => {
  const stops = stopsOf({ domainState: null, probe: null, vm: null, staging: null, checks: [] });
  assert.match(stops, /domain.*gone/s);
  assert.match(stops, /nbs-shop\.qcow2/);
  assert.match(stops, /by hand/);
});

test("PRN-D17 (B1): a director running, its service enabled, or a stop scheduled refuses: it could commit after the check", () => {
  const withProbe = (value) => ({ probe: { ok: true, value: { ...IDLE.value, ...value } } });
  assert.match(stopsOf(withProbe({ director: true })), /director.*nbs director stop shop/s);
  assert.match(stopsOf(withProbe({ service: true, enabled: true })), /enabled.*nbs director stop shop/s);
  assert.match(stopsOf(withProbe({ stopAt: "Tue 2026-12-08 18:00:00 UTC" })), /--cancel/);
  assert.match(stopsOf(withProbe({ stopRunning: true })), /--cancel/);
});

test("PRN-D17: uncommitted work or a stash in the VM refuses too: it would go with the disk", () => {
  const one = { checks: [{ name: "main", sha: SHA("a"), contained: true }] };
  assert.match(stopsOf({ ...one, vm: parseVmBranches(`branch ${SHA("a")} refs/heads/main\ndirty /home/agent/shop-worktrees/feat-x\nend\n`) }), /uncommitted.*shop-worktrees\/feat-x/s);
  assert.match(stopsOf({ ...one, vm: parseVmBranches(`branch ${SHA("a")} refs/heads/main\nstash\nend\n`) }), /stash/);
});

test("PRN-D17 (B4): a detached HEAD on no branch refuses; one contained in a branch of the VM (all checked) doesn't", () => {
  const one = { checks: [{ name: "main", sha: SHA("a"), contained: true }] };
  assert.match(stopsOf({ ...one, vm: parseVmBranches(`branch ${SHA("a")} refs/heads/main\ndetached /home/agent/shop ${SHA("c")} off-branch\nend\n`) }), /detached.*\/home\/agent\/shop.*ccccccc/s);
  const onBranch = plan({ ...one, vm: parseVmBranches(`branch ${SHA("a")} refs/heads/main\ndetached /home/agent/shop ${SHA("a")} on-branch\nend\n`) });
  assert.deepEqual(onBranch.stops, []);
});

test("PRN-R11: a branch of the VM not checked at all, or checked at another tip, is never taken as contained", () => {
  assert.match(stopsOf({ checks: [clean().checks[0]] }), /feat\/x/);
  assert.match(stopsOf({ checks: [clean().checks[0], { ...clean().checks[1], sha: SHA("e") }] }), /feat\/x/);
});

test("PRN-R11 (m4): only the VM's own five names in the pool are removed; any other path refuses", () => {
  assert.equal(plan({ files: FILES.slice(0, 1) }).actions.filter((action) => action.type === "removeVmFile").length, 1, "only the files that exist");
  assert.match(stopsOf({ files: [...FILES, { path: "/pool/nbs-shop2.qcow2", kind: "file" }] }), /nbs-shop2\.qcow2/);
  assert.match(stopsOf({ files: [{ path: "/elsewhere/nbs-shop.qcow2", kind: "file" }] }), /elsewhere/);
});

test("PRN-D17 (B2): the run stops at the first failed action: a failed log copy never reaches the destroy", () => {
  const done = [];
  const failing = runRemoveActions(plan({}).actions, (action) => (action.type === "pullLogs" ? { ok: false, error: "sudo systemctl start nbs-hourly.service ended with 1" } : (done.push(action.type), { ok: true })));
  assert.deepEqual(failing, { ok: false, error: "sudo systemctl start nbs-hourly.service ended with 1", done: [] });
  assert.deepEqual(done, []);
  const all = runRemoveActions(plan({}).actions, (action) => (done.push(action.type), { ok: true }));
  assert.equal(all.ok, true);
  assert.deepEqual(done.slice(0, 3), ["pullLogs", "recheckRemove", "destroyDomain"]);
});

test("PRN-D17 (B1): the second check, right before the destroy, refuses on whatever changed since the first", () => {
  assert.deepEqual(recheckResult("shop", clean()), { ok: true });
  const changed = [
    // a commit on feat/x since the first check, not in the mailbox
    { vm: parseVmBranches(`branch ${SHA("a")} refs/heads/main\nbranch ${SHA("f")} refs/heads/feat/x\nend\n`), checks: [clean().checks[0], { name: "feat/x", sha: SHA("f"), contained: false }] },
    // a director started since
    { probe: { ok: true, value: { ...IDLE.value, director: true } } },
    // a new untracked file
    { vm: parseVmBranches(`${ANSWER.replace("end\n", "")}dirty /home/agent/shop\nend\n`) },
    // the VM no longer answers
    { probe: { ok: false, error: "ssh: timed out" } },
  ];
  for (const facts of changed) {
    const result = recheckResult("shop", { ...clean(), ...facts });
    assert.equal(result.ok, false, JSON.stringify(facts));
    assert.match(result.error, /changed|again|second check/);
  }
});

test("PRN-D17 (B1): a failed second check never reaches the destroy", () => {
  const done = [];
  const result = runRemoveActions(plan({}).actions, (action) => (action.type === "recheckRemove" ? { ok: false, error: "second check: feat/x changed" } : (done.push(action.type), { ok: true })));
  assert.equal(result.ok, false);
  assert.deepEqual(done, ["pullLogs"]);
});

// Added after the risk review (new tests; the approved ones are unchanged).

test("PRN-D17 (review B3): the VM is asked, read-only, which files pull-vm-logs would leave: over its cap, links, special files", () => {
  const script = unpulledScript("shop");
  for (const folder of [".agent-workflow/logs/", ".claude/projects/", "director/shop/"]) assert.ok(script.includes(`'${folder}'`), folder);
  assert.match(script, /-size \+200M/);
  assert.match(script, /! -type f ! -type d/);
  assert.match(script, /echo end$/);
  assert.doesNotMatch(script, /(^|[\s;&|({])(rm|mv|truncate)\s|-delete|-exec/m, "reads only");
});

test("PRN-D17 (review B3): its answer is read; a cut one or an unusual name is an error", () => {
  assert.deepEqual(parseUnpulled("dotfiles noise\nnbs-unpulled-begin\n.claude/projects/x/big.jsonl\nend\n"), { ok: true, paths: [".claude/projects/x/big.jsonl"] });
  assert.deepEqual(parseUnpulled("nbs-unpulled-begin\nend\n"), { ok: true, paths: [] });
  assert.equal(parseUnpulled("nbs-unpulled-begin\n.claude/x\n").ok, false);
  assert.equal(parseUnpulled(".claude/x\nend\n").ok, false, "no begin marker");
  assert.equal(parseUnpulled("nbs-unpulled-begin\na\u001bb\nend\n").ok, false);
});

test("PRN-D17 (review B3): a file pull-vm-logs would leave refuses (raw logs are never deleted), as does a list not made", () => {
  assert.match(stopsOf({ unpulled: { ok: true, paths: [".claude/projects/x/big.jsonl"] } }), /big\.jsonl.*by hand/s);
  assert.match(stopsOf({ unpulled: { ok: false, error: "cut short" } }), /cut short/);
  // LOGS-D6: the hourly copy leaves them, pull-vm-logs is gone.
  assert.doesNotMatch(stopsOf({ unpulled: { ok: true, paths: [".claude/projects/x/big.jsonl"] } }), /pull-vm-logs/);
  assert.doesNotMatch(stopsOf({ unpulled: { ok: false, error: "cut short" } }), /pull-vm-logs/);
  assert.deepEqual(plan({ unpulled: { ok: true, paths: [] } }).stops, []);
});

test("PRN-D17 (review m2): a checkout with no branch has nothing shown safe: refused", () => {
  assert.match(stopsOf({ vm: parseVmBranches("end\n"), checks: [] }), /no branch/);
});

test("PRN-R11: every action is described for the dry run", () => {
  const text = formatPlan("nbs project remove shop", plan({}));
  assert.match(text, /sudo systemctl start nbs-hourly\.service/);
  assert.doesNotMatch(text, /pull-vm-logs/);
  assert.match(text, /again/);
  assert.match(text, /virsh destroy nbs-shop/);
  assert.match(text, /virsh undefine nbs-shop/);
  assert.match(describeAction({ type: "removeVmFile", path: "/pool/nbs-shop.seed", recursive: true }), /folder/);
});

test("VM-R17 (review of VM-S10, M4): the seeds a re-seed kept (.bak-<stamp>) go with the VM; another .bak name refuses", () => {
  const kept = [{ path: "/pool/nbs-shop.seed.bak-20261210T0100Z", kind: "dir" }, { path: "/pool/nbs-shop.seed.iso.bak-20261210T0100Z", kind: "file" }];
  const removed = plan({ files: [...FILES, ...kept] });
  assert.deepEqual(removed.stops, []);
  const actions = removed.actions.filter((action) => action.type === "removeVmFile");
  assert.deepEqual(actions.slice(-2), [
    { type: "removeVmFile", path: "/pool/nbs-shop.seed.bak-20261210T0100Z", recursive: true },
    { type: "removeVmFile", path: "/pool/nbs-shop.seed.iso.bak-20261210T0100Z", recursive: false },
  ]);
  assert.match(stopsOf({ files: [...FILES, { path: "/pool/nbs-shop.seed.bak-old", kind: "dir" }] }), /nbs-shop\.seed\.bak-old/);
  assert.match(stopsOf({ files: [...FILES, { path: "/pool/nbs-shop2.seed.bak-20261210T0100Z", kind: "dir" }] }), /nbs-shop2/);
});
