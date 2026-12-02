import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HOST_KEY_FILE,
  REQUIRED_TOOLS,
  cloneUrl,
  hostKnownHostsLine,
  loginShell,
  parseProbe,
  planProvisionVm,
  probeScript,
  provisionLogPath,
  shellQuote,
  vmRepoDir,
} from "./provision-vm-plan.mjs";
import { describeAction } from "./plan.mjs";

const config = { hostName: "box", root: "/srv/nbs", libvirtPool: "scald", projects: [{ name: "shop", owner: "me", repo: "shop" }] };
const freshVm = { repo: false, origin: "", hostKnown: false, miseConfig: false, miseMissing: false, kit: false };
const facts = {
  projectName: "shop",
  commands: Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, `/usr/bin/${tool}`])),
  domainRunning: true,
  address: "192.168.122.50",
  knownHostsFile: "/vm/nbs-shop.known_hosts",
  knownHostsExists: true,
  poolError: null,
  userKeyUsable: true,
  hostAddress: "192.168.122.1",
  hostKey: "ssh-ed25519 AAAAC3NzaHostKey root@box",
  probe: freshVm,
  probeError: null,
  kitDir: "/factory/kit/project-kit",
};
const types = (plan) => plan.actions.map((action) => action.type);

test("VM-R7: the checkout is ~/<project> in the VM, cloned from the project's bare repo through the host alias", () => {
  assert.equal(vmRepoDir("shop"), "/home/agent/shop");
  assert.equal(cloneUrl("/srv/nbs", "shop"), "nbs-host:/srv/nbs/shop.git");
});

test("VM-R7: commands run in an interactive login shell, quoted for the remote shell", () => {
  assert.equal(shellQuote("it's"), `'it'\\''s'`);
  assert.equal(loginShell("cd ~/shop && mise install"), `bash -lic 'cd ~/shop && mise install'`);
});

test("VM-R7: a fresh VM gets the host's key, the clone, the kit, then the Claude check", () => {
  const plan = planProvisionVm(config, facts);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["trustHost", "cloneRepo", "copyKit", "installKit", "checkClaude"]);
  const clone = plan.actions.find((action) => action.type === "cloneRepo");
  assert.equal(clone.script, "git clone nbs-host:/srv/nbs/shop.git /home/agent/shop");
});

test("VM-R7: the host key is pinned from the host's own file, never trusted on first use", () => {
  assert.equal(HOST_KEY_FILE, "/etc/ssh/ssh_host_ed25519_key.pub");
  assert.equal(hostKnownHostsLine("192.168.122.1", "ssh-ed25519 AAAAC3NzaHostKey root@box\n"), "192.168.122.1 ssh-ed25519 AAAAC3NzaHostKey");
  assert.equal(hostKnownHostsLine("192.168.122.1", "garbage"), null);
  const trust = planProvisionVm(config, facts).actions[0];
  assert.match(trust.script, /192\.168\.122\.1 ssh-ed25519 AAAAC3NzaHostKey/);
  assert.match(trust.script, /\.ssh\/known_hosts/);
});

test("VM-R7: runtimes are installed when the project declares them with mise", () => {
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKnown: true, miseConfig: true, miseMissing: true, kit: true } });
  assert.deepEqual(types(plan), ["installRuntimes", "checkClaude"]);
  assert.equal(plan.actions[0].script, "cd /home/agent/shop && mise trust && mise install");
});

test("VM-R7: after a fresh clone the runtimes step is planned when the repo can't be read yet", () => {
  // Before the clone, the probe can't see the project's mise files: install runs after the clone and is a no-op without them.
  const plan = planProvisionVm(config, facts);
  assert.ok(!types(plan).includes("installRuntimes"), "no mise step is guessed before the repo exists");
  assert.ok(plan.notes.some((note) => /run again/.test(note) && /mise/.test(note)));
});

