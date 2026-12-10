// VM-S10 (VM-R17, VM-D6, VM-Q13 answered 2026-12-09: keep the host keys): `create-vm <project> --reseed` puts the
// user's current public key into an existing VM by re-seeding it, never by recreating it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REQUIRED_TOOLS, RESEED_CHECK_COMMAND, domainReadsSeed, planReseed, reseedFailureHint, reseedTryTimeoutMs, reseedWaitOutcome } from "./create-vm-plan.mjs";
import { describeAction } from "./plan.mjs";
import { VM_SSH_OPTIONS, vmUserData } from "./vm-content.mjs";

const config = {
  hostName: "box",
  libvirtPool: "scald",
  projects: [{ name: "shop", owner: "me", repo: "shop", vm: { vcpus: 4, memoryGiB: 4, diskGiB: 40 } }],
};
const userKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAINewKey me@desk";
// An existing VM, shut off, made by create-vm: its seed, recorded host keys and push key are there.
const facts = {
  projectName: "shop",
  commands: Object.fromEntries([...REQUIRED_TOOLS, "ebtables", "iptables"].map((tool) => [tool, `/usr/bin/${tool}`])),
  pool: { path: "/vm", active: true, writable: true },
  image: null,
  domainExists: true,
  domainState: "shut off",
  seedAttached: true,
  seedDirExists: true,
  seedIsoExists: true,
  knownHostsExists: true,
  pushKeyExists: true,
  backupExists: false,
  userPublicKey: userKey,
  userPublicKeyPath: "/home/me/.ssh/id_ed25519.pub",
  userKeyUsable: true,
  hostAddress: "192.168.122.1",
  domainFiltered: true,
};
const stamp = "20261210T0100Z";
const types = (plan) => plan.actions.map((action) => action.type);
const decode = (userData) => Buffer.from(userData.match(/content: (\S+)/)[1], "base64").toString("utf8");

test("VM-R17: a re-seed keeps the old seed, writes a new one, starts the VM and waits for the new key, in that order", () => {
  const plan = planReseed(config, facts, stamp);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["keepOldSeed", "writeSeed", "startVm", "waitForReseed"]);
  assert.deepEqual(plan.actions[0].moves, [
    { from: "/vm/nbs-shop.seed", to: "/vm/nbs-shop.seed.bak-20261210T0100Z" },
    { from: "/vm/nbs-shop.seed.iso", to: "/vm/nbs-shop.seed.iso.bak-20261210T0100Z" },
  ]);
  assert.equal(plan.actions[1].dir, "/vm/nbs-shop.seed");
  assert.equal(plan.actions[1].iso, "/vm/nbs-shop.seed.iso");
  assert.equal(plan.actions[2].name, "nbs-shop");
  assert.deepEqual(plan.actions[3], {
    type: "waitForReseed",
    name: "nbs-shop",
    knownHostsFile: "/vm/nbs-shop.known_hosts",
    pushKeyFile: "/vm/nbs-shop.push.pub",
    userKeyFile: "/home/me/.ssh/id_ed25519",
    userPublicKey: userKey,
    timeoutMinutes: 10,
  });
  // VM-D19: the VM is left running; the user stops it when done.
  assert.match(plan.notes.join("\n"), /left running/);
});

test("VM-R17: only what exists of the old seed is kept aside", () => {
  assert.deepEqual(planReseed(config, { ...facts, seedDirExists: false }, stamp).actions[0].moves, [{ from: "/vm/nbs-shop.seed.iso", to: "/vm/nbs-shop.seed.iso.bak-20261210T0100Z" }]);
});

test("VM-R17, VM-Q13: the new seed has the current key, a new instance ID, keeps the VM's host keys and its push key", () => {
  const seed = planReseed(config, facts, stamp).actions[1];
  assert.match(seed.metaData, /^instance-id: nbs-shop-20261210T0100Z$/m);
  // VM-Q13 (user, 2026-12-09): cloud-init keeps the existing host keys, so the recorded known_hosts keeps checking them.
  assert.match(seed.userData, /^ssh_deletekeys: false$/m);
  const script = decode(seed.userData);
  assert.ok(script.includes(`'${userKey}' > "$home/.ssh/authorized_keys"`), script);
  // VM-D6: the first-boot script keeps the push key it made at creation.
  assert.match(script, /if \[ ! -f \/home\/agent\/\.ssh\/nbs_push \]; then/);
  // A new VM's seed is unchanged: cloud-init's default (new host keys, recorded on first contact, VM-D4).
  assert.doesNotMatch(vmUserData({ project: "shop", userPublicKey: userKey, hostAddress: "192.168.122.1" }), /ssh_deletekeys/);
});

