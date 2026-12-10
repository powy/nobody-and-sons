// Fedora test environment (LNX-R7, docs/specs/LNX-any-linux-host.md, LNX-S2): a Fedora Cloud VM started from the nbs
// dev VM, where the factory's host scripts run on Fedora. Its first check: install-host shows the Fedora host's facts
// (LNX-R1). Later slices add theirs (packages, firewall, SSH server, SELinux labels).
// CHANGES THE SYSTEM: refuses to run without /etc/nbs/test-host, so never on the real host (DEV-R6).
// Opt-in and alone: it skips unless NBS_TEST_FEDORA=1, and refuses while another nested VM runs.
// Prerequisites: the nbs dev VM after `provision-vm` with testHost (DEV-R4), nested KVM, passwordless sudo, Internet
// access (the pinned Fedora Cloud image, about 600 MB, downloaded once into the pool nbs-test; dnf in the VM), 14 GiB
// free on / and on the pool's filesystem, about 2.5 GiB of free memory.
// Run in the dev VM, from the checkout, after the host copy's chain (it defines libvirt's default network):
//   NBS_TEST_FEDORA=1 node --test --test-concurrency=1 ops/lib/fedora-host.testhost.mjs
// Nothing here reaches GitHub: the code goes in as a git bundle of HEAD (DEV-D6).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LIBVIRT_URI, domainAddress, downloadVerified } from "./libvirt.mjs";
import { poolFolder } from "./libvirt-pool-plan.mjs";
import { vmPaths } from "./create-vm-plan.mjs";
import { FEDORA_IMAGE, FEDORA_POOL, fedoraSeed, runRefusals, staleFedoraImages } from "./fedora-test.mjs";
import { requireTestHost } from "./testhost-guard.mjs";
import { vmNetwork } from "./hourly-copy.mjs";

requireTestHost();

const SKIP = process.env.NBS_TEST_FEDORA === "1" ? false : "set NBS_TEST_FEDORA=1 to run the Fedora host test (LNX-R7)";
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const DOMAIN = "nbs-fedora-test";
const USER = "nbstest";
const POOL_DIR = poolFolder(FEDORA_POOL);
const IMAGE = join(POOL_DIR, FEDORA_IMAGE.file);
const OVERLAY = join(POOL_DIR, `${DOMAIN}.qcow2`);
const SEED = join(POOL_DIR, `${DOMAIN}-seed.iso`);
// One fixed scratch folder, emptied at the start: a run killed before after() leaves nothing for long (its key
// included). The lock folder makes a second run at the same time stop instead of destroying the first's VM.
const scratch = join(tmpdir(), "nbs-fedora-test");
const LOCK = join(tmpdir(), "nbs-fedora-test.lock");
const KEY = join(scratch, "id_ed25519");
const MINUTE = 60 * 1000;

const sudo = (args) => spawnSync("sudo", ["-n", ...args], { cwd: REPO, encoding: "utf8", timeout: 5 * MINUTE });
const virsh = (...args) => spawnSync("virsh", ["--connect", LIBVIRT_URI, ...args], { encoding: "utf8" });
const assertRan = (result, what) => assert.equal(result.status, 0, `${what}\n${result.stdout}\n${result.stderr}`);
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

// The VM's own test key, never an agent's nor the user's ssh config (DEV-D10, as logKeySshArgs); its host key recorded
// on first contact, on libvirt's bridge. A stalled connection ends (ServerAlive): a synchronous call can't be timed out.
const { SSH_AUTH_SOCK: _agentSocket, ...OWN_KEYS_ONLY } = process.env;
const SSH_OPTIONS = [
  "-F", "/dev/null", "-i", KEY,
  "-o", "IdentitiesOnly=yes", "-o", "IdentityAgent=none", "-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes",
  "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4",
  "-o", "StrictHostKeyChecking=accept-new", "-o", `UserKnownHostsFile=${join(scratch, "known_hosts")}`,
];
let address = null;
const inVm = (command, { timeout = 10 * 60 * 1000 } = {}) =>
  spawnSync("ssh", [...SSH_OPTIONS, `${USER}@${address}`, command], { encoding: "utf8", env: OWN_KEYS_ONLY, timeout, maxBuffer: 16 * 1024 * 1024 });
const copyIn = (source, target) => spawnSync("scp", ["-q", ...SSH_OPTIONS, source, `${USER}@${address}:${target}`], { encoding: "utf8", env: OWN_KEYS_ONLY, timeout: 10 * MINUTE });