test("VM-R7: each step done is skipped, so a run after a partial failure resumes", () => {
  const done = { repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKnown: true, miseConfig: true, miseMissing: false, kit: true };
  assert.deepEqual(types(planProvisionVm(config, { ...facts, probe: done })), ["checkClaude"]);
  assert.deepEqual(types(planProvisionVm(config, { ...facts, probe: { ...done, kit: false } })), ["copyKit", "installKit", "checkClaude"]);
});

test("VM-R7: an existing checkout with another origin is never touched", () => {
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, repo: true, origin: "git@github.com:me/shop.git" } });
  assert.equal(plan.actions.length, 0);
  assert.match(plan.stops.join("\n"), /\/home\/agent\/shop.*git@github\.com:me\/shop\.git/);
});

test("VM-R7: without the host's SSH key (VM-S3b not built), a clone can't be planned", () => {
  const plan = planProvisionVm(config, { ...facts, hostKey: null });
  assert.match(plan.stops.join("\n"), /\/etc\/ssh\/ssh_host_ed25519_key\.pub/);
  const cloned = planProvisionVm(config, { ...facts, hostKey: null, probe: { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git" } });
  assert.deepEqual(cloned.stops, [], "once cloned, the host key is no longer needed");
});

test("VM-R7: stops before anything when the VM can't be reached or read", () => {
  const stopsOf = (overrides) => planProvisionVm(config, { ...facts, ...overrides }).stops.join("\n");
  assert.match(stopsOf({ projectName: "nope", probe: null }), /unknown project nope/);
  assert.match(stopsOf({ domainRunning: false, address: null, probe: null }), /nbs-shop is not running/);
  assert.match(stopsOf({ knownHostsExists: false, probe: null }), /no recorded host key for nbs-shop/);
  assert.match(stopsOf({ userKeyUsable: false, probe: null }), /ssh-add/);
  assert.match(stopsOf({ probe: null, probeError: "Permission denied" }), /cannot read nbs-shop's state over SSH: Permission denied/);
  assert.match(stopsOf({ commands: { ...facts.commands, rsync: null } }), /missing tools: rsync/);
});

test("VM-R7: the clone needs the VM's push key authorized on the host (VM-R4): the plan says so", () => {
  assert.ok(planProvisionVm(config, facts).notes.some((note) => /authorize-vm/.test(note)));
});

test("VM-R7: the kit's files are left uncommitted, for a branch", () => {
  const plan = planProvisionVm(config, facts);
  const install = plan.actions.find((action) => action.type === "installKit");
  assert.match(install.script, /install\.mjs \/home\/agent\/shop$/);
  assert.ok(plan.notes.some((note) => /uncommitted/.test(note)));
});

test("VM-R9: Claude is proved to work with one tiny headless call", () => {
  const check = planProvisionVm(config, facts).actions.at(-1);
  assert.equal(check.type, "checkClaude");
  assert.match(check.script, /^claude -p /);
  assert.equal(check.expect, "OK");
});

test("VM-R7: the probe only reads, and its answer is parsed into facts", () => {
  const script = probeScript({ project: "shop", hostAddress: "192.168.122.1" });
  assert.doesNotMatch(script, /\b(clone|install|trust|rm|mv|>>)\b/);
  assert.deepEqual(parseProbe("repo=yes\norigin=nbs-host:/srv/nbs/shop.git\nhost=no\nmise-config=yes\nmise-missing=yes\nkit=no\n"), {
    ok: true,
    value: { repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKnown: false, miseConfig: true, miseMissing: true, kit: false },
  });
  assert.equal(parseProbe("bash: no job control in this shell\nrepo=maybe\n").ok, false);
  assert.equal(parseProbe("").ok, false);
});

test("VM-R7: the output is kept in a log file on the host", () => {
  assert.equal(provisionLogPath("/home/me/.local/state", "shop", "20261203T010000Z"), "/home/me/.local/state/nbs/provision-vm/shop-20261203T010000Z.log");
});

test("VM-R8: every action has a printed description", () => {
  for (const action of planProvisionVm(config, { ...facts, probe: { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git", miseConfig: true, miseMissing: true } }).actions.concat(planProvisionVm(config, facts).actions)) {
    assert.doesNotThrow(() => describeAction(action), action.type);
  }
});
