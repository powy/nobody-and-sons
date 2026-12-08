// Test-host run of the workspaces migration (spec docs/specs/WS-workspaces.md, WS-R11, WS-S5e): the host copy, built
// in the old layout by host-copy.testhost.mjs, is moved by migrate-workspaces as a user would run it, from a scratch
// checkout whose host file sets workspaces.root: its dry run (nothing changed), an interrupted copy (a leftover
// .nbs-new: stopped before any change, then resumed), the migration, a second run (nothing left to move), then the
// test VM, provisioned again, pushes through the gate to the new mailbox, and an hourly pass copies its logs into
// development-logs/.
// CHANGES THE SYSTEM: refuses to run without /etc/nbs/test-host, so never on the real host (DEV-R6).
// It leaves the host copy in the new layout (the scratch checkout is removed): host-copy.testhost.mjs, run again,
// rebuilds the old layout beside it (a new bare repo and archive under paths.root, units for the old layout); the
// next run of this file then removes the earlier run's workspaces root (test data only) before moving again.
// Prerequisite: host-copy.testhost.mjs has run in this dev VM (the old layout, the test VM nbs-sample shut off or
// running); passwordless sudo; about 2.5 GiB of free memory for the test VM.
// Never run beside host-copy.testhost.mjs (node --test runs files in parallel): it only runs when asked by name:
//   NBS_TEST_MIGRATION=1 node --test ops/lib/migrate-workspaces.testhost.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePoolPath } from "./base-image-plan.mjs";
import { loadConfig } from "./config.mjs";
import { vmPaths } from "./create-vm-plan.mjs";
import { AUTHORIZED_KEYS, FACTORY, factoryPaths, projectPaths, workspacePaths } from "./layout.mjs";
import { LIBVIRT_URI, domainAddress } from "./libvirt.mjs";
import { vmName, vmSshOptions } from "./vm-content.mjs";
import { requireTestHost } from "./testhost-guard.mjs";

const ASKED = process.env.NBS_TEST_MIGRATION === "1";
if (ASKED) requireTestHost();

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const HOST_NAME = "nbs-nobody-and-sons";
const WORKSPACES_ROOT = "/var/lib/nbs-ws-test";

const sudo = (args, { cwd = "/" } = {}) => spawnSync("sudo", ["-n", ...args], { cwd, encoding: "utf8" });
const asFactory = (...args) => sudo(["-u", FACTORY, "-H", ...args]);
const assertRan = (result, what) => assert.equal(result.status, 0, `${what}\n${result.stdout}\n${result.stderr}`);
const exists = (path) => sudo(["test", "-e", path]).status === 0;
const virsh = (...args) => spawnSync("virsh", ["--connect", LIBVIRT_URI, ...args], { encoding: "utf8" });
const systemctl = (...args) => spawnSync("systemctl", args, { encoding: "utf8" }).stdout.trim();
// No ssh-agent: the copy's own test key alone (DEV-D10).
const { SSH_AUTH_SOCK: _agentSocket, ...OWN_KEYS_ONLY } = process.env;
const USER_KEY = join(homedir(), ".ssh", "id_ed25519");

// DEV-D7: one step per test; after a failed step the rest is skipped. Nothing runs unless asked by name.
let failedStep = null;
const step = (name, body) =>
  test(name, async (t) => {
    if (!ASKED) return t.skip("asked by name only: NBS_TEST_MIGRATION=1 (never beside host-copy.testhost.mjs)");
    if (failedStep) return t.skip(`an earlier step failed: ${failedStep}`);
    try {
      await body(t);
    } catch (error) {
      failedStep = name;
      throw error;
    }
  });

const loaded = loadConfig(join(REPO, "config"), HOST_NAME);
assert.ok(loaded.ok, JSON.stringify(loaded.errors));
const old = loaded.config;
const project = old.projects[0];
const vm = vmName(project.name);
const before = projectPaths(old.root, project.name);
const migrated = { ...old, workspacesRoot: WORKSPACES_ROOT };
const moved = workspacePaths(migrated, project.name);

let checkout;
// migrate-workspaces and provision-vm as the user runs them, from the scratch checkout (its host file has the setting).
const fromCheckout = (name, ...args) =>
  spawnSync(process.execPath, [`ops/${name}.mjs`, ...args], { cwd: checkout, encoding: "utf8", env: OWN_KEYS_ONLY, maxBuffer: 64 * 1024 * 1024, timeout: 30 * 60 * 1000 });
const migrate = (...args) => fromCheckout("migrate-workspaces", ...args);

