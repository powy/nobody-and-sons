// PRN-S8 (PRN-R11): nbs project remove: the VM and its disk files go only once the mailbox holds every branch of the VM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine } from "./nbs-plan.mjs";
import { describeAction, formatPlan } from "./plan.mjs";
import { parseVmBranches, planProjectRemove, vmBranchesScript } from "./project-remove-plan.mjs";

const SHA = (digit) => digit.repeat(40);
const FILES = [
  { path: "/pool/nbs-shop.qcow2", kind: "file" },
  { path: "/pool/nbs-shop.seed", kind: "dir" },
  { path: "/pool/nbs-shop.seed.iso", kind: "file" },
  { path: "/pool/nbs-shop.push.pub", kind: "file" },
  { path: "/pool/nbs-shop.known_hosts", kind: "file" },
];
const ANSWER = `branch ${SHA("a")} refs/heads/main\nbranch ${SHA("b")} refs/heads/feat/x\nend\n`;
const clean = () => ({
  domainState: "running",
  vm: parseVmBranches(ANSWER),
  checks: [
    { name: "main", sha: SHA("a"), contained: true },
    { name: "feat/x", sha: SHA("b"), contained: true },
  ],
  files: FILES,
  mailbox: "/home/me/work/shop-ws/development-buffer.git",
});

test("PRN-R11: nbs project remove <project> [--dry-run] is parsed; a project is required", () => {
  assert.deepEqual(parseCommandLine(["project", "remove", "shop", "--dry-run"]), { ok: true, help: false, command: "project", action: "remove", target: "shop", host: undefined, dryRun: true });
  assert.equal(parseCommandLine(["project", "remove"]).ok, false);
});

test("PRN-R11: the VM is asked, in one read-only call, for its branches, its worktrees' uncommitted work and its stashes", () => {
  const script = vmBranchesScript("shop");
  assert.match(script, /for-each-ref --format='branch %\(objectname\) %\(refname\)' refs\/heads\//);
  assert.match(script, /worktree list --porcelain/);
  assert.match(script, /status --porcelain/);
  assert.match(script, /stash list/);
  assert.match(script, /~\/shop|shop\/\.git/);
  assert.match(script, /echo end$/, "an end marker: a cut answer is never read as complete");
  assert.doesNotMatch(script, /\b(push|commit|reset|checkout|rm)\b/, "reads only");
});

test("PRN-R11: the VM's answer is read into branches, dirty worktrees and stashes; a cut or odd answer is an error, never a guess", () => {
  assert.deepEqual(parseVmBranches(ANSWER), { ok: true, checkout: true, branches: [{ name: "main", sha: SHA("a") }, { name: "feat/x", sha: SHA("b") }], dirty: [], stash: false });
  const busy = parseVmBranches(`branch ${SHA("a")} refs/heads/main\ndirty /home/agent/shop\nstash\nend\n`);
  assert.deepEqual([busy.dirty, busy.stash], [["/home/agent/shop"], true]);
  assert.deepEqual(parseVmBranches("no-checkout\nend\n"), { ok: true, checkout: false, branches: [], dirty: [], stash: false });
  assert.equal(parseVmBranches(`branch ${SHA("a")} refs/heads/main\n`).ok, false, "no end marker");
  assert.equal(parseVmBranches(`branch nothex refs/heads/main\nend\n`).ok, false);
  assert.equal(parseVmBranches(`branch ${SHA("a")} refs/heads/../../etc\nend\n`).ok, false, "a name never passed to git on the host");
  assert.equal(parseVmBranches(`branch ${SHA("a")} refs/heads/-x\nend\n`).ok, false);
  assert.equal(parseVmBranches(`branch ${SHA("a")} refs/heads/a\u001bb\nend\n`).ok, false);
});

test("PRN-R11: every branch in the mailbox: the domain stopped, undefined, then its files removed; mailbox and archive kept", () => {
  const plan = planProjectRemove("shop", clean());
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, [
    { type: "destroyDomain", name: "nbs-shop" },
    { type: "undefineDomain", name: "nbs-shop" },
    { type: "removeVmFile", path: "/pool/nbs-shop.qcow2", recursive: false },
    { type: "removeVmFile", path: "/pool/nbs-shop.seed", recursive: true },
    { type: "removeVmFile", path: "/pool/nbs-shop.seed.iso", recursive: false },
    { type: "removeVmFile", path: "/pool/nbs-shop.push.pub", recursive: false },
    { type: "removeVmFile", path: "/pool/nbs-shop.known_hosts", recursive: false },
  ]);
  const notes = plan.notes.join("\n");
  assert.match(notes, /kept.*development-buffer\.git.*archive/s, "PRN-D10");
  assert.match(notes, /authorized_keys.*nbs-shop|authorized_keys.*shop/s, "the gate's line for this VM, to remove by hand");
  assert.match(notes, /checked: 2 branches/);
});

