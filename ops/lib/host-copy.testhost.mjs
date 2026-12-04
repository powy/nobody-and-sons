// Test-host run, first half (DEV-R7, spec docs/specs/DEV-test-host-profile.md, DEV-S3): the factory's host
// scripts run for real in the host copy inside the nbs dev VM, in the order of a real host install.
// The tests depend on each other, so they stay in this one file (node --test runs files in parallel).
// CHANGES THE SYSTEM: refuses to run without /etc/nbs/test-host, so never on the real host (DEV-R6).
// Prerequisite: the nbs dev VM after `provision-vm` with testHost (DEV-R4); passwordless sudo; Internet
// access (install-host downloads the factory's Node). Nothing here reaches GitHub.
// Run in the dev VM, from the checkout: node --test "ops/**/*.testhost.mjs"
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.mjs";
import { TABLES } from "./firewall-content.mjs";
import { FACTORY, projectPaths } from "./layout.mjs";
import { INNER_NETWORK } from "./provision-vm-plan.mjs";
import { requireTestHost } from "./test-host-guard.mjs";

requireTestHost();

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const HOST_NAME = "nbs-nobody-and-sons";

const loaded = loadConfig(join(REPO, "config"), HOST_NAME);
assert.ok(loaded.ok, JSON.stringify(loaded.errors));
const { config } = loaded;
const project = config.projects[0];
const { bareRepo } = projectPaths(config.root, project.name);

const sudo = (args) => spawnSync("sudo", ["-n", ...args], { cwd: REPO, encoding: "utf8" });
// The scripts run with this test's Node, as a user would run them with sudo before /opt/nbs exists.
const script = (name, ...args) => sudo([process.execPath, `ops/${name}.mjs`, ...args]);
const asFactory = (...args) => sudo(["-u", FACTORY, "-H", ...args]);
const assertRan = (result, what) => assert.equal(result.status, 0, `${what}\n${result.stdout}\n${result.stderr}`);
const git = (...args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8" }).trim();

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
    socket.once("error", reject);
  });

// sshd's settings for a connection of `user` to `address`, as `sshd -T` resolves them (Match blocks included).
const sshdSettingsFor = (user, address) => {
  const result = sudo(["sshd", "-T", "-C", `user=${user},host=test,addr=${address},laddr=${address},lport=22`]);
  assertRan(result, "sshd -T");
  return result.stdout;
};

const assertAgentKeepsSsh = async () => {
  const address = ownAddress();
  assert.match(await sshBanner(address), /^SSH-2\.0-/, `no SSH server on ${address}:22`);
  assert.match(sshdSettingsFor("agent", address), /^allowusers agent$/m, "agent is no longer allowed");
};

let scratch;
after(() => scratch && rmSync(scratch, { recursive: true, force: true }));

test("DEV-R7: the guard and the config fit this VM", () => {
  assert.equal(hostname(), HOST_NAME, "the copy finds its host file by hostname, with no --host");
  assert.equal(project.testHost, false);
});

test("DEV-R7: install-host sets up the copy, and a second run plans nothing", () => {
  assertRan(script("install-host"), "install-host");
  const again = script("install-host", "--dry-run");
  assertRan(again, "install-host --dry-run");
  assert.match(again.stdout, /^Nothing to do\.$/m, again.stdout);
});

test("DEV-R7: the copy's gate listens on the inner bridge, for factory only", async () => {
  assert.match(await sshBanner(INNER_NETWORK.address), /^SSH-2\.0-/);
  assert.match(sshdSettingsFor(FACTORY, INNER_NETWORK.address), /^allowusers factory$/m);
});

test("DEV-R7: agent's SSH still works after the host install (DEV-R4 drop-in, DEV-D5)", async () => {
  await assertAgentKeepsSsh();
  const socket = spawnSync("systemctl", ["is-active", "ssh.socket"], { encoding: "utf8" });
  assert.equal(socket.stdout.trim(), "active");
});

test("DEV-R7: add-project adds the test project, its bare repo seeded from this checkout without GitHub", () => {
  assertRan(script("add-project", project.name), "add-project");
  // The gate refuses main (pre-receive), so main is fetched by factory, like add-project's fetch from GitHub.
  scratch = mkdtempSync(join(tmpdir(), "nbs-seed-"));
  chmodSync(scratch, 0o755);
  const bundle = join(scratch, "checkout.bundle");
  git("bundle", "create", "--quiet", bundle, "HEAD");
  chmodSync(bundle, 0o644);
  assertRan(asFactory("git", `--git-dir=${bareRepo}`, "fetch", "--quiet", bundle, "HEAD:refs/heads/main"), "seed main");
  const main = asFactory("git", `--git-dir=${bareRepo}`, "rev-parse", "refs/heads/main");
  assertRan(main, "rev-parse main");
  assert.equal(main.stdout.trim(), git("rev-parse", "HEAD"));
  const again = script("add-project", project.name, "--dry-run");
  assertRan(again, "add-project --dry-run");
  assert.match(again.stdout, /^Nothing to do\.$/m, again.stdout);
});

test("DEV-R7: the VM firewall loads in the copy, and a second run plans nothing", () => {
  assertRan(script("vm-firewall"), "vm-firewall");
  const tables = sudo(["nft", "list", "tables"]);
  assertRan(tables, "nft list tables");
  for (const { family, name } of TABLES) assert.match(tables.stdout, new RegExp(`^table ${family} ${name}$`, "m"));
  const again = script("vm-firewall", "--dry-run");
  assertRan(again, "vm-firewall --dry-run");
  assert.match(again.stdout, /^Nothing to do\.$/m, again.stdout);
});

test("DEV-R7: agent's SSH still works with the VM firewall loaded", async () => {
  await assertAgentKeepsSsh();
});