const domainState = () => virsh("domstate", vm).stdout.trim();
const waitFor = async (what, check, minutes) => {
  const deadline = Date.now() + minutes * 60 * 1000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  assert.fail(`${what}: not within ${minutes} min`);
};
const shutDownVm = async () => {
  if (domainState() !== "running") return;
  virsh("shutdown", vm);
  await waitFor(`${vm} shut off`, () => domainState() === "shut off", 3).catch(() => virsh("destroy", vm));
};
let testVm;
const inTestVm = (command) =>
  spawnSync("ssh", [...vmSshOptions(testVm.knownHosts), "-o", "IdentitiesOnly=yes", "-i", USER_KEY, `agent@${testVm.address}`, command], { encoding: "utf8", env: OWN_KEYS_ONLY, timeout: 5 * 60 * 1000 });

// What a dry run or a stopped run must leave as it was.
const snapshot = () => ({
  bareRepo: exists(before.bareRepo),
  archive: exists(before.archive),
  keys: sudo(["sha256sum", AUTHORIZED_KEYS]).stdout,
  timer: systemctl("is-enabled", "nbs-hourly.timer"),
  mailbox: exists(moved.mailbox),
  logs: exists(moved.logs),
});

after(async () => {
  if (!ASKED) return;
  await shutDownVm();
  if (checkout) rmSync(checkout, { recursive: true, force: true });
});

step("WS-R11: the host copy is in the old layout (host-copy.testhost.mjs ran), its workspaces root fresh, a scratch checkout with the setting", async () => {
  assert.equal(hostname(), HOST_NAME, `this VM is ${hostname()}, not ${HOST_NAME}`);
  assert.ok(exists(before.bareRepo) && exists(before.archive), `no old layout at ${old.root}: run host-copy.testhost.mjs first`);
  assert.equal(virsh("dominfo", vm).status, 0, `no test VM ${vm}: run host-copy.testhost.mjs first`);
  // An earlier run's workspaces (test data of the copy only), so that this run moves again from the old layout.
  assertRan(sudo(["rm", "-rf", WORKSPACES_ROOT]), "remove the earlier run's workspaces root");
  assertRan(sudo(["install", "-d", "-o", process.env.USER ?? "agent", "-g", process.env.USER ?? "agent", "-m", "755", WORKSPACES_ROOT]), "make the workspaces root");
  checkout = mkdtempSync(join(tmpdir(), "nbs-migrate-"));
  cpSync(REPO, checkout, { recursive: true, filter: (source) => !source.split("/").includes(".git") });
  const hostFile = join(checkout, "config", "hosts", `${HOST_NAME}.json`);
  const host = JSON.parse(execFileSync("cat", [hostFile], { encoding: "utf8" }));
  writeFileSync(hostFile, `${JSON.stringify({ ...host, workspaces: { root: WORKSPACES_ROOT } }, null, 2)}\n`);
  await shutDownVm();
  assert.equal(domainState(), "shut off");
});

step("WS-R10: a dry run changes nothing and shows every step", () => {
  const was = snapshot();
  const result = migrate("--dry-run");
  assert.match(result.stdout, /migrate-workspaces: host nbs-nobody-and-sons \(dry run/, result.stdout);
  for (const name of ["move-workspace", "install-host", "rewrite-gate-keys"]) assert.match(result.stdout, new RegExp(`ops/${name}\\.mjs`), `${name}\n${result.stdout}`);
  assert.deepEqual(snapshot(), was);
});

step("WS-R10: a leftover .nbs-new (an interrupted copy) stops the run before any move, saying what to remove; the timer is held, and said so", () => {
  mkdirSync(join(moved.workspace, "development-logs.nbs-new"), { recursive: true });
  const was = snapshot();
  const result = migrate();
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stdout, /development-logs\.nbs-new is left from an interrupted copy: remove it/, result.stdout);
  assert.match(result.stdout, /hourly timer is still held \(disabled\)/, result.stdout);
  assert.deepEqual({ ...snapshot(), timer: was.timer }, was, "something moved");
  assert.equal(systemctl("is-enabled", "nbs-hourly.timer"), "disabled");
  rmSync(join(moved.workspace, "development-logs.nbs-new"), { recursive: true });
});

