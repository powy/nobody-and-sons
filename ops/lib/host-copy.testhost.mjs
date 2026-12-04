// Test-host run, first half (DEV-R7, spec docs/specs/DEV-test-host-profile.md, DEV-S3): the factory's host
// scripts run for real in the host copy inside the nbs dev VM, in the order of a real host install.
// The steps depend on each other, so they stay in this one file (node --test runs files in parallel) and
// a failed step skips the ones after it (DEV-D7).
// CHANGES THE SYSTEM: refuses to run without /etc/nbs/test-host, so never on the real host (DEV-R6).
// Prerequisite: the nbs dev VM after `provision-vm` with testHost (DEV-R4); passwordless sudo; Internet
// access (install-host downloads the factory's Node, vm-firewall asks OpenDNS for the public address).
// Nothing here reaches GitHub.
// Run in the dev VM, from the checkout: node --test "ops/**/*.testhost.mjs"
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.mjs";
import { TABLES } from "./firewall-content.mjs";
import { FACTORY, projectPaths } from "./layout.mjs";
import { INNER_NETWORK, SSH_DROPIN_FILE, SSH_SOCKET_DROPIN_FILE, sshDropinContent, sshSocketDropinContent } from "./provision-vm-plan.mjs";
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

// DEV-D7: one step per test; after a failed step the rest is skipped, never run on a half-built copy.
let failedStep = null;
const step = (name, body) =>
  test(name, async (t) => {
    if (failedStep) return t.skip(`an earlier step failed: ${failedStep}`);
    try {
      await body();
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
  // DEV-D6: the gate refuses main (pre-receive), so factory fetches it, as add-project does from GitHub.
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