test("VM-R17: each stop comes before any change", () => {
  const stopsOf = (changes) => {
    const plan = planReseed(config, { ...facts, ...changes }, stamp);
    assert.deepEqual(plan.actions, [], JSON.stringify(changes));
    return plan.stops.join("\n");
  };
  assert.match(stopsOf({ domainExists: false, domainState: null }), /nbs-shop doesn't exist.*without --reseed/);
  for (const state of ["running", "paused", "in shutdown", "crashed", "pmsuspended"]) {
    const stop = stopsOf({ domainState: state });
    assert.match(stop, new RegExp(`nbs-shop is ${state}`));
    assert.match(stop, /virsh --connect qemu:\/\/\/system shutdown nbs-shop/);
  }
  assert.match(stopsOf({ image: "/elsewhere/img.qcow2" }), /--image.*--reseed/);
  assert.match(stopsOf({ userPublicKey: null }), /no SSH public key of yours at \/home\/me\/\.ssh\/id_ed25519\.pub/);
  assert.match(stopsOf({ userKeyUsable: false }), /can't be used without a terminal.*ssh-add.*VM-D5/);
  assert.match(stopsOf({ knownHostsExists: false }), /\/vm\/nbs-shop\.known_hosts/);
  assert.match(stopsOf({ pushKeyExists: false }), /\/vm\/nbs-shop\.push\.pub/);
  assert.match(stopsOf({ seedAttached: false }), /nbs-shop doesn't read its seed from \/vm\/nbs-shop\.seed\.iso/);
  assert.match(stopsOf({ backupExists: true }), /\.bak-20261210T0100Z exists/);
  assert.match(stopsOf({ projectName: "nope" }), /unknown project nope/);
  assert.match(stopsOf({ hostAddress: null }), /no IPv4 address/);
});

test("VM-R17: the new actions describe themselves, the wait saying the host keys stay those recorded", () => {
  const plan = planReseed(config, facts, stamp);
  const [keep, , start, wait] = plan.actions;
  assert.match(describeAction(keep), /\/vm\/nbs-shop\.seed\.iso.*\.bak-20261210T0100Z/);
  assert.match(describeAction(start), /start nbs-shop/);
  assert.match(describeAction(wait), /nbs-shop/);
  assert.match(describeAction(wait), /\/vm\/nbs-shop\.known_hosts/);
  assert.match(describeAction(wait), /host key/);
  assert.match(describeAction(wait), /push key/);
});

test("VM-R17: whether a domain's XML reads its seed from the pool's seed ISO", () => {
  const xml = (file) => `<domain><devices><disk type='file' device='cdrom'><driver name='qemu' type='raw'/><source file='${file}'/><target dev='sda' bus='sata'/><readonly/></disk></devices></domain>`;
  assert.equal(domainReadsSeed(xml("/vm/nbs-shop.seed.iso"), "/vm/nbs-shop.seed.iso"), true);
  assert.equal(domainReadsSeed(xml("/elsewhere/nbs-shop.seed.iso"), "/vm/nbs-shop.seed.iso"), false);
  assert.equal(domainReadsSeed("<domain><devices></devices></domain>", "/vm/nbs-shop.seed.iso"), false);
});

test("VM-R13: an existing VM without the filter keeps create-vm's note on how to add it, on the --reseed path too", () => {
  const note = planReseed(config, { ...facts, domainFiltered: false }, stamp).notes.join("\n");
  assert.match(note, /nbs-shop has no clean-traffic filter/);
  assert.doesNotMatch(planReseed(config, { ...facts, domainFiltered: true }, stamp).notes.join("\n"), /clean-traffic/);
});

test("VM-R17, VM-D23: the wait's outcomes: done with the new key alone; wait before the first-boot script; a different host key or push key ends it at once", () => {
  const push = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPush nbs-shop-push";
  const expected = { userPublicKey: userKey, pushKey: `${push}\n` };
  const answer = (authorized, pushKey = push) => ({ ok: true, stdout: `${authorized}\n---\n${pushKey}\n`, stderr: "" });
  // The command reads both files, separated by a line ---.
  assert.match(RESEED_CHECK_COMMAND, /authorized_keys/);
  assert.match(RESEED_CHECK_COMMAND, /nbs_push\.pub/);
  assert.deepEqual(reseedWaitOutcome(answer(userKey), expected), { done: true });
  // The script hasn't run yet (old key still there beside, or alone): wait.
  assert.ok("wait" in reseedWaitOutcome(answer(`ssh-ed25519 AAAAOld me@desk\n${userKey}`), expected));
  // Not up yet, or the new key refused for now: wait, a refused key explained.
  assert.ok("wait" in reseedWaitOutcome({ ok: false, stdout: "", stderr: "ssh: connect to host 192.168.122.5 port 22: Connection refused" }, expected));
  assert.match(reseedWaitOutcome({ ok: false, stdout: "", stderr: "agent@192.168.122.5: Permission denied (publickey)." }, expected).wait, /refused/);
  // VM-Q13: the host keys were kept, so a different one is never waited out.
  assert.match(reseedWaitOutcome({ ok: false, stdout: "", stderr: "Host key verification failed." }, expected).fail, /host key/);
  assert.match(reseedWaitOutcome({ ok: false, stdout: "", stderr: "@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @" }, expected).fail, /host key/);
  // VM-D6: the push key is the one recorded at creation.
  assert.match(reseedWaitOutcome(answer(userKey, "ssh-ed25519 AAAAOther x"), expected).fail, /push key/);
});

test("VM-D23: an address with no recorded host key (a new lease) ends the wait too, saying so", () => {
  const outcome = reseedWaitOutcome({ ok: false, stderr: "No ED25519 host key is known for 192.168.122.9 and you have requested strict checking.\r\nHost key verification failed." }, { userPublicKey: userKey, pushKey: "x" });
  assert.match(outcome.fail, /new lease/);
});

// Risk review of VM-S10.
test("VM-R17 (review S1): a failure before the start says how to go back to the old seed; after it, that the VM keeps its new seed", () => {
  const [keep, write, start, wait] = planReseed(config, facts, stamp).actions;
  for (const action of [keep, write]) assert.match(reseedFailureHint(action), /rename.*\.bak-<stamp>.*back/s);
  for (const action of [start, wait]) {
    const hint = reseedFailureHint(action);
    assert.match(hint, /keeps its new seed/);
    assert.match(hint, /--reseed again/);
    assert.doesNotMatch(hint, /rename/);
  }
});

test("VM-R17 (review S2): each try of the wait's ssh is bounded: at most 60 s, never past the deadline, at least 5 s", () => {
  assert.equal(reseedTryTimeoutMs(10 * 60 * 1000), 60 * 1000);
  assert.equal(reseedTryTimeoutMs(20 * 1000), 20 * 1000);
  assert.equal(reseedTryTimeoutMs(1000), 5000);
  // A try that timed out is a wait, not a failure.
  assert.ok("wait" in reseedWaitOutcome({ ok: false, stderr: "" }, { userPublicKey: userKey, pushKey: "x" }));
});

test("VM-D5 (review M3): no ssh to a VM lets the user's config add host keys to a recorded file", () => {
  assert.ok(VM_SSH_OPTIONS.join(" ").includes("-o UpdateHostKeys=no"));
});

test("VM-D23 (review M5): a missing push key in the VM fails at once with the push key's message", () => {
  assert.match(RESEED_CHECK_COMMAND, /cat \.ssh\/nbs_push\.pub 2>\/dev\/null \|\| true$/);
  assert.match(reseedWaitOutcome({ ok: true, stdout: `${userKey}\n---\n` }, { userPublicKey: userKey, pushKey: "ssh-ed25519 AAAAPush x\n" }).fail, /push key/);
});