// DEV-D7: one step per test; after a failed step the rest is skipped, never run on a half-built VM. A step counts as
// failed until its body ends well: one node:test timed out (its body still running) stops the next ones too.
let failedStep = null;
const step = (name, body, { timeout = 15 * MINUTE } = {}) =>
  test(name, { skip: SKIP, timeout }, async (t) => {
    if (failedStep) return t.skip(`an earlier step failed: ${failedStep}`);
    failedStep = name;
    await body();
    failedStep = null;
  });

// LNX-R7: the overlay and the seed removed after every run, failed or not; only the pinned image is kept.
const removeVm = () => {
  virsh("destroy", DOMAIN);
  virsh("undefine", DOMAIN, "--nvram");
  rmSync(OVERLAY, { force: true });
  rmSync(SEED, { force: true });
};

let locked = false;

// Only the run holding the lock cleans up: a run refused by the lock never touches the other run's VM or key.
after(() => {
  if (!locked) return;
  removeVm();
  rmSync(scratch, { recursive: true, force: true });
  rmSync(LOCK, { recursive: true, force: true });
});

const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    if (error.code === "EPERM") return true; // another user's process: alive
    throw error;
  }
};

// The lock: a folder holding its pid, made aside then renamed into place, so it never exists without its pid (a
// rename onto a folder that has content fails). A lock whose process is gone is taken over by renaming it aside
// first: only one run's rename can succeed, so two runs can't both take it.
const takeLock = () => {
  const mine = `${LOCK}.${process.pid}`;
  rmSync(mine, { recursive: true, force: true });
  mkdirSync(mine);
  writeFileSync(join(mine, "pid"), `${process.pid}\n`);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      renameSync(mine, LOCK);
      return;
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
    }
    let holder;
    try {
      holder = Number(readFileSync(join(LOCK, "pid"), "utf8").trim());
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      continue; // released or taken over meanwhile: try again
    }
    if (pidAlive(holder)) {
      rmSync(mine, { recursive: true, force: true });
      assert.fail(`${LOCK} is held by process ${holder}: another Fedora run is going on (if ${holder} isn't one, remove the folder)`);
    }
    const stale = `${LOCK}.stale.${process.pid}`;
    try {
      renameSync(LOCK, stale);
      // Another run may have put its own lock in place since the pid was read: that one is put back.
      if (Number(readFileSync(join(stale, "pid"), "utf8").trim()) !== holder) {
        renameSync(stale, LOCK);
        rmSync(mine, { recursive: true, force: true });
        assert.fail(`${LOCK} was just taken by another Fedora run`);
      }
      rmSync(stale, { recursive: true, force: true });
    } catch (error) {
      if (error.code !== "ENOENT") throw error; // another run took it over first: the next attempt sees its lock
    }
  }
  rmSync(mine, { recursive: true, force: true });
  assert.fail(`${LOCK}: couldn't take the lock`);
};

// MemAvailable from /proc/meminfo, in bytes.
const availableMemory = () => Number(/^MemAvailable:\s+(\d+) kB$/m.exec(readFileSync("/proc/meminfo", "utf8"))[1]) * 1024;

step("LNX-R7: the Fedora test runs alone, with room on / and the test pool's filesystem", () => {
  // Before anything (LNX-R7): alone, then the lock, then a killed run's leftovers (this test's own) removed, then
  // disk and memory measured without them; the pool is defined only after. Its folder may not exist yet: its
  // parent is measured.
  const running = virsh("list", "--name");
  assertRan(running, "virsh list");
  const others = running.stdout.split("\n").map((line) => line.trim()).filter((name) => name && name !== DOMAIN);
  assert.deepEqual(runRefusals({ runningDomains: others, free: [] }), []);
  takeLock();
  locked = true;
  removeVm();
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(scratch, { mode: 0o700 });
  const free = ["/", dirname(POOL_DIR)].map((path) => {
    const stats = statfsSync(path);
    return { path, bytes: stats.bavail * stats.bsize };
  });
  assert.deepEqual(runRefusals({ runningDomains: [], free, memoryBytes: availableMemory() }), []);
  assertRan(sudo([process.execPath, "ops/libvirt-pool.mjs", "--pool", FEDORA_POOL]), `libvirt-pool --pool ${FEDORA_POOL}`);
});