test("PRN-R11: a branch the mailbox lacks (or holds behind) refuses, naming each with its tip; nothing is removed", () => {
  const facts = clean();
  const plan = planProjectRemove("shop", { ...facts, checks: [facts.checks[0], { ...facts.checks[1], contained: false }] });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /feat\/x \(bbbbbbb\)/);
  assert.match(plan.stops.join("\n"), /push/);
});

test("PRN-R11: a check that can't be made refuses, saying why: libvirt, the VM off or gone, its checkout, a branch not checked", () => {
  const stop = (facts) => planProjectRemove("shop", { ...clean(), ...facts });
  for (const [facts, reason] of [
    [{ domainState: null, domainError: "failed to connect" }, /libvirt.*failed to connect/s],
    [{ domainState: "shut off" }, /nbs start shop/],
    [{ vm: { ok: false, error: "ssh: timed out" } }, /ssh: timed out/],
    [{ vm: parseVmBranches("no-checkout\nend\n") }, /no checkout/],
    [{ checks: [{ name: "main", sha: SHA("a"), contained: null, error: "mailbox unreadable" }] }, /main.*mailbox unreadable/s],
  ]) {
    const plan = stop(facts);
    assert.deepEqual(plan.actions, [], JSON.stringify(facts));
    assert.match(plan.stops.join("\n"), reason);
  }
});

test("PRN-R11, PRN-D13: a VM whose domain is already gone can't be checked: refused, its files named for removal by hand", () => {
  const plan = planProjectRemove("shop", { ...clean(), domainState: null, vm: null, checks: [] });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /domain.*gone|no VM/s);
  assert.match(plan.stops.join("\n"), /nbs-shop\.qcow2/);
  assert.match(plan.stops.join("\n"), /by hand/);
});

test("PRN-D17: uncommitted work or a stash in the VM refuses too: it would go with the disk", () => {
  const dirty = planProjectRemove("shop", { ...clean(), vm: parseVmBranches(`branch ${SHA("a")} refs/heads/main\ndirty /home/agent/shop-worktrees/feat-x\nend\n`), checks: [{ name: "main", sha: SHA("a"), contained: true }] });
  assert.deepEqual(dirty.actions, []);
  assert.match(dirty.stops.join("\n"), /uncommitted.*shop-worktrees\/feat-x/s);
  const stashed = planProjectRemove("shop", { ...clean(), vm: parseVmBranches(`branch ${SHA("a")} refs/heads/main\nstash\nend\n`), checks: [{ name: "main", sha: SHA("a"), contained: true }] });
  assert.match(stashed.stops.join("\n"), /stash/);
});

test("PRN-R11: a branch of the VM not checked at all is never taken as contained", () => {
  const plan = planProjectRemove("shop", { ...clean(), checks: [clean().checks[0]] });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /feat\/x/);
});

test("PRN-R11: only the files that exist are removed; a domain already off is not stopped again", () => {
  const plan = planProjectRemove("shop", { ...clean(), files: FILES.slice(0, 1) });
  assert.deepEqual(plan.actions.map((action) => action.type), ["destroyDomain", "undefineDomain", "removeVmFile"]);
});

test("PRN-R11: every action is described for the dry run", () => {
  const text = formatPlan("nbs project remove shop", planProjectRemove("shop", clean()));
  assert.match(text, /virsh destroy nbs-shop/);
  assert.match(text, /virsh undefine nbs-shop/);
  assert.match(text, /\/pool\/nbs-shop\.seed/);
  assert.match(describeAction({ type: "removeVmFile", path: "/pool/nbs-shop.seed", recursive: true }), /folder/);
});