step("WS-R10: the migration moves the mailbox and the archive, rewrites the forced command, enables the timer again, and says what is left to do", () => {
  const result = migrate();
  assertRan(result, "migrate-workspaces");
  assert.equal(exists(before.bareRepo), false, "the old bare repo is still there");
  assert.equal(exists(before.archive), false, "the old archive is still there");
  assertRan(asFactory("git", `--git-dir=${moved.mailbox}`, "rev-parse", "refs/heads/main"), "main in the mailbox");
  assert.equal(sudo(["stat", "-c", "%U", join(moved.mailbox, "hooks", "pre-receive")]).stdout.trim(), "root", "the hook is still root's");
  assert.ok(exists(join(moved.logs, "vm-logs")), "the archive's logs in development-logs/");
  assert.match(sudo(["cat", AUTHORIZED_KEYS]).stdout, new RegExp(`command="git-gate ${project.name} ${moved.mailbox}" ssh-ed25519 `));
  assert.equal(systemctl("is-enabled", "nbs-hourly.timer"), "enabled");
  assert.equal(systemctl("is-active", "nbs-hourly.timer"), "active");
  assert.match(result.stdout, new RegExp(`node ops/provision-vm\\.mjs ${project.name} before its director resumes`), result.stdout);
});

step("WS-R10: a second run moves nothing and rewrites no key", () => {
  const was = snapshot();
  const result = migrate();
  assertRan(result, "second migrate-workspaces");
  // Per project: its check and its move; then rewrite-gate-keys.
  assert.equal(result.stdout.match(/^Nothing to do\.$/gm)?.length, 2 * migrated.projects.length + 1, result.stdout);
  assert.deepEqual(snapshot(), was);
});

step("WS-R10, WS-D5: provision-vm sets the VM's origin to the mailbox (shown in its plan)", async () => {
  assertRan(virsh("start", vm), `start ${vm}`);
  const pool = parsePoolPath(virsh("pool-dumpxml", migrated.libvirtPool).stdout);
  await waitFor(`${vm} address`, () => domainAddress(vm) !== null, 5);
  testVm = { address: domainAddress(vm), knownHosts: vmPaths(pool, project.name).knownHosts };
  await waitFor(`${vm} SSH`, () => inTestVm("true").status === 0, 5);
  const result = fromCheckout("provision-vm", project.name);
  assertRan(result, "provision-vm");
  assert.match(result.stdout, /git remote set-url origin/, result.stdout);
  const origin = inTestVm(`git -C ~/${project.name} remote get-url origin`);
  assert.match(origin.stdout.trim(), new RegExp(`:${moved.mailbox}$`));
});

let branch;
step("WS-R7: from the test VM, a branch goes through the gate into the new mailbox", (t) => {
  branch = `test/gate-ws-${Date.now()}`;
  t.after(() => asFactory("git", `--git-dir=${moved.mailbox}`, "update-ref", "-d", `refs/heads/${branch}`));
  const commit = [`cd ~/${project.name}`, "git fetch --quiet origin", `git switch --quiet -c ${branch} origin/main`, `git -c user.name=nbs-test -c user.email=test@nbs.invalid commit --quiet --allow-empty -m "test: gate after the migration"`].join(" && ");
  assertRan(inTestVm(commit), "commit in the test VM");
  assertRan(inTestVm(`cd ~/${project.name} && git push --quiet origin ${branch}`), "push through the gate");
  const pushed = asFactory("git", `--git-dir=${moved.mailbox}`, "rev-parse", `refs/heads/${branch}`);
  assertRan(pushed, "the branch in the mailbox");
  assert.equal(pushed.stdout.trim(), inTestVm(`git -C ~/${project.name} rev-parse HEAD`).stdout.trim());
});

step("WS-R5, WS-R11: an hourly pass copies the test VM's logs into development-logs/ and lists the branch in the factory's state", () => {
  const marker = `migrated-${Date.now()}`;
  assertRan(inTestVm(`mkdir -p ~/.agent-workflow/logs/ws-test && echo moved > ~/.agent-workflow/logs/ws-test/${marker}`), "a log line in the test VM");
  assertRan(sudo(["systemctl", "start", "nbs-hourly.service"]), "start nbs-hourly.service");
  assert.equal(systemctl("show", "nbs-hourly.service", "--property=Result", "--value"), "success", systemctl("status", "nbs-hourly.service"));
  assertRan(asFactory("test", "-f", join(moved.logs, "vm-logs", "agent-workflow", "ws-test", marker)), "the log copied into development-logs/");
  const queue = asFactory("cat", factoryPaths(migrated).toReview);
  assertRan(queue, "to-review.md in the factory's state");
  assert.ok(queue.stdout.split("\n").some((line) => line.startsWith(`| ${branch} |`)), queue.stdout);
});