step("LNX-R7, LNX-Q5: the pinned Fedora Cloud image, verified; images of an older pin removed", async () => {
  for (const name of staleFedoraImages(readdirSync(POOL_DIR))) rmSync(join(POOL_DIR, name), { force: true });
  if (!existsSync(IMAGE)) await downloadVerified({ url: FEDORA_IMAGE.url, sha256: FEDORA_IMAGE.sha256, target: IMAGE });
  const sum = execFileSync("sha256sum", [IMAGE], { encoding: "utf8" }).split(" ")[0];
  assert.equal(sum, FEDORA_IMAGE.sha256, `${IMAGE} doesn't match its pin: move it away and run again`);
}, { timeout: 30 * 60 * 1000 });

step("LNX-R7: the Fedora VM boots from its own seed (2 GiB, host-passthrough) and answers on SSH", async () => {
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "nbs-fedora-test", "-f", KEY]);
  const publicKey = execFileSync("ssh-keygen", ["-y", "-f", KEY], { encoding: "utf8" }).trim();
  const seedDir = join(scratch, "seed");
  mkdirSync(seedDir);
  const { userData, metaData } = fedoraSeed({ user: USER, publicKey, name: DOMAIN });
  writeFileSync(join(seedDir, "user-data"), userData);
  writeFileSync(join(seedDir, "meta-data"), metaData);
  execFileSync("xorriso", ["-as", "mkisofs", "-quiet", "-output", SEED, "-volid", "cidata", "-joliet", "-rock", join(seedDir, "user-data"), join(seedDir, "meta-data")]);
  // 10G: the run fits in the 4 GiB checked for, and the overlay can't eat into the 10 kept (later slices add dnf installs).
  execFileSync("qemu-img", ["create", "-q", "-f", "qcow2", "-F", "qcow2", "-b", IMAGE, OVERLAY, "10G"]);
  for (const path of [SEED, OVERLAY]) chmodSync(path, 0o644);
  execFileSync("virt-install", [
    "--connect", LIBVIRT_URI,
    "--name", DOMAIN,
    "--transient",
    "--import",
    "--memory", "2048",
    "--vcpus", "2",
    "--cpu", "host-passthrough",
    "--os-variant", "fedora-unknown",
    "--disk", `path=${OVERLAY},format=qcow2,bus=virtio`,
    "--disk", `path=${SEED},device=cdrom`,
    "--network", "network=default,model=virtio",
    "--graphics", "none",
    "--noautoconsole",
  ], { stdio: "inherit", timeout: 5 * MINUTE });
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    address ??= domainAddress(DOMAIN);
    if (address && inVm("true", { timeout: 20 * 1000 }).status === 0) break;
    await sleep(5000);
  }
  assert.ok(address, `${DOMAIN} has no address after 10 min`);
  // Exit 2: done with recoverable errors (deprecation warnings); the status line decides.
  // --wait prints its progress dots on the status line: the status is read again, alone.
  const cloudInit = inVm("cloud-init status --wait > /dev/null; cloud-init status --long");
  assert.ok([0, 2].includes(cloudInit.status) && /^status: done$/m.test(cloudInit.stdout), `cloud-init in the Fedora VM\n${cloudInit.stdout}\n${cloudInit.stderr}`);
}, { timeout: 20 * 60 * 1000 });

step("LNX-R7: the Fedora VM has /dev/kvm (install-host needs it)", () => {
  const kvm = inVm("test -c /dev/kvm");
  assert.equal(kvm.status, 0, "no /dev/kvm in the Fedora VM: nested virtualization is off in the dev VM (kvm_intel or kvm_amd nested=1, and --cpu host-passthrough)");
});

// The test's own Node, not the factory's tarball, until a real install-host run brings that one (LNX-S5).
step("LNX-R7, DEV-D6: the checkout goes in as a git bundle of HEAD, with this test's Node", () => {
  const bundle = join(scratch, "checkout.bundle");
  execFileSync("git", ["bundle", "create", "--quiet", bundle, "HEAD"], { cwd: REPO, timeout: 5 * MINUTE });
  assertRan(copyIn(bundle, "checkout.bundle"), "copy the bundle");
  assertRan(copyIn(process.execPath, "node"), "copy Node");
  assertRan(inVm("rm -rf nbs && git clone --quiet checkout.bundle nbs && chmod 755 node && ./node --version"), "clone the bundle");
});

