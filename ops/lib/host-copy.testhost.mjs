// Test-host run (DEV-R7, spec docs/specs/DEV-test-host-profile.md, DEV-S3 and DEV-S4): the factory's host scripts
// run for real in the host copy inside the nbs dev VM, in the order of a real host install, then a test VM under it:
// prune (PRN-R4), base image, create-vm, authorize-vm, provision-vm up to the Claude login, a push through the gate, the
// firewall.
// The steps depend on each other, so they stay in this one file (node --test runs files in parallel) and
// a failed step skips the ones after it (DEV-D7).
// CHANGES THE SYSTEM: refuses to run without /etc/nbs/test-host, so never on the real host (DEV-R6).
// Prerequisite: the nbs dev VM after `provision-vm` with testHost (DEV-R4); passwordless sudo; Internet
// access (install-host downloads the factory's Node, vm-firewall asks OpenDNS for the public address, the base image
// build downloads Ubuntu's cloud image and the pinned tools); about 2.5 GiB of free memory for one nested VM at a
// time. The first run builds the copy's base image (11 min in the dev VM; build-base-image stops a build after 45 min);
// later runs reuse it while its sources are unchanged (DEV-Q7, DEV-D12). Each run recreates the test VM.
// Nothing here reaches GitHub.
// Run in the dev VM, from the checkout: node --test --test-concurrency=1 "ops/**/*.testhost.mjs"
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { homedir, hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.mjs";
import { TABLES } from "./firewall-content.mjs";
import { parsePoolPath } from "./base-image-plan.mjs";
import { newestBaseImage, vmPaths } from "./create-vm-plan.mjs";
import { AUTHORIZED_KEYS, ENGINE_LINK, FACTORY, NODE_BIN, OPT_BASE, VM_KEYS_DIR, projectPaths } from "./layout.mjs";
import { logKeyPaths, logKeySshArgs } from "./vm-log-key-plan.mjs";
import { LIBVIRT_URI, domainAddress } from "./libvirt.mjs";
import { vmName, vmSshOptions } from "./vm-content.mjs";
import { INNER_NETWORK, SSH_DROPIN_FILE, SSH_SOCKET_DROPIN_FILE, shellQuote, sshDropinContent, sshSocketDropinContent } from "./provision-vm-plan.mjs";
import { MANAGED_SETTINGS } from "./base-image-content.mjs";
import { SANDBOX_PROOF_SOURCE } from "./general-review-image.ts";
import { GUARD_CHECK_COMMAND, GUARD_SAMPLE_COMMAND } from "./vm-claude-settings.mjs";
import { defaultGoals } from "./director-goals.mjs";
import { requireTestHost } from "./testhost-guard.mjs";

requireTestHost();

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const HOST_NAME = "nbs-nobody-and-sons";
// The copy finds its host file by hostname, with no --host: anything else would read another host's config.
assert.equal(hostname(), HOST_NAME, `this VM is ${hostname()}, not ${HOST_NAME}`);

const loaded = loadConfig(join(REPO, "config"), HOST_NAME);
assert.ok(loaded.ok, JSON.stringify(loaded.errors));
const { config } = loaded;
const project = config.projects[0];
const { bareRepo } = projectPaths(config.root, project.name);

const sudo = (args, { cwd = REPO } = {}) => spawnSync("sudo", ["-n", ...args], { cwd, encoding: "utf8" });
// The scripts run with this test's Node, as a user would run them with sudo before /opt/nbs exists.
const script = (name, ...args) => sudo([process.execPath, `ops/${name}.mjs`, ...args]);
// From /: factory can't enter agent's home.
const asFactory = (...args) => sudo(["-u", FACTORY, "-H", ...args], { cwd: "/" });
const assertRan = (result, what) => assert.equal(result.status, 0, `${what}\n${result.stdout}\n${result.stderr}`);
const git = (...args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8" }).trim();
// No ssh-agent: the copy uses its own test key alone, never keys a forwarded agent may hold (DEV-D10).
const { SSH_AUTH_SOCK: _agentSocket, ...NO_AGENT } = process.env;
// VM-R16: create-vm writes the user's SSH entry; here into a scratch folder (test-only override, like the director's
// NBS_DIRECTOR_UNIT_TEMPLATE), never into this dev VM's own ~/.ssh, which holds its push alias.
const SCRATCH_SSH = mkdtempSync("/tmp/nbs-ssh-entry-");
const OWN_KEYS_ONLY = { ...NO_AGENT, NBS_SSH_DIR: SCRATCH_SSH };
const REAL_SSH_CONFIG = join(homedir(), ".ssh", "config");
const realSshConfigBefore = existsSync(REAL_SSH_CONFIG) ? readFileSync(REAL_SSH_CONFIG, "utf8") : null;
// The scripts that run as the user (create-vm, provision-vm, build-base-image): agent plays the user (DEV-D10).
const asUser = (name, ...args) => spawnSync(process.execPath, [`ops/${name}.mjs`, ...args], { cwd: REPO, encoding: "utf8", env: OWN_KEYS_ONLY, maxBuffer: 64 * 1024 * 1024 });
const virsh = (...args) => spawnSync("virsh", ["--connect", LIBVIRT_URI, ...args], { encoding: "utf8" });

// DEV-D7: one step per test; after a failed step the rest is skipped, never run on a half-built copy.
let failedStep = null;
const step = (name, body) =>
  test(name, async (t) => {
    // WS-D15: never beside the migration's run, which moves this copy (node --test runs files in parallel).
    if (process.env.NBS_TEST_MIGRATION === "1") return t.skip("NBS_TEST_MIGRATION=1: the migration's run is asked; run this file without it");
    if (failedStep) return t.skip(`an earlier step failed: ${failedStep}`);
    try {
      await body(t);
    } catch (error) {
      failedStep = name;
      throw error;
    }
  });

// The VM's own address: the one on the default route's interface, where the user and the host reach agent.
const ownAddress = () => {
  const device = execFileSync("ip", ["-4", "route", "show", "default"], { encoding: "utf8" }).match(/\bdev (\S+)/)?.[1];
  assert.ok(device, "no IPv4 default route");
  const address = execFileSync("ip", ["-4", "-o", "addr", "show", "dev", device, "scope", "global"], { encoding: "utf8" }).match(/\binet (\d+\.\d+\.\d+\.\d+)\//)?.[1];
  assert.ok(address, `no IPv4 address on ${device}`);
  return address;
};

// The first bytes the SSH server sends: proof that the socket accepted and sshd started for this address.
const sshBanner = (host) =>
  new Promise((resolve, reject) => {
    const socket = connect({ host, port: 22, timeout: 5000 });
    socket.once("data", (data) => {
      socket.destroy();
      resolve(data.toString("utf8"));
    });
    socket.once("timeout", () => {
      socket.destroy();
      reject(new Error(`${host}:22: no banner within 5 s`));
    });
    socket.once("close", () => reject(new Error(`${host}:22: closed without a banner`)));
    socket.once("error", reject);
  });

// sshd's settings for a connection of `user` to `address`, as `sshd -T` resolves them (Match blocks included).
const sshdSettingsFor = (user, address) => {
  const result = sudo(["sshd", "-T", "-C", `user=${user},host=test,addr=${address},laddr=${address},lport=22`]);
  assertRan(result, "sshd -T");
  return result.stdout;
};

const socketActive = () => spawnSync("systemctl", ["is-active", "ssh.socket"], { encoding: "utf8" }).stdout.trim() === "active";

const assertAgentKeepsSsh = async () => {
  const address = ownAddress();
  assert.match(await sshBanner(address), /^SSH-2\.0-/, `no SSH server on ${address}:22`);
  assert.match(sshdSettingsFor("agent", address), /^allowusers agent$/m, "agent is no longer allowed");
  assert.ok(socketActive(), "ssh.socket is not active");
};

// A dry run that plans nothing, given `tries` chances: vm-firewall asks OpenDNS each time, and one lost
// answer changes its rules.
const assertNothingToDo = (name, args = [], tries = 1) => {
  const result = script(name, ...args, "--dry-run");
  const nothing = result.status === 0 && /^Nothing to do\.$/m.test(result.stdout);
  if (!nothing && tries > 1) return assertNothingToDo(name, args, tries - 1);
  assertRan(result, `${name} --dry-run`);
  assert.match(result.stdout, /^Nothing to do\.$/m, result.stdout);
};

let scratch;
after(() => scratch && rmSync(scratch, { recursive: true, force: true }));
after(() => rmSync(SCRATCH_SSH, { recursive: true, force: true }));

step("DEV-R7: agent's SSH drop-ins are in place before anything restarts sshd (DEV-R4, DEV-D5)", () => {
  // Without them, install-host's bridge address on port 22 would fail ssh.socket and lock agent out.
  assert.equal(readFileSync(SSH_DROPIN_FILE, "utf8"), sshDropinContent(), `${SSH_DROPIN_FILE}: run provision-vm again`);
  assert.equal(readFileSync(SSH_SOCKET_DROPIN_FILE, "utf8"), sshSocketDropinContent(), `${SSH_SOCKET_DROPIN_FILE}: run provision-vm again`);
  assert.ok(socketActive(), "ssh.socket is not active: run provision-vm again");
});

step("DEV-R7: install-host sets up the copy, and a second run plans nothing", () => {
  assertRan(script("install-host"), "install-host");
  assertNothingToDo("install-host");
});

step("LNX-R1: install-host shows this Ubuntu host's profile; its SSH server is not \"in use\" (10-nbs.conf, and DEV-R4's sharing drop-in)", () => {
  const result = script("install-host", "--dry-run");
  assertRan(result, "install-host --dry-run");
  assert.match(result.stdout, /^This host: debian family, packages with apt-get, libvirt as libvirtd, SSH by ssh\.socket, SELinux disabled$/m, result.stdout);
});

step("HRLY-R8: install-host made the test project's log key in factory's home, 700/600, its public half published", () => {
  const keys = logKeyPaths(project.name);
  const mode = (path) => sudo(["stat", "-c", "%U:%G %a %F", path]).stdout.trim();
  assert.equal(mode(VM_KEYS_DIR), "factory:factory 700 directory");
  assert.equal(mode(keys.dir), "factory:factory 700 directory");
  assert.equal(mode(keys.key), "factory:factory 600 regular file");
  assert.equal(mode(keys.published), "root:root 644 regular file");
  assert.match(readFileSync(keys.published, "utf8"), new RegExp("^ssh-ed25519 \\S+ nbs-log-copy:" + project.name + "\n$"));
});

step("DEV-R7: the copy's SSH server listens on the inner bridge and allows factory (VM-D17)", async () => {
  const bridge = INNER_NETWORK.address.replaceAll(".", "\\.");
  // The socket's own bind, from install-host's ListenAddress: 0.0.0.0 alone would also answer on the bridge.
  const listen = spawnSync("systemctl", ["show", "ssh.socket", "--property=Listen", "--value"], { encoding: "utf8" }).stdout;
  assert.match(listen, new RegExp(`(^|\\s)${bridge}:22\\b`), listen);
  assert.match(await sshBanner(INNER_NETWORK.address), /^SSH-2\.0-/);
  const settings = sshdSettingsFor(FACTORY, INNER_NETWORK.address);
  assert.match(settings, new RegExp(`^listenaddress ${bridge}:22$`, "m"));
  assert.match(settings, /^allowusers factory$/m);
});

step("DEV-R7: agent's SSH still works after the host install (DEV-R4 drop-in, DEV-D5)", async () => {
  await assertAgentKeepsSsh();
});

step("DEV-R7: add-project adds the test project, its bare repo seeded from this checkout without GitHub", () => {
  assertRan(script("add-project", project.name), "add-project");
  // DEV-D6: the gate refuses main (pre-receive), so factory fetches it from a bundle, as nbs pr --sync's wrapper does.
  // In /tmp itself: factory must reach the bundle. Forced, so a rerun follows the checkout wherever it moved.
  scratch = mkdtempSync("/tmp/nbs-seed-");
  chmodSync(scratch, 0o755);
  const bundle = join(scratch, "checkout.bundle");
  git("bundle", "create", "--quiet", bundle, "HEAD");
  chmodSync(bundle, 0o644);
  assertRan(asFactory("git", `--git-dir=${bareRepo}`, "fetch", "--quiet", bundle, "+HEAD:refs/heads/main"), "seed main");
  const main = asFactory("git", `--git-dir=${bareRepo}`, "rev-parse", "refs/heads/main");
  assertRan(main, "rev-parse main");
  assert.equal(main.stdout.trim(), git("rev-parse", "HEAD"));
  assertNothingToDo("add-project", [project.name]);
});

step("DEV-R7: the VM firewall loads in the copy, and a second run plans nothing", () => {
  assertRan(script("vm-firewall"), "vm-firewall");
  const tables = sudo(["nft", "list", "tables"]);
  assertRan(tables, "nft list tables");
  for (const { family, name } of TABLES) assert.match(tables.stdout, new RegExp(`^table ${family} ${name}$`, "m"));
  assertNothingToDo("vm-firewall", [], 3);
});

step("DEV-R7: agent's SSH still works with the VM firewall loaded", async () => {
  await assertAgentKeepsSsh();
});

// ---- DEV-S4: a test VM under the copy ----

const POOL_DIR = "/var/lib/nbs-test-pool";
const USER_KEY = join(homedir(), ".ssh", "id_ed25519");
const PUSH_KEY = join(homedir(), ".ssh", "nbs_push.pub");
const vm = vmName(project.name);
let poolPath;
let testVm;

// A command in the test VM as agent, over SSH with the copy's user key and the host key create-vm recorded.
const inTestVm = (command, input) =>
  spawnSync("ssh", [...vmSshOptions(testVm.knownHosts), "-o", "IdentitiesOnly=yes", "-i", USER_KEY, `agent@${testVm.address}`, command], {
    encoding: "utf8",
    input,
    env: OWN_KEYS_ONLY,
    timeout: 5 * 60 * 1000,
  });
const domainState = () => virsh("domstate", vm).stdout.trim();
const waitFor = async (what, check, minutes) => {
  const deadline = Date.now() + minutes * 60 * 1000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  assert.fail(`${what}: not within ${minutes} min`);
};
// One nested VM at a time (DEV-Q1): a build VM left by an interrupted run is transient, so destroying it removes it.
const stopStrayBuildVms = () => {
  const running = virsh("list", "--name").stdout.split("\n").map((name) => name.trim()).filter(Boolean);
  for (const name of running.filter((name) => name.startsWith("nbs-build-"))) assertRan(virsh("destroy", name), `destroy ${name}`);
};
const keyOf = (file) => readFileSync(file, "utf8").split(" ")[1];
// The test VM and everything create-vm made for it, so that create-vm runs on every run, from the newest image (DEV-D12).
const removeTestVm = (paths) => {
  if (virsh("dominfo", vm).status === 0) {
    if (domainState() !== "shut off") virsh("destroy", vm);
    assertRan(virsh("undefine", vm, "--remove-all-storage"), `undefine ${vm}`);
  }
  // Its push key leaves the gate with it: the copy's authorized_keys keeps only live VMs' keys.
  if (existsSync(paths.pushKey)) {
    const drop = `const fs=require("fs");const f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").split("\\n").filter(l=>!l.includes(process.argv[2])).join("\\n"))`;
    if (existsSync(AUTHORIZED_KEYS) || sudo(["test", "-f", AUTHORIZED_KEYS]).status === 0) assertRan(sudo([process.execPath, "-e", drop, AUTHORIZED_KEYS, keyOf(paths.pushKey)]), "drop the old push key");
  }
  // VM-R17: the seeds a re-seed kept aside (.bak-<stamp>) go with it.
  const keptSeeds = readdirSync(dirname(paths.seedDir)).filter((name) => name.startsWith(`${vm}.seed`) && name.includes(".bak-")).map((name) => join(dirname(paths.seedDir), name));
  assertRan(sudo(["rm", "-rf", paths.disk, paths.seedDir, paths.seedIso, paths.pushKey, paths.knownHosts, ...keptSeeds]), "remove the old VM's files");
};
const shutDownTestVm = async () => {
  if (domainState() !== "running") return;
  virsh("shutdown", vm);
  const deadline = Date.now() + 2 * 60 * 1000;
  while (Date.now() < deadline && domainState() === "running") await new Promise((resolve) => setTimeout(resolve, 3000));
  if (domainState() === "running") virsh("destroy", vm);
};

step("DEV-R8, DEV-D10: the copy's user key is a test key of its own, never the dev VM's push key", () => {
  const comment = "nbs test-host copy (test key)";
  if (!existsSync(USER_KEY)) assertRan(spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", comment, "-f", USER_KEY], { encoding: "utf8" }), "ssh-keygen");
  // Only the chain's own test key: a key someone put there is never sent into a test VM.
  assert.ok(existsSync(`${USER_KEY}.pub`), `${USER_KEY}.pub is missing`);
  assert.equal(readFileSync(`${USER_KEY}.pub`, "utf8").trim().split(" ").slice(2).join(" "), comment, `${USER_KEY} is not the copy's test key: move it away, then run again`);
  const key = keyOf(`${USER_KEY}.pub`);
  // The private key is the one its .pub names.
  const derived = spawnSync("ssh-keygen", ["-y", "-f", USER_KEY], { encoding: "utf8" });
  assertRan(derived, "ssh-keygen -y");
  assert.equal(derived.stdout.split(" ")[1], key, `${USER_KEY} doesn't match its .pub`);
  if (existsSync(PUSH_KEY)) assert.notEqual(key, readFileSync(PUSH_KEY, "utf8").split(" ")[1], "the copy's user key is the dev VM's push key");
});

step("DEV-D8: the copy's libvirt pool exists, active and writable by the user", () => {
  if (virsh("pool-info", config.libvirtPool).status !== 0) {
    assertRan(sudo(["install", "-d", "-o", "agent", "-g", "agent", "-m", "755", POOL_DIR]), "pool folder");
    assertRan(virsh("pool-define-as", config.libvirtPool, "dir", "--target", POOL_DIR), "pool-define-as");
  }
  if (!/^State:\s+running$/m.test(virsh("pool-info", config.libvirtPool).stdout)) assertRan(virsh("pool-start", config.libvirtPool), "pool-start");
  assertRan(virsh("pool-autostart", config.libvirtPool), "pool-autostart");
  poolPath = parsePoolPath(virsh("pool-dumpxml", config.libvirtPool).stdout);
  assert.ok(poolPath, "the pool has no folder");
  assertRan(spawnSync("test", ["-w", poolPath]), `${poolPath} writable`);
});

// HOST-R14: a pool of its own, never the copy's real one: made, checked, made again (nothing to do), then removed.
const TEST_POOL = "nbs-pool-test";
const removeTestPool = () => {
  if (virsh("pool-info", TEST_POOL).status !== 0) return;
  virsh("pool-destroy", TEST_POOL);
  assertRan(virsh("pool-undefine", TEST_POOL), "pool-undefine");
  sudo(["rmdir", `/var/lib/libvirt/images/nbs-${TEST_POOL}`]);
};

step("HOST-R14: libvirt-pool defines, starts and autostarts a missing pool in its own folder, writable by group libvirt; a second run plans nothing", () => {
  removeTestPool(); // one an interrupted run left
  try {
    const dry = script("libvirt-pool", "--pool", TEST_POOL, "--dry-run");
    assertRan(dry, "libvirt-pool --dry-run");
    assert.match(dry.stdout, /pool-define-as nbs-pool-test dir/);
    assert.notEqual(virsh("pool-info", TEST_POOL).status, 0, "the dry run defined the pool");
    assertRan(script("libvirt-pool", "--pool", TEST_POOL), "libvirt-pool");
    const info = virsh("pool-info", TEST_POOL).stdout;
    assert.match(info, /^State:\s+running$/m);
    assert.match(info, /^Autostart:\s+yes$/m);
    const folder = `/var/lib/libvirt/images/nbs-${TEST_POOL}`;
    assert.equal(parsePoolPath(virsh("pool-dumpxml", TEST_POOL).stdout), folder);
    assert.equal(spawnSync("stat", ["-c", "%U %G %a", folder], { encoding: "utf8" }).stdout.trim(), "root libvirt 2775");
    assertRan(spawnSync("test", ["-w", folder]), `${folder} writable by you (group libvirt)`);
    const again = script("libvirt-pool", "--pool", TEST_POOL, "--dry-run");
    assertRan(again, "libvirt-pool --dry-run, second time");
    assert.match(again.stdout, /nothing to do/i, again.stdout);
  } finally {
    removeTestPool();
  }
});

// DEV-Q7: what goes into a base image; an image built from a commit where these were the same is reused.
const IMAGE_SOURCES = [
  "ops/build-base-image.mjs",
  "ops/lib/base-image-content.mjs",
  "ops/lib/base-image-plan.mjs",
  "ops/lib/codex-sandbox-proof.mjs",
  "ops/lib/general-review-image.ts",
  "ops/lib/layout.mjs",
  "ops/lib/libvirt.mjs",
  "ops/lib/vm-claude-settings.mjs",
  "config/defaults.json",
  "ops/lib/config.mjs",
  `config/hosts/${HOST_NAME}.json`,
  "skills/director",
];
const imageUpToDate = (image) => {
  if (image === null) return false;
  const manifest = JSON.parse(readFileSync(join(poolPath, image.replace(/\.qcow2$/, ".json")), "utf8"));
  const commit = manifest.repo?.commit;
  // Commit to commit: what the image records (IMG-R14), against HEAD; and the kit tree's digest (AGC-R7).
  const kitTree = spawnSync("git", ["rev-parse", "HEAD:kit/agent-setup"], { cwd: REPO, encoding: "utf8" }).stdout.trim();
  return Boolean(commit) && manifest.kit?.tree === kitTree && spawnSync("git", ["diff", "--quiet", commit, "HEAD", "--", ...IMAGE_SOURCES], { cwd: REPO }).status === 0;
};

// PRN-R4: the copy's pool follows the same keep rule as a real host, so it never fills up (the 2026-12-06 full disk).
step("PRN-R4: prune runs before the base-image check, and leaves nothing it would still remove", () => {
  const pruned = asUser("prune", "--only", "base-images");
  assertRan(pruned, "prune --only base-images");
  const again = asUser("prune", "--dry-run", "--only", "base-images");
  assertRan(again, "prune --dry-run --only base-images");
  // The exit codes above catch a target not pruned (its reason is a note, next to "Nothing to do.").
  assert.match(again.stdout, /^Nothing to do\.$/m, `the pool still holds images prune would remove:\n${again.stdout}\n(the real run said:\n${pruned.stdout})`);
});

step("DEV-R7, DEV-Q7: the copy has a base image of the current image code: built when there is none, reused otherwise", async () => {
  if (!imageUpToDate(newestBaseImage(readdirSync(poolPath)))) {
    // One nested VM at a time: a test VM left running by a failed run goes down before the build VM starts.
    await shutDownTestVm();
    stopStrayBuildVms();
    assertRan(asUser("build-base-image"), "build-base-image");
  }
  const image = newestBaseImage(readdirSync(poolPath));
  assert.ok(image, "no base image in the pool after the build");
  assert.ok(existsSync(join(poolPath, image.replace(/\.qcow2$/, ".json"))), `${image}: no manifest`);
});

// PRN-R12: what nbs factory init|update leaves for pruning: linger on for the user, the daily timer enabled.
step("PRN-R12: install-host enabled linger for the user; prune-timer installs the daily timer, enabled, and a second run plans nothing", () => {
  const user = userInfo().username;
  assert.ok(existsSync(`/var/lib/systemd/linger/${user}`), `no linger for ${user}`);
  assertRan(asUser("prune-timer"), "prune-timer");
  const enabled = spawnSync("systemctl", ["--user", "is-enabled", "nbs-prune.timer"], { encoding: "utf8", env: OWN_KEYS_ONLY });
  assert.equal(enabled.stdout.trim(), "enabled", enabled.stderr);
  const active = spawnSync("systemctl", ["--user", "is-active", "nbs-prune.timer"], { encoding: "utf8", env: OWN_KEYS_ONLY });
  assert.equal(active.stdout.trim(), "active", active.stderr);
  // One run of the service now: the engine's prune runs under the user manager (its groups, its state folder).
  // The timer stays on afterwards by design (a test host is a host); at 04:30 it may hold the pool's lock.
  const once = spawnSync("systemctl", ["--user", "start", "nbs-prune.service"], { encoding: "utf8", env: OWN_KEYS_ONLY, timeout: 15 * 60 * 1000 });
  const journal = () => spawnSync("journalctl", ["--user", "-u", "nbs-prune.service", "-n", "50", "--no-pager"], { encoding: "utf8", env: OWN_KEYS_ONLY }).stdout;
  assert.equal(once.status, 0, `${once.stderr}\n${journal()}`);
  const result = spawnSync("systemctl", ["--user", "show", "--property=Result", "nbs-prune.service"], { encoding: "utf8", env: OWN_KEYS_ONLY });
  assert.equal(result.stdout.trim(), "Result=success", result.stdout);
  const again = asUser("prune-timer", "--dry-run");
  assertRan(again, "prune-timer --dry-run");
  assert.match(again.stdout, /^Nothing to do\.$/m, again.stdout);
});

step("DEV-R7: create-vm creates the test project's VM from the newest base image, and it runs", async () => {
  const paths = vmPaths(poolPath, project.name);
  stopStrayBuildVms();
  removeTestVm(paths);
  const created = asUser("create-vm", project.name);
  assertRan(created, "create-vm");
  // VM-R16: the entry is written, not printed for the user to paste.
  assert.doesNotMatch(created.stdout, /add this to ~\/\.ssh\/config/);
  await waitFor(`${vm} address`, () => domainAddress(vm) !== null, 5);
  testVm = { address: domainAddress(vm), knownHosts: paths.knownHosts, pushKey: paths.pushKey };
  assert.ok(existsSync(paths.pushKey), `${paths.pushKey}: create-vm saved no push key`);
  await waitFor(`SSH to ${vm}`, () => inTestVm("true").status === 0, 5);
  // DEV-R8: the test VM's agent trusts the copy's user key, not the dev VM's push key.
  const authorized = inTestVm("cat ~/.ssh/authorized_keys").stdout;
  assert.ok(authorized.includes(keyOf(`${USER_KEY}.pub`)));
  if (existsSync(PUSH_KEY)) assert.ok(!authorized.includes(keyOf(PUSH_KEY)));
});

step("VM-R16: create-vm wrote the test VM's SSH entry and the include (in the scratch folder), and a second run changes nothing; the real ~/.ssh/config is untouched", () => {
  const entry = readFileSync(join(SCRATCH_SSH, "config.d", vm), "utf8");
  assert.match(entry, new RegExp(`^Host ${vm}\n  HostName ${testVm.address.replaceAll(".", "\\.")}\n  User agent\n`));
  assert.ok(entry.includes(`UserKnownHostsFile ${testVm.knownHosts}`), entry);
  assert.equal(readFileSync(join(SCRATCH_SSH, "config"), "utf8"), "Include config.d/nbs-*\n");
  assertRan(asUser("create-vm", project.name), "create-vm again");
  assert.equal(readFileSync(join(SCRATCH_SSH, "config.d", vm), "utf8"), entry);
  assert.deepEqual(readdirSync(SCRATCH_SSH).sort(), ["config", "config.d"]);
  // An existing VM gets its entry back when it changed (a new lease): --dry-run leaves it, a run restores it.
  const tampered = entry.replace(testVm.address, "192.0.2.250");
  writeFileSync(join(SCRATCH_SSH, "config.d", vm), tampered);
  assertRan(asUser("create-vm", project.name, "--dry-run"), "create-vm --dry-run");
  assert.equal(readFileSync(join(SCRATCH_SSH, "config.d", vm), "utf8"), tampered, "--dry-run changes nothing");
  assertRan(asUser("create-vm", project.name), "create-vm on the existing VM");
  assert.equal(readFileSync(join(SCRATCH_SSH, "config.d", vm), "utf8"), entry);
  // VM-Q10: a hand-written block for the VM: exit 0 (the VM is fine), nothing changed, the output says to remove it.
  const config = `${readFileSync(join(SCRATCH_SSH, "config"), "utf8")}Host ${vm}\n  User me\n`;
  writeFileSync(join(SCRATCH_SSH, "config"), config);
  writeFileSync(join(SCRATCH_SSH, "config.d", vm), tampered);
  const own = asUser("create-vm", project.name);
  assertRan(own, "create-vm with a hand-written block");
  assert.match(own.stdout, /remove that block/);
  assert.equal(readFileSync(join(SCRATCH_SSH, "config"), "utf8"), config);
  assert.equal(readFileSync(join(SCRATCH_SSH, "config.d", vm), "utf8"), tampered);
  assert.equal(existsSync(REAL_SSH_CONFIG) ? readFileSync(REAL_SSH_CONFIG, "utf8") : null, realSshConfigBefore);
});

step("AGC-R7, R11, R5, R13: the test VM has the factory's tools on its login PATH, the kit installed with --vm, no dotfiles", () => {
  // bash -lic: an agent's terminal, login and interactive (VM-R7's loginShell).
  const login = (command) => inTestVm(`bash -lic ${JSON.stringify(command)}`);
  const versions = login("claude --version && codex --version && mise --version && uv --version");
  assert.equal(versions.status, 0, versions.stderr);
  assert.match(versions.stdout, new RegExp(config.codex.version.replace(/\./g, "\\.")));
  assert.match(versions.stdout, new RegExp(config.uv.version.replace(/\./g, "\\.")));
  // No dotfiles state: chezmoi never ran.
  assert.equal(inTestVm("test ! -e ~/.local/share/chezmoi && test ! -e ~/.config/chezmoi && ! command -v chezmoi").status, 0, "chezmoi state in the test VM");
  // The kit is installed as the VM profile: a dry run of each tool plans nothing.
  for (const tool of ["claude", "codex"]) {
    const dryRun = login(`node /opt/nbs/kit/install.mjs --tool ${tool} --vm --dry-run`);
    assert.match(dryRun.stdout, /^Nothing to do\.$/m, `${tool}: ${dryRun.stdout}${dryRun.stderr}`);
  }
  assert.match(inTestVm("cat ~/.agent-workflow/AGENTS.md").stdout, /You work unattended in a factory VM/);
  // AGC-R5: no effort level forced anywhere.
  assert.equal(login('test -z "${CLAUDE_CODE_EFFORT_LEVEL+set}" && ! grep -q CLAUDE_CODE_EFFORT_LEVEL /etc/claude-code/managed-settings.json ~/.claude/settings.json').status, 0, "CLAUDE_CODE_EFFORT_LEVEL is set");
  // AGC-R13: the pinned Claude Code offers the flags the director passes.
  const help = login("claude --help").stdout;
  for (const flag of ["--model", "--effort"]) assert.ok(help.includes(flag), `claude --help: no ${flag}`);
  // AGC-R11: a project's own runtime (VM-R7) is found through mise's shims, before the factory's Node; elsewhere the
  // factory's Node answers (the kit's hooks run node from the PATH).
  const pinned = "22.12.0";
  assertRan(login(`mkdir -p ~/nbs-runtime-check && cd ~/nbs-runtime-check && printf '[tools]\\nnode = "${pinned}"\\n' > mise.toml && mise trust --quiet && mise install --quiet`), "a project's mise runtime");
  assert.equal(login("cd ~/nbs-runtime-check && node --version").stdout.trim(), `v${pinned}`, "the project's Node");
  assert.equal(login("cd ~ && node --version").stdout.trim(), `v${config.node.version}`, "the factory's Node elsewhere");
  assertRan(inTestVm("rm -rf ~/nbs-runtime-check"), "clean up");
  // AGC-D10, IMG-Q9: an agent commits without any -c: the image gave it an identity.
  const commit = inTestVm("rm -rf /tmp/nbs-identity && git init -q /tmp/nbs-identity && cd /tmp/nbs-identity && git commit -q --allow-empty -m check && git log -1 --format=%ae && rm -rf /tmp/nbs-identity");
  assert.equal(commit.status, 0, commit.stderr);
  assert.equal(commit.stdout.trim(), config.gitIdentity?.email ?? "agent@nbs.invalid");
});

step("CUT-R8: the image is built with vm.generalReview: in the test VM, booted from it, Codex runs a command in its sandbox, not signed in", () => {
  assert.equal(config.generalReview, true, "the host copy's file turns the key on");
  const proof = readFileSync(join(REPO, SANDBOX_PROOF_SOURCE), "utf8");
  assertRan(inTestVm("/opt/nbs/node/bin/node --input-type=module - ~/.local/bin/codex", proof), "the sandbox's proof");
  assert.equal(inTestVm("test ! -e ~/.codex/auth.json").status, 0, "a Codex credential in the image");
});

step("VM-R13: the test VM's interface carries clean-traffic: its own address reaches the host, a forged one doesn't", () => {
  const xml = virsh("dumpxml", vm);
  assert.match(xml.stdout, /<filterref filter=["']clean-traffic["']/, "the filter on the test VM's interface");
  assert.match(xml.stdout, /<parameter name=["']CTRL_IP_LEARNING["'] value=["']dhcp["']\/>/, "the address learned from DHCP only");
  assert.match(xml.stdout, new RegExp(`<parameter name=["']DHCPSERVER["'] value=["']${INNER_NETWORK.address.replaceAll(".", "\\.")}["']/>`), "from the host's DHCP only");
  // Python in the VM binds a source address: the VM's own, then one it adds on the same subnet (forged).
  const connect = (source) => inTestVm(`python3 -c "import socket;s=socket.socket();s.settimeout(4);s.bind(('${source}',0));s.connect(('${INNER_NETWORK.address}',22));print('connected')"`);
  assert.match(connect(testVm.address).stdout, /connected/, "its own address reaches the host's SSH");
  // An address of the subnet that is neither the test VM's own nor leased to another VM (DHCP hands out the whole
  // range, so no fixed address is safe: a run once leased .250 itself). replace (not add) survives a crashed earlier run.
  const leased = virsh("net-dhcp-leases", "default").stdout; // the network the test VM is on (its <source network>)
  const prefix = INNER_NETWORK.address.replace(/\.\d+$/, ".");
  const forged = [250, 251, 252, 253, 249, 248].map((last) => `${prefix}${last}`).find((address) => address !== testVm.address && !leased.includes(`${address}/`));
  assert.ok(forged, `no free address to forge on ${prefix}0/24`);
  const iface = inTestVm("ip -4 route show default | awk '{ for (i = 1; i < NF; i++) if ($i == \"dev\") print $(i + 1) }'").stdout.trim();
  assertRan(inTestVm(`sudo -n ip addr replace ${forged}/24 dev ${iface}`), "forged address added");
  try {
    const spoofed = connect(forged);
    assert.notEqual(spoofed.status, 255, `ssh to the test VM failed: ${spoofed.stderr}`);
    assert.doesNotMatch(spoofed.stdout, /connected/, "a forged source address must not reach the host");
    assert.match(spoofed.stderr, /timed out/, `the forged connect failed for another reason: ${spoofed.stderr}`);
  } finally {
    inTestVm(`sudo -n ip addr del ${forged}/24 dev ${iface}`);
  }
});

step("HRLY-R8: vm-log-key copies the new test VM's pinned host key, then --check finds everything in place", () => {
  assertRan(script("vm-log-key", project.name), "vm-log-key");
  const check = script("vm-log-key", project.name, "--check");
  assertRan(check, "vm-log-key --check");
  assert.match(check.stdout, /key: 256 SHA256:/);
  const pin = vmPaths(parsePoolPath(virsh("pool-dumpxml", config.libvirtPool).stdout), project.name).knownHosts;
  assert.equal(sudo(["cat", logKeyPaths(project.name).knownHosts]).stdout, readFileSync(pin, "utf8"));
});

step("DEV-R7: authorize-vm lets the test VM's push key reach the gate, and a second run plans nothing", () => {
  assertRan(script("authorize-vm", project.name), "authorize-vm");
  assertNothingToDo("authorize-vm", [project.name]);
  const authorized = sudo(["cat", AUTHORIZED_KEYS]);
  assertRan(authorized, AUTHORIZED_KEYS);
  assert.ok(authorized.stdout.includes(readFileSync(testVm.pushKey, "utf8").split(" ")[1]), "the test VM's push key is not authorized");
  // DEV-R8: the dev VM's own push key never reaches the copy's gate.
  if (existsSync(PUSH_KEY)) assert.ok(!authorized.stdout.includes(readFileSync(PUSH_KEY, "utf8").split(" ")[1]), "the dev VM's push key is in the copy");
});

// HRLY-R9: what provision-vm prints for its log-key steps (pinned by provision-vm-plan.test.mjs).
const LOG_KEY_STEPS = /nbs\/log-serve|nbs-log-copy:/;
let firstProvision = "";

step("DEV-R7: provision-vm clones the project in the test VM from the bare repo, and stops only at the Claude login", () => {
  const result = asUser("provision-vm", project.name);
  firstProvision = result.stdout;
  // No Claude login in a test VM: provision-vm still exits 0, every step done but that one.
  assertRan(result, "provision-vm");
  assert.match(result.stdout, /^Provisioned, except the Claude login/m, result.stdout);
  // The checkout fetches main through the gate (a rerun keeps its clone, possibly on another branch).
  const remote = inTestVm(`git -C ~/${project.name} ls-remote origin refs/heads/main`);
  assertRan(remote, "ls-remote in the test VM");
  const main = asFactory("git", `--git-dir=${bareRepo}`, "rev-parse", "refs/heads/main");
  assert.equal(remote.stdout.split(/\s/)[0], main.stdout.trim());
});

// HRLY-R9: factory's own key to the test VM, as the hourly copy uses it: named key and known_hosts, nothing else.
const logKeySsh = (key = logKeyPaths(project.name).key) => ["ssh", ...logKeySshArgs({ key, knownHostsFile: logKeyPaths(project.name).knownHosts })];
const asFactoryToVm = (command, key) => asFactory(...logKeySsh(key), `agent@${testVm.address}`, command);
const markedLines = () => {
  const keys = inTestVm("cat ~/.ssh/authorized_keys");
  assertRan(keys, "authorized_keys in the test VM");
  return { all: keys.stdout, marked: keys.stdout.split("\n").filter((line) => line.endsWith(` nbs-log-copy:${project.name}`)) };
};

step("HRLY-R9: provision-vm authorized the log key behind nbs-log-serve; your key stays; factory copies the logs and can't read the Claude login", () => {
  const { all, marked } = markedLines();
  assert.ok(all.includes(readFileSync(`${USER_KEY}.pub`, "utf8").split(" ")[1]), "your key is still authorized");
  // One key, or two while a rotation is under way (finished by the next step).
  assert.equal(marked.length, existsSync(logKeyPaths(project.name).publishedNext) ? 2 : 1, all);
  for (const line of marked) assert.match(line, /^from="[0-9.]+",restrict,command="\/usr\/local\/libexec\/nbs\/log-serve [a-z0-9-]+" ssh-ed25519 /);
  assert.equal(asFactoryToVm("check").stdout.trim(), "nbs-log-serve ok");
  const dest = asFactory("mktemp", "-d").stdout.trim();
  try {
    const rsh = logKeySsh().join(" ");
    for (const module of ["agent-workflow-logs", "claude-projects", "director"]) {
      assertRan(asFactory("rsync", "--recursive", "--times", "--rsh", rsh, `agent@${testVm.address}::${module}/`, `${dest}/${module}/`), `rsync of ${module} as factory`);
    }
    // HRLY-D7, S6-F1: the sender's form is refused; a path or a merge rule climbing out of a module brings nothing.
    assert.notEqual(asFactory("rsync", "--recursive", "--rsh", rsh, `agent@${testVm.address}:.claude/`, `${dest}/sender/`).status, 0, "the sender's form was served");
    asFactory("rsync", "--recursive", "--rsh", rsh, `agent@${testVm.address}::claude-projects/../`, `${dest}/climb/`);
    asFactory("rsync", "--recursive", "--rsh", rsh, "--filter=dir-merge /home/agent/.claude/.credentials.json", `agent@${testVm.address}::claude-projects/`, `${dest}/merge/`);
    const leaked = asFactory("find", dest, "(", "-name", ".credentials.json", "-o", "-name", "nbs_push", "-o", "-name", "settings.json", ")");
    assertRan(leaked, "search the copies");
    assert.equal(leaked.stdout.trim(), "", "a file from outside the three folders was copied");
    assert.notEqual(asFactoryToVm("cat .claude/.credentials.json").status, 0, "factory ran a command of its own");
    assert.notEqual(asFactory(...logKeySsh(), "-t", `agent@${testVm.address}`).status, 0, "factory got a shell");
  } finally {
    asFactory("rm", "-rf", "--", dest);
  }
  // The test VM is new at each run: its first provision-vm installed both; a second one plans neither.
  assert.match(firstProvision, LOG_KEY_STEPS, "the first provision-vm printed no log-key step");
  const again = asUser("provision-vm", project.name, "--dry-run");
  assertRan(again, "provision-vm --dry-run");
  assert.doesNotMatch(again.stdout, LOG_KEY_STEPS, again.stdout);
});

step("IMG-R15, VM-R11: the test VM has the factory's Claude settings; provision-vm puts them back in an existing VM", () => {
  const settings = () => ({
    managed: inTestVm("cat /etc/claude-code/managed-settings.json").stdout,
    blockReads: inTestVm("grep -c blockReadsOutsideWorkingDirectories ~/.claude/settings.json").stdout.trim(),
    owner: inTestVm("stat -c %U ~/.claude/settings.json").stdout.trim(),
  });
  const expected = MANAGED_SETTINGS.trim();
  // From the image (IMG-R15).
  assert.deepEqual(settings(), { managed: expected, blockReads: "0", owner: "agent" });
  // An existing VM made before them: the old managed settings and the dotfiles' restriction.
  assertRan(inTestVm(`printf '%s' '{"permissions":{"defaultMode":"bypassPermissions"}}' | sudo -n tee /etc/claude-code/managed-settings.json >/dev/null`), "old managed settings");
  assertRan(inTestVm(`/opt/nbs/node/bin/node -e 'const fs=require("fs");const p=process.argv[1];const s=JSON.parse(fs.readFileSync(p,"utf8"));s.permissions={...s.permissions,blockReadsOutsideWorkingDirectories:true};fs.writeFileSync(p,JSON.stringify(s,null,2)+"\\n")' ~/.claude/settings.json`), "restriction back");
  const result = asUser("provision-vm", project.name);
  assert.match(result.stdout, /managed settings/i, result.stdout);
  assert.deepEqual(settings(), { managed: expected, blockReads: "0", owner: "agent" });
  // AGC-R8: env-guard comes from the kit, which provision-vm brings: no env-guard note, and it denies unattended.
  assert.doesNotMatch(result.stdout, /env-guard in nbs-\S+ answers/, result.stdout);
  assert.equal(inTestVm(GUARD_CHECK_COMMAND).stdout.trim(), "deny");
  assert.equal(inTestVm("stat -c '%U %a' /etc/claude-code/managed-settings.json").stdout.trim(), "root 644");
  // Done: a dry run plans nothing for them (only its plan counts, not its notes).
  const dryRun = asUser("provision-vm", project.name, "--dry-run").stdout;
  const planned = dryRun.split(/^Notes:$/m)[0];
  assert.doesNotMatch(planned, /managed settings|read restriction/i, dryRun);
});

step("VM-R12: provision-vm wrote the director's default goals.md in the test VM, and never writes over the user's", () => {
  const goals = `~/director/${project.name}/goals.md`;
  assert.equal(inTestVm(`cat ${goals}`).stdout, defaultGoals(project.name));
  assert.equal(inTestVm(`stat -c '%U %a' ${goals} ~/director/${project.name}`).stdout, "agent 600\nagent 700\n", "written as agent, private");
  assertRan(inTestVm(`printf '# mine\\n' > ${goals}`), "the user's goals");
  assertRan(asUser("provision-vm", project.name), "provision-vm again");
  assert.equal(inTestVm(`cat ${goals}`).stdout, "# mine\n");
});

step("VM-R14: provision-vm made the director's folder a git repo, its first commit by the director with goals.md; it never commits again", () => {
  const folder = `~/director/${project.name}`;
  const log = inTestVm(`cd ${folder} && git log --format='%an|%s' && git ls-files`);
  assertRan(log, "git log in the director's folder");
  const [first, ...files] = log.stdout.trim().split("\n");
  assert.match(first, new RegExp(`^director \\(nbs-${project.name}\\)\\|.*VM-R14`), log.stdout);
  assert.ok(files.includes("goals.md"), log.stdout);
  // The user's change of goals.md (the step above) is the director's to commit, at its next loop: provision-vm left it.
  assert.equal(inTestVm(`cd ${folder} && git rev-list --count HEAD`).stdout.trim(), "1");
  assert.equal(inTestVm(`stat -c '%U' ${folder}/.git`).stdout.trim(), "agent");
});

step("CUT-R11: nbs director send installs a roadmap folder in the test VM over SSH, a large one whole; its dry run changes nothing", () => {
  const folder = `~/director/${project.name}`;
  const plan = mkdtempSync("/tmp/nbs-plan-");
  const brief = "a line of the brief\n".repeat(12_000);
  try {
    writeFileSync(join(plan, "roadmap.md"), "- first-item: The first item\n");
    mkdirSync(join(plan, "briefs"));
    for (const name of ["one.md", "two.md", "three.md"]) writeFileSync(join(plan, "briefs", name), brief);
    assertRan(asUser("nbs", "director", "send", project.name, plan, "--dry-run"), "nbs director send --dry-run");
    assert.notEqual(inTestVm(`ls ${folder}/roadmap.md`).status, 0, "the dry run installed nothing");
    assertRan(asUser("nbs", "director", "send", project.name, plan), "nbs director send");
    assert.equal(inTestVm(`cat ${folder}/roadmap.md`).stdout, "- first-item: The first item\n");
    for (const name of ["one.md", "two.md", "three.md"]) assert.equal(inTestVm(`cat ${folder}/briefs/${name}`).stdout, brief, name);
  } finally {
    rmSync(plan, { recursive: true, force: true });
    inTestVm(`rm -rf ${folder}/roadmap.md ${folder}/briefs`);
  }
});

step("VM-R15: provision-vm trusted the checkout and the director's folder in the test VM's ~/.claude.json", () => {
  const read = inTestVm("cat ~/.claude.json");
  assertRan(read, "~/.claude.json in the test VM");
  const projects = JSON.parse(read.stdout).projects ?? {};
  for (const folder of [`/home/agent/${project.name}`, `/home/agent/director/${project.name}`]) assert.equal(projects[folder]?.hasTrustDialogAccepted, true, folder);
  // IMG-R19: the base image trusts all of the agent's home, on top of provision-vm's marks.
  assert.equal(projects["/home/agent"]?.hasTrustDialogAccepted, true, "/home/agent from the base image");
  assert.equal(inTestVm("stat -c '%U %a' ~/.claude.json").stdout.trim(), "agent 600");
});

step("AGC-R8, AGC-D11: provision-vm brings the test VM to the kit: a hand change put back, never while the director runs; then nothing to plan", () => {
  const settingsFile = "~/.claude/settings.json";
  const hookCommands = () => Object.values(JSON.parse(inTestVm(`cat ${settingsFile}`).stdout).hooks).flat().flatMap((group) => group.hooks.map((hook) => hook.command));
  const planned = () => {
    const dryRun = asUser("provision-vm", project.name, "--dry-run");
    assertRan(dryRun, "provision-vm --dry-run");
    return dryRun.stdout.split(/^Notes:$/m)[0];
  };
  const session = `director-${project.name}`;
  // The test VM's own tmux server, as agent (the director's): never this VM's, never kill-server.
  const endSession = () => inTestVm(`tmux kill-session -t =${session} 2>/dev/null; true`);
  // Brought to the kit by the provision-vm runs above: every hook runs the factory's Node (AGC-D11), nothing to plan.
  for (const command of hookCommands()) assert.ok(command.startsWith('"/opt/nbs/node/bin/node" '), command);
  assert.doesNotMatch(planned(), /agent kit/i);
  // A hand change, as an older image or the dotfiles left it: the hooks run the PATH's Node.
  const before = inTestVm(`sha256sum < ${settingsFile}`).stdout;
  assertRan(inTestVm(`/opt/nbs/node/bin/node -e 'const fs=require("fs");const p=process.argv[1];const s=JSON.parse(fs.readFileSync(p,"utf8"));for(const g of Object.values(s.hooks).flat())for(const h of g.hooks)h.command=h.command.replace(/^"[^"]*" /,"node ");fs.writeFileSync(p,JSON.stringify(s,null,2)+"\\n")' ${settingsFile}`), "hand change");
  const changed = inTestVm(`sha256sum < ${settingsFile}`).stdout;
  assert.notEqual(changed, before, "the hand change changed the file");
  const backups = () => inTestVm("ls ~/.claude").stdout.split("\n").filter((name) => name.startsWith("settings.json.bak-")).length;
  const backupsBefore = backups();
  // VM-R16: the entry is rewritten on the --reseed path too; the earlier step left a hand-written block, taken out here.
  writeFileSync(join(SCRATCH_SSH, "config"), "Include config.d/nbs-*\n");
  // A wrong address in the entry, so the check below proves the --reseed run rewrote it.
  const entryFile = join(SCRATCH_SSH, "config.d", vm);
  writeFileSync(entryFile, readFileSync(entryFile, "utf8").replace(/^  HostName .*$/m, "  HostName 192.0.2.251"));
  assert.match(planned(), /agent kit/i);
  // While the director's session exists, provision-vm changes no agent file and names what would change.
  try {
    assertRan(inTestVm(`tmux new-session -d -s ${session} sleep 600`), "a director session");
    const refused = asUser("provision-vm", project.name);
    assert.notEqual(refused.status, 0, refused.stdout);
    // The step's own refusal (not the plan's note), and the dry run's listing.
    assert.match(`${refused.stdout}${refused.stderr}`, /no agent file changed; what would change is listed above/, refused.stdout);
    assert.match(refused.stdout, /it would change:[\s\S]*\.claude\/settings\.json/, "the file that would change");
    assert.equal(inTestVm(`sha256sum < ${settingsFile}`).stdout, changed, "nothing changed while the director runs");
  } finally {
    endSession();
  }
  // Without it, the change is put back, the hand-changed file kept aside.
  assertRan(asUser("provision-vm", project.name), "provision-vm");
  for (const command of hookCommands()) assert.ok(command.startsWith('"/opt/nbs/node/bin/node" '), command);
  assert.equal(backups(), backupsBefore + 1, "the hand-changed file kept aside");
  assert.doesNotMatch(planned(), /agent kit/i, "a second run plans nothing");
  // A config.json of the user's own (dotfiles copied by hand): it stays theirs, and the runs settle.
  const ownConfig = '{ "sharedVenv": "~/my-venv" }';
  assertRan(inTestVm(`printf '%s\\n' ${shellQuote(ownConfig)} > ~/.agent-workflow/config.json`), "own config.json");
  assert.match(planned(), /agent kit/i);
  assertRan(asUser("provision-vm", project.name), "provision-vm with an own config.json");
  assert.equal(inTestVm("cat ~/.agent-workflow/config.json").stdout, `${ownConfig}\n`, "the user's config.json kept");
  assert.doesNotMatch(planned(), /agent kit/i, "settled: a second run plans nothing");
  assertRan(inTestVm("cp ~/.agent-workflow/config.agent-workflow-suggested.json ~/.agent-workflow/config.json && rm ~/.agent-workflow/config.agent-workflow-suggested.json"), "the kit's config.json back");
  // AGC-D11: in a folder that pins another Node through mise, env-guard still runs, on the factory's Node, and denies.
  const folder = "~/nbs-hook-node-check";
  try {
    assertRan(inTestVm(`bash -lic 'mkdir -p ${folder} && cd ${folder} && printf "[tools]\\nnode = \\"22.12.0\\"\\n" > mise.toml && mise trust --quiet && mise install --quiet'`), "a pinned Node");
    const guardHook = JSON.parse(inTestVm(`cat ${settingsFile}`).stdout).hooks.PreToolUse.flatMap((group) => group.hooks).find((hook) => hook.command.includes("env-guard.mjs")).command;
    const input = JSON.stringify({ tool_name: "Bash", tool_input: { command: GUARD_SAMPLE_COMMAND }, cwd: "/home/agent/nbs-hook-node-check" });
    const answer = inTestVm(`cd ${folder} && printf '%s' ${shellQuote(input)} | AGENT_WORKFLOW_UNATTENDED=1 bash -lic ${shellQuote(guardHook)}`);
    assertRan(answer, "env-guard in the pinned folder");
    assert.notEqual(answer.stdout.trim(), "", "env-guard printed nothing");
    assert.equal(JSON.parse(answer.stdout).hookSpecificOutput?.permissionDecision, "deny", answer.stdout);
  } finally {
    inTestVm(`rm -rf ${folder}`);
  }
});

step("HRLY-R8, HRLY-D6: a key rotation never locks factory out: both keys during it, then only the new one", () => {
  const keys = logKeyPaths(project.name);
  const rotate = () => script("vm-log-key", project.name, "--rotate");
  const provision = () => assertRan(asUser("provision-vm", project.name), "provision-vm");
  // One left under way by an earlier run (or by hand): finish it first.
  if (sudo(["test", "-e", keys.nextKey]).status === 0) {
    provision();
    assertRan(rotate(), "vm-log-key --rotate (finishing)");
    provision();
  }
  const old = readFileSync(keys.published, "utf8").split(" ")[1];
  assertRan(rotate(), "vm-log-key --rotate (first run)");
  const next = readFileSync(keys.publishedNext, "utf8").split(" ")[1];
  const early = rotate();
  assert.notEqual(early.status, 0, "promoted before provision-vm authorized the new key");
  assert.equal(readFileSync(keys.published, "utf8").split(" ")[1], old, "the old key stays current until the new one logs in");
  provision();
  assert.equal(markedLines().marked.length, 2, "both keys during the rotation");
  assertRan(rotate(), "vm-log-key --rotate (second run)");
  assert.equal(readFileSync(keys.published, "utf8").split(" ")[1], next);
  assert.equal(existsSync(keys.publishedNext), false);
  provision();
  const { marked } = markedLines();
  assert.equal(marked.length, 1);
  assert.ok(marked[0].includes(next) && !marked[0].includes(old), "only the new key is left");
  assert.equal(asFactoryToVm("check").stdout.trim(), "nbs-log-serve ok");
  assertRan(script("vm-log-key", project.name, "--check"), "vm-log-key --check");
});

// The gate refuses deletions: factory removes the test branches locally, this run's and any an earlier one left.
const removeGateBranches = () => {
  const refs = asFactory("git", `--git-dir=${bareRepo}`, "for-each-ref", "--format=%(refname)", "refs/heads/test/gate-*").stdout.split("\n").filter(Boolean);
  for (const ref of refs) assertRan(asFactory("git", `--git-dir=${bareRepo}`, "update-ref", "-d", ref), `delete ${ref}`);
  // A pattern matches whole path components unless globbed: checked, so a silent miss can't return.
  assert.equal(asFactory("git", `--git-dir=${bareRepo}`, "for-each-ref", "refs/heads/test/").stdout.trim(), "", "test branches left in the bare repo");
};
let gateBranch;

step("DEV-R7: from the test VM, a branch of an allowed type goes through the gate and main is refused", () => {
  removeGateBranches();
  const branch = `test/gate-${Date.now()}`;
  const commit = [
    `cd ~/${project.name}`,
    "git fetch --quiet origin",
    `git switch --quiet -c ${branch} origin/main`,
    `git -c user.name=nbs-test -c user.email=test@nbs.invalid commit --quiet --allow-empty -m "test: gate"`,
  ].join(" && ");
  assertRan(inTestVm(commit), "commit in the test VM");
  assertRan(inTestVm(`cd ~/${project.name} && git push --quiet origin ${branch}`), "push through the gate");
  const pushed = asFactory("git", `--git-dir=${bareRepo}`, "rev-parse", `refs/heads/${branch}`);
  assertRan(pushed, "the branch in the bare repo");
  assert.equal(pushed.stdout.trim(), inTestVm(`git -C ~/${project.name} rev-parse HEAD`).stdout.trim());
  const mainBefore = asFactory("git", `--git-dir=${bareRepo}`, "rev-parse", "refs/heads/main").stdout.trim();
  const refused = inTestVm(`cd ~/${project.name} && git push origin HEAD:main`);
  assert.notEqual(refused.status, 0, "the gate let main through");
  assert.match(refused.stderr, /factory: refused: refs\/heads\/main/, refused.stderr);
  // main as it was: the checkout may have moved since it was seeded.
  assert.equal(asFactory("git", `--git-dir=${bareRepo}`, "rev-parse", "refs/heads/main").stdout.trim(), mainBefore);
  gateBranch = branch;
});

// HRLY-S1: the copy's review queue, written by a pass run as factory, lists the branch the test VM pushed.
const systemctl = (...args) => spawnSync("systemctl", args, { encoding: "utf8" }).stdout.trim();

step("HRLY-R1, HRLY-R4, HRLY-R5, HRLY-R6, HRLY-R7: an hourly pass as factory, by hand and by its service, writes to-review.md, listing the branch pushed from the test VM, and copies the test VM's logs", (t) => {
  // HRLY-R5: install-host enabled and started the timer.
  assert.equal(systemctl("is-enabled", "nbs-hourly.timer"), "enabled");
  assert.equal(systemctl("is-active", "nbs-hourly.timer"), "active");
  // The timer's own passes would take the lock or write the queue during the checks: held off for the step.
  assertRan(sudo(["systemctl", "stop", "nbs-hourly.timer"]), "stop the timer");
  // The restart is checked after the step, so its failure never hides the step's own.
  let restarted;
  try {
    checkHourlyPassesAndEngine(t);
  } finally {
    restarted = sudo(["systemctl", "start", "nbs-hourly.timer"]);
  }
  assertRan(restarted, "start the timer again");
  assert.equal(systemctl("is-active", "nbs-hourly.timer"), "active");
  removeGateBranches();
});

// LOGS-R1, R2, R4, R5, R10, R13: through the service, a log that grew is whole in the archive (nothing to history), a
// log rewritten moves its old copy to the pass's history folder, and nothing stays staged.
step("LOGS-R1, R2, R4, R5, R10, R13: through the hourly service, a grown log's archive file holds the whole and nothing goes to history, only a rewritten one's copy does, and incoming/ is left empty", (t) => {
  assertRan(sudo(["systemctl", "stop", "nbs-hourly.timer"]), "stop the timer");
  t.after(() => sudo(["systemctl", "start", "nbs-hourly.timer"]));
  const name = `logs-s3-${Date.now()}.jsonl`;
  const inVm = `~/.agent-workflow/logs/hourly-test/${name}`;
  t.after(() => inTestVm(`rm -f ${inVm}`));
  const archive = join(config.root, "archive", project.name);
  const copy = join(archive, "vm-logs", "agent-workflow", "hourly-test", name);
  const pass = () => {
    spawnSync("sleep", ["1"]); // the pass's stamp is to the second
    const since = new Date(Date.now() - 1000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
    assertRan(sudo(["systemctl", "start", "nbs-hourly.service"]), "start nbs-hourly.service");
    assert.equal(systemctl("show", "nbs-hourly.service", "--property=Result", "--value"), "success", systemctl("status", "nbs-hourly.service"));
    return sudo(["journalctl", "-u", "nbs-hourly.service", "--since", since, "--no-pager", "-o", "cat"]).stdout;
  };
  const historyCopies = () => asFactory("find", join(archive, "history"), "-name", name).stdout.trim().split("\n").filter(Boolean);
  const inode = () => asFactory("stat", "-c", "%i", copy).stdout.trim();
  assertRan(inTestVm(`mkdir -p ~/.agent-workflow/logs/hourly-test && printf 'line 1\\n' > ${inVm}`), "a log in the test VM");
  pass();
  assert.equal(asFactory("cat", copy).stdout, "line 1\n");
  // Grown: the archive file holds the new bytes after its own, appended in place (LOGS-D5); nothing goes to history.
  const firstInode = inode();
  assertRan(inTestVm(`printf 'line 2\\n' >> ${inVm}`), "the log grows");
  const grown = pass();
  assert.equal(asFactory("cat", copy).stdout, "line 1\nline 2\n");
  assert.equal(inode(), firstInode, "LOGS-R3: the same file, appended to");
  assert.deepEqual(historyCopies(), [], "a grown log never goes to history");
  assert.match(grown, /vm-logs\/agent-workflow: \d+ new, [1-9]\d* grown \(\d+ bytes added\)/, grown);
  // Rewritten: the old copy moves to the pass's history folder, the new one takes its place.
  assertRan(inTestVm(`printf 'other\\n' > ${inVm}`), "the log is rewritten");
  const rewritten = pass();
  assert.equal(asFactory("cat", copy).stdout, "other\n");
  const moved = historyCopies();
  assert.equal(moved.length, 1, moved.join("\n"));
  assert.ok(new RegExp(`/history/\\d{8}T\\d{6}Z/vm-logs/agent-workflow/hourly-test/`).test(moved[0]) && moved[0].endsWith(`/${name}`), moved[0]);
  assert.equal(asFactory("cat", moved[0]).stdout, "line 1\nline 2\n");
  assert.match(rewritten, /vm-logs\/agent-workflow: .*[1-9]\d* moved to history/, rewritten);
  // Unchanged: nothing restaged, the archive file the same one.
  const before = inode();
  const unchanged = pass();
  assert.equal(inode(), before, "an unchanged log is left as it is");
  assert.match(unchanged, /vm-logs\/agent-workflow: 0 new, 0 grown \(0 bytes added\), 0 identical, 0 moved to history/, `LOGS-R4: nothing staged again\n${unchanged}`);
  // LOGS-R5: every staging folder promoted and removed; the lock released.
  const left = asFactory("find", join(archive, "incoming"), "-mindepth", "1");
  assert.equal(left.stdout.trim(), "", `left in incoming/:\n${left.stdout}`);
  assert.notEqual(asFactory("test", "-e", join(archive, "incoming.lock")).status, 0, "the lock is released");
});

// TS-R5: an entry script that imports a converted module loads it before running anything: its usage error (exit 2,
// nothing else on stderr) proves the import worked, and that Node gave no warning about the module type.
const USAGE_ONLY = "usage: node ops/check-commit-titles.mjs <base> <head>\n";

step("TS-R5: from a clone with no node_modules, the factory's Node runs an entry script importing a converted module, with no warning", () => {
  const clone = join(mkdtempSync("/tmp/nbs-ts-clone-"), "repo");
  try {
    assertRan(spawnSync("git", ["clone", "-q", "--no-local", REPO, clone], { encoding: "utf8" }), "clone the checkout");
    assert.equal(existsSync(join(clone, "node_modules")), false);
    assert.ok(existsSync(join(clone, "ops/lib/commit-title.ts")) && !existsSync(join(clone, "ops/lib/commit-title.mjs")), "the converted module");
    const run = spawnSync(NODE_BIN, [join(clone, "ops", "check-commit-titles.mjs")], { encoding: "utf8", cwd: clone });
    assert.equal(run.status, 2, run.stderr);
    assert.equal(run.stderr, USAGE_ONLY);
  } finally {
    rmSync(dirname(clone), { recursive: true, force: true });
  }
});

step("TS-R5, TS-R6, TS-D9: the engine copy carries package.json and the converted module, never its test; as factory, it loads with no warning", () => {
  const engine = realpathSync(ENGINE_LINK);
  for (const path of ["package.json", "ops/lib/commit-title.ts"]) assert.equal(asFactory("test", "-r", join(engine, path)).status, 0, path);
  assert.notEqual(asFactory("test", "-e", join(engine, "ops/lib/commit-title.test.ts")).status, 0, "a test in the engine");
  const run = asFactory(NODE_BIN, join(engine, "ops", "check-commit-titles.mjs"));
  assert.equal(run.status, 2, run.stderr);
  assert.equal(run.stderr, USAGE_ONLY);
});

const checkHourlyPassesAndEngine = (t) => {
  // A pass the timer started just before is let finish (at most a minute: the copy's queue is small).
  for (let waited = 0; systemctl("is-active", "nbs-hourly.service") === "activating"; waited += 1) {
    assert.ok(waited < 60, `nbs-hourly.service still running after 60 s: ${systemctl("status", "nbs-hourly.service")}`);
    spawnSync("sleep", ["1"]);
  }
  // factory can't enter agent's home: by hand too, the pass runs from the installed engine (HRLY-D4), with the
  // factory's own Node (ADR-0004).
  assertRan(asFactory(NODE_BIN, join(ENGINE_LINK, "ops", "hourly.mjs")), "hourly pass as factory");
  const queue = asFactory("cat", join(config.root, "index", "to-review.md"));
  assertRan(queue, "read to-review.md");
  assert.ok(queue.stdout.split("\n").some((line) => line.startsWith(`| ${gateBranch} | 1 |`)), queue.stdout);
  // HRLY-R5, HRLY-D4: install-host installed the engine, the service and its timer; the service runs a pass.
  // The engine: root's, readable by factory, not writable by it (nor /opt/nbs above it).
  const engine = realpathSync(ENGINE_LINK);
  assert.equal(sudo(["stat", "-c", "%U", engine]).stdout.trim(), "root");
  assert.equal(asFactory("test", "-r", join(engine, "ops", "hourly.mjs")).status, 0, "factory can't read the engine");
  for (const path of [engine, join(engine, "ops"), join(engine, "ops", "hourly.mjs"), OPT_BASE]) assert.notEqual(asFactory("test", "-w", path).status, 0, `factory can write ${path}`);
  // PRN-R8: the by-hand pass wrote disks.json too: cleared, so the step after the service reads only what the service wrote.
  assertRan(asFactory("rm", "-f", join(config.root, "index", "to-review.md"), join(config.root, "index", "disks.json")), "clear the queue and the disks record");
  // HRLY-R6: a log written in the test VM now can only reach the archive through the service's own copy.
  const marker = `hourly-test/copied-${Date.now()}.md`;
  assertRan(inTestVm(`mkdir -p ~/.agent-workflow/logs/hourly-test && echo copied > ~/.agent-workflow/logs/${marker}`), "a log in the test VM");
  // VM-Q8: what a root in the VM could plant for git to run on the host: a pager in the director's repo, a bare repo
  // among the logs. Neither may reach the archive.
  const plantedName = `planted-${Date.now()}`;
  const planted = `~/.agent-workflow/logs/hourly-test/${plantedName}`;
  const archiveBefore = join(config.root, "archive", project.name);
  // A run of an older engine may have copied the director's config already (nothing in the archive is ever deleted):
  // only here, on the test host, it is removed first, so this run shows what the current copy brings.
  assertRan(sudo(["rm", "-rf", join(archiveBefore, "state", ".git", "config"), join(archiveBefore, "state", ".git", "hooks")]), "clear the test archive's old git config");
  t.after(() => inTestVm(`git -C ~/director/${project.name} config --unset core.pager; rm -rf ${planted}`));
  assertRan(inTestVm(`git -C ~/director/${project.name} config core.pager 'touch /tmp/nbs-planted-pager' && mkdir -p ${planted}/objects ${planted}/refs && echo 'ref: refs/heads/main' > ${planted}/HEAD`), "plant git config in the test VM");
  spawnSync("sleep", ["1"]); // the history folder is named to the second: never the by-hand pass's
  assertRan(sudo(["systemctl", "start", "nbs-hourly.service"]), "start nbs-hourly.service");
  assert.equal(systemctl("show", "nbs-hourly.service", "--property=Result", "--value"), "success", systemctl("status", "nbs-hourly.service"));
  const archive = join(config.root, "archive", project.name);
  const copied = asFactory("stat", "-c", "%U %a", join(archive, "vm-logs", "agent-workflow", marker));
  assertRan(copied, "the log copied by the service");
  assert.equal(copied.stdout.trim(), "factory 640");
  // VM-Q8: the director's history arrives without its config; the planted bare repo has no HEAD, so it is no repo.
  assert.equal(asFactory("test", "-e", join(archive, "state", ".git", "HEAD")).status, 0, "the director's history is copied");
  for (const left of [join(archive, "state", ".git", "config"), join(archive, "state", ".git", "hooks"), join(archive, "vm-logs", "agent-workflow", "hourly-test", plantedName, "HEAD")])
    assert.notEqual(asFactory("test", "-e", left).status, 0, `${left} reached the archive`);
  // HRLY-R7: the VM's ccusage report, whole, factory's.
  const usage = asFactory("cat", join(archive, "usage.json"));
  assertRan(usage, "usage.json written by the service");
  assert.ok(Array.isArray(JSON.parse(usage.stdout).daily), usage.stdout);
  assert.equal(asFactory("stat", "-c", "%U %a", join(archive, "usage.json")).stdout.trim(), "factory 640");
  const secrets = asFactory("find", archive, "(", "-name", ".credentials.json", "-o", "-name", "nbs_push", ")");
  assertRan(secrets, "search the archive");
  assert.equal(secrets.stdout.trim(), "", "a secret reached the archive");
  // HRLY-R5, HRLY-D10: the service reaches the VMs' network only, enforced, not just written: a unit with its own
  // network lines, as factory, reaches the test VM's SSH, never the host's address on the bridge nor the Internet.
  assert.match(systemctl("show", "nbs-hourly.service", "--property=IPAddressDeny", "--value"), /0\.0\.0\.0\/0|any/);
  const unitText = readFileSync("/etc/systemd/system/nbs-hourly.service", "utf8");
  const networkLines = unitText.split("\n").filter((line) => /^(IPAddressDeny|IPAddressAllow|RestrictAddressFamilies)=/.test(line));
  assert.equal(networkLines.length, 3, unitText);
  const reaches = (address, port) =>
    sudo(["systemd-run", "--wait", "--pipe", "--quiet", "-p", `User=${FACTORY}`, ...networkLines.flatMap((line) => ["-p", line]), "/usr/bin/timeout", "5", "/bin/bash", "-c", `exec 3<>/dev/tcp/${address}/${port}`]).status === 0;
  assert.equal(reaches(testVm.address, 22), true, "the test VM's SSH");
  assert.equal(reaches(INNER_NETWORK.address, 22), false, "the host's SSH on the bridge");
  assert.equal(reaches(INNER_NETWORK.address, 53), false, "libvirt's DNS forwarder");
  assert.equal(reaches("1.1.1.1", 443), false, "the Internet");
  const fromService = asFactory("cat", join(config.root, "index", "to-review.md"));
  assertRan(fromService, "to-review.md written by the service");
  assert.ok(fromService.stdout.split("\n").some((line) => line.startsWith(`| ${gateBranch} | 1 |`)), fromService.stdout);
  // HRLY-R1: anyone but factory is refused before any change.
  const refused = spawnSync(process.execPath, ["ops/hourly.mjs"], { cwd: REPO, encoding: "utf8" });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /sudo -u factory/);
};

// DEV-D11: a stand-in for a LAN machine, in a network namespace of the dev VM joined by a veth pair: traffic to it
// goes through the copy's forward rules (VM-R5: nothing to the LAN) and never leaves the dev VM. Removed after the run.
const LAN = { namespace: "nbs-test-lan", device: "nbs-test-lan0", address: "10.254.0.1", peer: "10.254.0.2", port: 7777 };
// The namespace's processes stopped, then the namespace (and its veth pair) deleted: also after a crashed run.
const removeLan = () => {
  const pids = sudo(["ip", "netns", "pids", LAN.namespace]).stdout.split(/\s+/).filter(Boolean);
  if (pids.length) sudo(["kill", ...pids]);
  sudo(["ip", "netns", "delete", LAN.namespace]);
};
const lanStandIn = () => {
  removeLan();
  const inNamespace = (...args) => sudo(["ip", "netns", "exec", LAN.namespace, ...args]);
  for (const args of [
    ["ip", "netns", "add", LAN.namespace],
    ["ip", "link", "add", LAN.device, "type", "veth", "peer", "name", "lan1", "netns", LAN.namespace],
    ["ip", "addr", "add", `${LAN.address}/30`, "dev", LAN.device],
    ["ip", "link", "set", LAN.device, "up"],
  ]) assertRan(sudo(args), args.join(" "));
  // Its default route answers any source, NATed or not: a forwarded connection always completes.
  for (const args of [["ip", "addr", "add", `${LAN.peer}/30`, "dev", "lan1"], ["ip", "link", "set", "lan1", "up"], ["ip", "link", "set", "lo", "up"], ["ip", "route", "add", "default", "via", LAN.address]]) assertRan(inNamespace(...args), args.join(" "));
  // A listener in the namespace that counts its connections in a file.
  const count = join(mkdtempSync("/tmp/nbs-lan-"), "count");
  const server = `let n=0;require("net").createServer(s=>{n++;require("fs").writeFileSync(${JSON.stringify(count)},String(n));s.destroy()}).listen(${LAN.port},${JSON.stringify(LAN.peer)})`;
  const child = spawn("sudo", ["-n", "ip", "netns", "exec", LAN.namespace, process.execPath, "-e", server], { stdio: "ignore", detached: true });
  return {
    reachableFromDevVm: () => {
      for (let tries = 0; tries < 10; tries++) {
        if (spawnSync("timeout", ["2", "bash", "-c", `</dev/tcp/${LAN.peer}/${LAN.port}`]).status === 0) return true;
        spawnSync("sleep", ["0.5"]);
      }
      return false;
    },
    connections: () => (existsSync(count) ? Number(readFileSync(count, "utf8")) : 0),
    remove: () => {
      child.unref();
      removeLan();
      sudo(["rm", "-rf", dirname(count)]);
    },
  };
};
let lan;
let lanStarted = false;
after(() => {
  if (lan) lan.remove();
  else if (lanStarted) removeLan();
});
// The copy's forward rule for blocked ranges (VM-R5), by its packet counter: proof that this rule, not another
// filter of the dev VM, dropped the connection.
const blockedDrops = () => {
  const chain = sudo(["nft", "list", "chain", "inet", "nbs_vm", "forward"]);
  assertRan(chain, "nft list chain");
  const packets = chain.stdout.match(/ip daddr @blocked counter packets (\d+)/)?.[1];
  assert.ok(packets !== undefined, `no counted drop of @blocked in the copy's forward chain:\n${chain.stdout}`);
  return Number(packets);
};

step("PRN-R8: the hourly service, in its sandbox, recorded the copy's disks: the root, the archive and the pool", () => {
  const read = asFactory("cat", join(config.root, "index", "disks.json"));
  assertRan(read, "read disks.json written by the service");
  const disks = JSON.parse(read.stdout).disks;
  for (const what of ["root", "archive", `pool ${config.libvirtPool}`]) {
    const disk = disks.find((each) => each.what === what);
    assert.ok(disk && disk.totalBytes > 0 && disk.freeBytes >= 0, `${what}: ${JSON.stringify(disk)}`);
  }
});

step("DEV-R7, DEV-D11: from the test VM, the Internet and SSH to the bridge are reached; the host's other ports and the LAN are not", async () => {
  lanStarted = true;
  lan = lanStandIn();
  // A listener of this test on every address: refused destinations aim at it, never outside the dev VM.
  const reached = [];
  const listener = createServer((socket) => {
    reached.push(socket.localAddress);
    socket.destroy();
  });
  await new Promise((resolve) => listener.listen(0, "0.0.0.0", resolve));
  const { port } = listener.address();
  // ssh's own failure (255) is never read as a refused destination.
  const tcp = (host, to) => {
    const result = inTestVm(`timeout 5 bash -c '</dev/tcp/${host}/${to}' 2>/dev/null`);
    assert.notEqual(result.status, 255, `ssh to the test VM failed: ${result.stderr}`);
    return result.status === 0;
  };
  try {
    assert.ok(tcp(INNER_NETWORK.address, 22), "SSH to the bridge is refused");
    assertRan(inTestVm("curl -sS -o /dev/null --max-time 20 https://deb.debian.org/"), "the Internet from the test VM");
    const own = ownAddress();
    // The host itself (input path): only SSH on the bridge.
    assert.ok(!tcp(INNER_NETWORK.address, port), `bridge port ${port} reached`);
    assert.ok(!tcp(own, port), `${own}:${port} (the copy's host on its outer address) reached`);
    assert.ok(!tcp(own, 22), `${own}:22 (the copy's host SSH on its outer address) reached`);
    // The listener's callbacks run once the event loop turns (tcp() blocks it).
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual(reached, []);
    // The LAN (forward path): a private address that only exists inside the dev VM (DEV-D11).
    assert.ok(lan.reachableFromDevVm(), "control: the LAN stand-in can't be reached even from the dev VM");
    await waitFor("the control connection counted", () => lan.connections() > 0, 1);
    const counted = lan.connections();
    const dropsBefore = blockedDrops();
    assert.ok(!tcp(LAN.peer, LAN.port), `${LAN.peer}:${LAN.port} (the LAN stand-in) reached`);
    assert.ok(blockedDrops() > dropsBefore, "the connection to the LAN stand-in was not dropped by the copy's forward rule");
    assert.equal(lan.connections(), counted, "the LAN stand-in got a connection from the test VM");
  } finally {
    listener.close();
  }
});

// PRM-S5, PRV-S4: on the old layout nbs review can't run, so review-timer installs nothing and says why (PRM-D19).
step("PRM-S5, PRV-R9: review-timer on the old layout installs no timer and says why", () => {
  const run = asUser("review-timer");
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /needs the split layout/);
  const listed = spawnSync("systemctl", ["--user", "list-unit-files", "nbs-review.timer", "--no-legend"], { encoding: "utf8" });
  assert.doesNotMatch(listed.stdout, /nbs-review\.timer/);
});

// PRN-R11, PRN-D17: the host copy uses the old layout (layout not split), where the mailbox can't be read through
// factory's bundle (ADR-0015): nbs project remove refuses there, before any SSH or sudo, and the VM stays as it is. The
// mailbox check itself is covered by project-remove.integration.mjs; the real removal is run by hand (PRN-S8's report).
step("PRN-R11: nbs project remove refuses on the old layout (ADR-0015: no bundle to read the mailbox through), the VM untouched", () => {
  for (const args of [["--dry-run"], []]) {
    const refused = asUser("nbs", "project", "remove", project.name, ...args);
    assert.notEqual(refused.status, 0, refused.stdout);
    assert.match(`${refused.stdout}${refused.stderr}`, /needs the split layout/);
    assert.equal(domainState(), "running", "refused: the VM is untouched");
  }
});

// VM-S10 (VM-R17, VM-Q13: keep the host keys): a re-seed puts a new user key into the existing test VM. Last before
// the shutdown: the copy's own test key is refused afterwards (the next run recreates the VM, DEV-D12). The new key is a
// scratch key in a scratch HOME (create-vm reads ~/.ssh/id_ed25519 from HOME); the copy's test key is never changed.
step("VM-R17: create-vm --reseed puts a new key into the shut-off test VM; host keys and push key unchanged; refused while it runs", async () => {
  const paths = vmPaths(poolPath, project.name);
  await shutDownTestVm();
  assert.equal(domainState(), "shut off");
  const scratchHome = mkdtempSync("/tmp/nbs-reseed-home-");
  after(() => rmSync(scratchHome, { recursive: true, force: true }));
  mkdirSync(join(scratchHome, ".ssh"), { mode: 0o700 });
  const newKey = join(scratchHome, ".ssh", "id_ed25519");
  assertRan(spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "nbs test-host copy (re-seed test key)", "-f", newKey], { encoding: "utf8" }), "ssh-keygen");
  const withNewKey = { ...OWN_KEYS_ONLY, HOME: scratchHome };
  const reseed = (...args) => spawnSync(process.execPath, ["ops/create-vm.mjs", project.name, "--reseed", ...args], { cwd: REPO, encoding: "utf8", env: withNewKey, maxBuffer: 64 * 1024 * 1024 });
  const knownHostsBefore = readFileSync(paths.knownHosts, "utf8");
  const pushKeyBefore = readFileSync(paths.pushKey, "utf8");
  const seedBefore = readFileSync(paths.seedIso);
  const backups = () => readdirSync(poolPath).filter((name) => name.startsWith(`${vm}.seed`) && name.includes(".bak-"));
  const backupsBefore = backups();

  // --dry-run: the plan, nothing changed.
  const dry = reseed("--dry-run");
  assertRan(dry, "create-vm --reseed --dry-run");
  assert.match(dry.stdout, /dry run/);
  assert.equal(domainState(), "shut off", "--dry-run started the VM");
  assert.deepEqual(readFileSync(paths.seedIso), seedBefore, "--dry-run changed the seed");
  assert.deepEqual(backups(), backupsBefore);

  const done = reseed();
  assertRan(done, "create-vm --reseed");
  assert.equal(domainState(), "running", "the VM is left running (VM-D19)");
  assert.equal(backups().length, backupsBefore.length + 2, "the old seed folder and ISO kept as .bak-<stamp>");
  assert.notDeepEqual(readFileSync(paths.seedIso), seedBefore, "a new seed");
  // VM-Q13: the host keys are kept: the recorded file is unchanged and still checks the VM (StrictHostKeyChecking=yes).
  assert.equal(readFileSync(paths.knownHosts, "utf8"), knownHostsBefore, "the recorded host keys were rewritten");
  assert.equal(readFileSync(paths.pushKey, "utf8"), pushKeyBefore, "the recorded push key changed");
  const address = domainAddress(vm);
  assert.match(readFileSync(join(SCRATCH_SSH, "config.d", vm), "utf8"), new RegExp(`^  HostName ${address.replaceAll(".", "\\.")}$`, "m"), "the SSH entry names the VM's address");
  const asKey = (key, command) => spawnSync("ssh", [...vmSshOptions(paths.knownHosts), "-o", "IdentitiesOnly=yes", "-i", key, `agent@${address}`, command], { encoding: "utf8", env: OWN_KEYS_ONLY, timeout: 60 * 1000 });
  const authorized = asKey(newKey, "cat ~/.ssh/authorized_keys");
  assertRan(authorized, "log in with the new key");
  assert.equal(authorized.stdout.trim(), readFileSync(`${newKey}.pub`, "utf8").trim(), "authorized_keys holds the new key alone");
  const oldKey = asKey(USER_KEY, "true");
  assert.notEqual(oldKey.status, 0, "the old key still logs in");
  assert.match(oldKey.stderr, /Permission denied/, oldKey.stderr);
  // VM-D6: the VM's push key is the one it made at creation.
  assert.equal(asKey(newKey, "cat ~/.ssh/nbs_push.pub").stdout.trim(), pushKeyBefore.trim());

  // A second --reseed is refused while the VM runs: nothing changes.
  const seedReseeded = readFileSync(paths.seedIso);
  const again = reseed();
  assert.equal(again.status, 1, `${again.stdout}\n${again.stderr}`);
  assert.match(again.stdout, new RegExp(`${vm} is running`));
  assert.equal(backups().length, backupsBefore.length + 2);
  assert.deepEqual(readFileSync(paths.seedIso), seedReseeded, "the refused run changed the seed");
  assert.equal(readFileSync(paths.knownHosts, "utf8"), knownHostsBefore);

  // The VM left as found (test-host run of run 7: the migration file, run after this one, logs in with the copy's own
  // key and never recreates the VM): re-seeded back with the copy's own key, and the seeds this step kept removed.
  await shutDownTestVm();
  const back = spawnSync(process.execPath, ["ops/create-vm.mjs", project.name, "--reseed"], { cwd: REPO, encoding: "utf8", env: OWN_KEYS_ONLY, maxBuffer: 64 * 1024 * 1024 });
  assertRan(back, "create-vm --reseed with the copy's own key");
  assertRan(asKey(USER_KEY, "true"), "the copy's own key logs in again");
  for (const name of backups().filter((kept) => !backupsBefore.includes(kept))) assertRan(sudo(["rm", "-rf", "--one-file-system", "--", join(poolPath, name)]), `remove ${name}`);
  assert.deepEqual(backups(), backupsBefore, "the seeds this step kept are gone");
});

// After a failed step the test VM is left running, to look into; this step shuts it down, or the next run before a
// base image build (one nested VM at a time).
step("DEV-R7: the test VM shuts down at the end, its memory back for the next run", async () => {
  await shutDownTestVm();
  assert.equal(domainState(), "shut off");
});