step("LNX-R1 on Fedora: install-host shows the Fedora host's facts; its SSH server, shared on purpose, is not in use", () => {
  const run = inVm("sudo ./node nbs/ops/install-host.mjs --host nbs-nobody-and-sons --dry-run");
  assert.doesNotMatch(`${run.stdout}${run.stderr}`, /^\s+at /m, `install-host crashed:\n${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /^This host: fedora family, packages with dnf, libvirt not installed, SSH by sshd\.service, SELinux enforcing$/m, `${run.stdout}\n${run.stderr}`);
});

// LNX-R2 on Fedora: the plan's dnf line, installed as install-host installs it, leaves no command missing. The real run
// (applyAction's dnf branch included) waits for LNX-S5 (the SSH server): until then the plan stops on Fedora, so the
// line is applied here.
const dryRun = () => {
  const run = inVm("sudo ./node nbs/ops/install-host.mjs --host nbs-nobody-and-sons --dry-run");
  assert.doesNotMatch(`${run.stdout}${run.stderr}`, /^\s+at /m, `install-host crashed:\n${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /^This host: fedora family, packages with dnf, /m, `${run.stdout}\n${run.stderr}`);
  return run;
};

step("LNX-R2 on Fedora: every Fedora name of the table is a package dnf knows (both architectures)", () => {
  const list = inVm(
    `./node --input-type=module -e 'const m = await import("./nbs/ops/lib/install-host-plan.mjs"); console.log([...new Set(["x64", "arm64"].flatMap((arch) => m.requiredCommands(arch).map((item) => m.packageFor(item.command, "fedora"))))].join(" "))'`,
  );
  assertRan(list, "the table's Fedora names");
  const names = list.stdout.trim().split(" ");
  assert.ok(names.length >= 10, list.stdout);
  for (const name of names) {
    const found = inVm(`dnf repoquery --quiet --available ${name}`, { timeout: 5 * MINUTE });
    assert.ok(found.status === 0 && found.stdout.trim() !== "", `dnf doesn't know ${name}\n${found.stdout}\n${found.stderr}`);
  }
}, { timeout: 30 * MINUTE });
step("LNX-R2 on Fedora: install-host plans the missing packages with dnf, under names dnf knows; once installed, none is missing", () => {
  const before = dryRun();
  const line = /^\s+\d+\. install with dnf: (.+)$/m.exec(before.stdout);
  assert.ok(line, `no dnf line in the plan:\n${before.stdout}\n${before.stderr}`);
  assert.doesNotMatch(before.stdout, /missing commands/);
  const packages = line[1].split(" ");
  assert.ok(packages.includes("virt-install") && packages.includes("xorriso"), line[1]);
  assertRan(inVm(`sudo dnf install -y ${packages.join(" ")}`, { timeout: 20 * MINUTE }), "dnf install");
  const after = dryRun();
  assert.doesNotMatch(after.stdout, /install with dnf|missing commands/, `${after.stdout}\n${after.stderr}`);
}, { timeout: 30 * MINUTE });

// LNX-S4b on Fedora: install-host plans libvirt's sockets, then (once libvirt answers) the network and filter config
// packages, the daemons' restart and the network's start; applied by hand as in LNX-S3 (LNX-D7). Then the network is
// active and the filter exists, which create-vm needs, and install-host has nothing left of it.
step("LNX-S4b on Fedora: install-host brings libvirt's sockets, default network and clean-traffic filter", () => {
  const first = dryRun();
  const enable = /^\s+\d+\. enable and start (.+)$/m.exec(first.stdout);
  assert.ok(enable, `no sockets to enable in the plan:\n${first.stdout}`);
  assertRan(inVm(`sudo systemctl enable --now ${enable[1]}`), "enable the sockets");
  const second = dryRun();
  assert.doesNotMatch(second.stdout, /enable and start/, second.stdout);
  const install = /^\s+\d+\. install with dnf: (.+)$/m.exec(second.stdout);
  assert.ok(install, `no config packages in the plan:\n${second.stdout}`);
  assert.deepEqual(install[1].split(" ").sort(), ["libvirt-daemon-config-network", "libvirt-daemon-config-nwfilter"]);
  const restart = /^\s+\d+\. restart (.+) if running/m.exec(second.stdout);
  assert.ok(restart, second.stdout);
  assert.match(second.stdout, /^\s+\d+\. start libvirt's network default/m);
  assertRan(
    inVm(`sudo dnf install -y ${install[1]} && sudo systemctl try-restart ${restart[1]} && sudo virsh --connect qemu:///system net-start default`, { timeout: 20 * MINUTE }),
    "the config packages, the restart, the network",
  );
  const third = dryRun();
  assert.doesNotMatch(third.stdout, /install with dnf|enable and start|if running|start libvirt's network/, third.stdout);
  const network = inVm("sudo virsh --connect qemu:///system net-info default");
  assert.match(network.stdout, /^Active:\s+yes$/m, `${network.stdout}\n${network.stderr}`);
  assertRan(inVm("sudo virsh --connect qemu:///system nwfilter-dumpxml clean-traffic"), "the clean-traffic filter");
}, { timeout: 30 * MINUTE });

// LNX-R3 on Fedora: the firewall's unit required by the separate daemons. libvirt's default network and sockets come
// from the LNX-S4b step before; nftables (vm-firewall's, not install-host's) is installed here.
step("LNX-R3 on Fedora: vm-firewall's unit is ordered before and required by virtqemud and virtnetworkd, and loaded", () => {
  assertRan(inVm("sudo dnf install -y nftables", { timeout: 20 * MINUTE }), "nftables");
  const network = inVm("sudo virsh --connect qemu:///system net-info default");
  assert.match(network.stdout, /^Active:\s+yes$/m, `libvirt's default network isn't active:\n${network.stdout}\n${network.stderr}`);
  const profile = dryRun();
  assert.match(profile.stdout, /libvirt as separate daemons/, profile.stdout);
  assertRan(inVm("sudo ./node nbs/ops/vm-firewall.mjs"), "vm-firewall");
  const shown = inVm("systemctl show --property=RequiredBy --property=Before --property=ActiveState nbs-vm-firewall.service");
  assertRan(shown, "systemctl show");
  const requiredBy = /^RequiredBy=(.*)$/m.exec(shown.stdout)?.[1].split(/\s+/) ?? [];
  const before = /^Before=(.*)$/m.exec(shown.stdout)?.[1].split(/\s+/) ?? [];
  for (const daemon of ["virtqemud.service", "virtnetworkd.service"]) {
    assert.ok(requiredBy.includes(daemon), `not required by ${daemon}:\n${shown.stdout}`);
    assert.ok(before.includes(daemon), `not ordered before ${daemon}:\n${shown.stdout}`);
  }
  assert.match(shown.stdout, /^ActiveState=active$/m);
  assertRan(inVm("sudo nft list table inet nbs_vm"), "the factory's inet table loaded");
  assertRan(inVm("sudo nft list table bridge nbs_vm"), "the factory's bridge table loaded");
}, { timeout: 30 * MINUTE });

// LNX-R3, VM-D10: the behaviour, not only the wiring. With rules that can't load, neither daemon starts, directly or by
// socket activation, and the firewall's unit is the one that failed. vm-firewall can't repair that alone (it reads the
// network through virtqemud): the good file is put back by hand, as the runbook says, then libvirt starts and
// vm-firewall has nothing left to fix. The VM is the test's own, thrown away after.
step("LNX-R3 on Fedora: with the rules broken, virtqemud and virtnetworkd don't start (fail closed); vm-firewall recovers", () => {
  const isActive = (unit) => inVm(`systemctl is-active ${unit}`).stdout.trim();
  assertRan(inVm("sudo systemctl stop virtqemud.service virtnetworkd.service nbs-vm-firewall.service"), "stop the daemons and the firewall");
  assertRan(inVm("sudo cp /etc/nbs/vm-firewall.nft /root/vm-firewall.nft.good && echo 'this is not nftables' | sudo tee /etc/nbs/vm-firewall.nft > /dev/null"), "break the rules");
  assert.notEqual(inVm("sudo systemctl start virtqemud.service").status, 0, "virtqemud started with the rules broken");
  assert.notEqual(inVm("sudo systemctl start virtnetworkd.service").status, 0, "virtnetworkd started with the rules broken");
  inVm("sudo virsh --connect qemu:///system list", { timeout: MINUTE }); // socket activation, expected to fail
  for (const unit of ["virtqemud.service", "virtnetworkd.service"]) assert.notEqual(isActive(unit), "active", `${unit} active with the rules broken`);
  assert.equal(inVm("systemctl is-failed nbs-vm-firewall.service").stdout.trim(), "failed", "the firewall's unit is the one that failed");
  assertRan(inVm("sudo cp /root/vm-firewall.nft.good /etc/nbs/vm-firewall.nft"), "put the good rules back");
  assertRan(
    inVm("sudo systemctl reset-failed nbs-vm-firewall.service virtqemud.service virtnetworkd.service virtqemud.socket virtnetworkd.socket; sudo systemctl start virtqemud.socket virtnetworkd.socket && sudo virsh --connect qemu:///system list"),
    "libvirt again",
  );
  assert.equal(isActive("virtqemud.service"), "active");
  assert.equal(isActive("nbs-vm-firewall.service"), "active");
  assertRan(inVm("sudo ./node nbs/ops/vm-firewall.mjs"), "vm-firewall after the rules were put back");
}, { timeout: 15 * MINUTE });

// LNX-R4 on Fedora: the seed's drop-in shares sshd on purpose. Without it, sshd.service is in use, and install-host
// stops without touching it. One shell moves the drop-in aside and back, so the test never loses its access.
step("LNX-R4 on Fedora: without the sharing drop-in, sshd.service is in use and install-host stops", () => {
  const run = inVm(
    "sudo mv /etc/ssh/sshd_config.d/05-nbs-test.conf /root/05-nbs-test.conf && { sudo ./node nbs/ops/install-host.mjs --host nbs-nobody-and-sons --dry-run; sudo mv /root/05-nbs-test.conf /etc/ssh/sshd_config.d/05-nbs-test.conf; }",
  );
  assert.match(run.stdout, /SSH by sshd\.service \(in use\)/, run.stdout);
  assert.match(run.stdout, /an SSH server is in use on this host \(sshd\.service\).*won't take it over/, run.stdout);
  assertRan(inVm("sudo test -f /etc/ssh/sshd_config.d/05-nbs-test.conf"), "the sharing drop-in is back");
});

// LNX-R5, LNX-D7: install-host's real run on Fedora, its dnf branch included (a package removed first), then the
// VMs' SSH server on sshd.service: sshd -T's values, the unit's drop-in, a connection on the bridge address.
step("LNX-R5, LNX-D7 on Fedora: install-host's real run sets sshd.service up for the VMs, and converges", () => {
  // LNX-S5 review: sshd is shared on purpose here (the seed's drop-in): its login settings stay the host's own.
  // sshd -T's keywords: lowercase on older OpenSSH, as written on Fedora 45 (`AuthenticationMethods any`).
  const LOGIN = /^(passwordauthentication|kbdinteractiveauthentication|permitrootlogin|authenticationmethods) .*$/gim;
  const loginSettings = () => (inVm("sudo sshd -T").stdout.match(LOGIN) ?? []).sort();
  const loginBefore = loginSettings();
  assert.equal(loginBefore.length, 4, `sshd -T before the run:\n${loginBefore.join("\n")}`);
  assertRan(inVm("sudo dnf remove -y xorriso", { timeout: 10 * MINUTE }), "remove a package install-host must bring back");
  const real = inVm("sudo ./node nbs/ops/install-host.mjs --host nbs-nobody-and-sons", { timeout: 30 * MINUTE });
  assertRan(real, "install-host's real run");
  assert.match(real.stdout, /install with dnf: (.+ )?xorriso\b/, real.stdout);
  assert.doesNotMatch(real.stdout, /fix \/etc\/ssh\/sshd_config\.d/, "Fedora's sshd_config.d (700) is never loosened");
  assertRan(inVm("true"), "the test's own SSH access, kept through sshd's restart (LNX-R4)");
  assertRan(inVm("command -v xorriso"), "xorriso installed by install-host");
  const again = inVm("sudo ./node nbs/ops/install-host.mjs --host nbs-nobody-and-sons", { timeout: 30 * MINUTE });
  assertRan(again, "install-host's second real run");
  const last = dryRun();
  assert.doesNotMatch(last.stdout, /Cannot continue|^\s+\d+\. /m, `install-host has more to do:\n${last.stdout}`);
  const xml = inVm("sudo virsh --connect qemu:///system net-dumpxml default").stdout;
  const bridge = /<ip address='([\d.]+)'/.exec(xml)?.[1];
  assert.ok(bridge, xml);
  const settings = inVm("sudo sshd -T");
  assertRan(settings, "sshd -T");
  // Shared on 0.0.0.0 (the seed's drop-in), sshd listens there, which reaches the bridge; never the bridge alone.
  assert.match(settings.stdout, /^listenaddress 0\.0\.0\.0:22$/im, settings.stdout);
  assert.doesNotMatch(settings.stdout, new RegExp(`^listenaddress ${bridge.replaceAll(".", "\\.")}:22$`, "mi"), "the bridge's address beside 0.0.0.0 locks the host's users out");
  // LNX-D15: shared, factory is allowed from the VMs' subnet only (the push below comes from it).
  const subnet = vmNetwork(xml);
  assert.ok(subnet, xml);
  assert.match(settings.stdout, new RegExp(`^allowusers factory@${subnet.replaceAll(".", "\\.")}$`, "im"), settings.stdout);
  assert.doesNotMatch(settings.stdout, /^allowusers factory$/im, "factory from every address sshd serves");
  assert.deepEqual(loginSettings(), loginBefore, "the host's login settings, unchanged by the factory (shared on purpose)");
  assertRan(inVm("sudo test -f /etc/ssh/sshd_config.d/10-nbs.conf && ! sudo grep -Eiq '^(PasswordAuthentication|KbdInteractiveAuthentication|PermitRootLogin|AuthenticationMethods)' /etc/ssh/sshd_config.d/10-nbs.conf"), "no login settings in the factory's shared file");
  const unit = inVm("systemctl show sshd.service -p After -p Restart -p RestartUSec -p StartLimitIntervalUSec").stdout;
  assert.match(unit, /^After=.*virtnetworkd\.service/m, unit);
  assert.match(unit, /^Restart=on-failure$/m, unit);
  assert.match(unit, /^RestartUSec=5s$/m, unit);
  assert.match(unit, /^StartLimitIntervalUSec=0$/m, unit);
  assert.equal(inVm("systemctl is-enabled sshd.service").stdout.trim(), "enabled");
  assert.equal(inVm("systemctl is-active sshd.service").stdout.trim(), "active");
  assertRan(inVm(`ssh-keyscan -T 10 ${bridge}`), "sshd answers on the bridge address");
  const login = inVm(`ssh -F /dev/null -o BatchMode=yes -o IdentityAgent=none -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null factory@${bridge} true`);
  assert.notEqual(login.status, 0);
  assert.match(login.stderr, /Permission denied \([^)]*publickey[^)]*\)/, login.stderr);
  // Shared on purpose, factory is key-only because its password is locked (useradd --system, no password).
  const shadow = inVm("sudo getent shadow factory").stdout.split(":")[1] ?? "";
  assert.match(shadow, /^[!*]/, "factory's password is locked");
}, { timeout: 75 * MINUTE });

// LNX-R6 on Fedora (SELinux enforcing): install-host labelled factory's .ssh ssh_home_t with a rule that survives a
// relabel. Then a real push through the gate, as a VM makes it: from a network namespace plugged into libvirt's bridge
// by a veth pair (DEV-D11, LNX-R7), so it comes in through the bridge and the nbs_vm rules, with a push key
// authorized by authorize-vm, into a bare repo made at the forced command's path (a push needs no add-project). The
// namespace is removed after the step, failed or not; the repo and the key go with the VM, thrown away after the run.
const PUSH_NS = "nbs-vm-push";
step("LNX-R6 on Fedora: factory's .ssh labelled ssh_home_t; a VM's push through the gate works while enforcing", () => {
  assert.equal(inVm("getenforce").stdout.trim(), "Enforcing");
  assert.match(inVm("sudo ls -Zd /var/lib/factory/.ssh").stdout, /:ssh_home_t:/);
  assert.match(inVm("sudo semanage fcontext -l -C").stdout, /^\/var\/lib\/factory\/\\\.ssh\(\/\.\*\)\?\s.*:ssh_home_t:/m, "a local rule, kept across a relabel");
  const relabel = inVm("sudo restorecon -Rnv /var/lib/factory/.ssh");
  assertRan(relabel, "restorecon -Rnv");
  assert.equal(relabel.stdout.trim(), "", "a relabel changes nothing");
  // A VM's push key where create-vm saves it, then authorize-vm.
  const pushKey = vmPaths(poolFolder("default"), "sample").pushKey;
  assertRan(
    inVm(`rm -rf ~/vm-push ~/vm-push.pub ~/push-src && ssh-keygen -q -t ed25519 -N '' -C nbs-test-push -f ~/vm-push && sudo mkdir -p "${dirname(pushKey)}" && sudo cp ~/vm-push.pub "${pushKey}"`),
    "a VM's push key where create-vm saves it",
  );
  assertRan(inVm("sudo ./node nbs/ops/authorize-vm.mjs sample --host nbs-nobody-and-sons"), "authorize-vm");
  assert.match(inVm("sudo ls -Z /var/lib/factory/.ssh/authorized_keys").stdout, /:ssh_home_t:/, "authorize-vm's rewritten file keeps the label");
  // The bare repo at the path the forced command allows (the gate's own rule: a target ending in .git, or <root>/sample.git).
  const keyBody = inVm("cat ~/vm-push.pub").stdout.trim().split(" ")[1];
  const line = inVm("sudo cat /var/lib/factory/.ssh/authorized_keys").stdout.split("\n").find((candidate) => candidate.includes(keyBody)) ?? "";
  const target = /command="git-gate sample (\S+)"/.exec(line)?.[1];
  assert.ok(target, `no forced command for the key:\n${line}`);
  const repo = target.endsWith(".git") ? target : `${target}/sample.git`;
  assertRan(inVm(`sudo install -d -o factory -g factory -m 750 "${dirname(repo)}" && sudo -u factory git init -q --bare --initial-branch=main "${repo}"`), "the bare repo, as factory");
  // The VM stand-in: a namespace whose veth peer is a port of libvirt's bridge, with an address of the VMs' network.
  const xml = inVm("sudo virsh --connect qemu:///system net-dumpxml default").stdout;
  const bridgeName = /<bridge name='([^']+)'/.exec(xml)?.[1];
  const bridge = /<ip address='([\d.]+)' netmask='255\.255\.255\.0'/.exec(xml)?.[1];
  assert.ok(bridgeName && bridge, `libvirt's network, a /24 expected:\n${xml}`);
  const standIn = bridge.replace(/\.\d+$/, ".250");
  const removeNamespace = () => inVm(`sudo ip netns delete ${PUSH_NS} 2>/dev/null; sudo ip link delete ${PUSH_NS}0 2>/dev/null; true`);
  removeNamespace();
  try {
    assertRan(
      inVm(
        [
          `sudo ip netns add ${PUSH_NS}`,
          `sudo ip link add ${PUSH_NS}0 type veth peer name eth0 netns ${PUSH_NS}`,
          `sudo ip link set ${PUSH_NS}0 master ${bridgeName} up`,
          `sudo ip netns exec ${PUSH_NS} ip addr add ${standIn}/24 dev eth0`,
          `sudo ip netns exec ${PUSH_NS} ip link set eth0 up`,
          `sudo ip netns exec ${PUSH_NS} ip link set lo up`,
        ].join(" && "),
      ),
      "the VM stand-in on the bridge",
    );
    // libvirt's bridge runs STP: a new port listens and learns for a few seconds before it forwards (ARP unanswered
    // until then reads as "No route to host"). Wait for it, then for sshd to answer from the namespace.
    const ready = inVm(
      `for i in $(seq 1 30); do sudo bridge link show dev ${PUSH_NS}0 | grep -q 'state forwarding' && sudo ip netns exec ${PUSH_NS} timeout 3 bash -c '</dev/tcp/${bridge}/22' && exit 0; sleep 1; done; sudo bridge link show dev ${PUSH_NS}0; sudo ip netns exec ${PUSH_NS} ip neigh; sudo nft list ruleset | grep -n 'reject\\|drop' | head -40; exit 1`,
    );
    assertRan(ready, "the stand-in reaches sshd on the bridge");
    assertRan(
      inVm("git init -q ~/push-src && cd ~/push-src && GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid git commit -q --allow-empty -m 'LNX-S6 push'"),
      "a commit to push",
    );
    const ssh = `ssh -F /dev/null -i /home/${USER}/vm-push -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=20`;
    const push = inVm(`sudo ip netns exec ${PUSH_NS} runuser -u ${USER} -- env GIT_SSH_COMMAND='${ssh}' git -C /home/${USER}/push-src push factory@${bridge}:${repo} HEAD:refs/heads/feat/lnx-s6-check`);
    assertRan(push, "the push through the gate, from the bridge");
    const pushed = inVm(`sudo -u factory git --git-dir "${repo}" rev-parse refs/heads/feat/lnx-s6-check`).stdout.trim();
    assert.equal(pushed, inVm("git -C ~/push-src rev-parse HEAD").stdout.trim(), "the commit is in factory's repo");
  } finally {
    removeNamespace();
  }
}, { timeout: 15 * MINUTE });
