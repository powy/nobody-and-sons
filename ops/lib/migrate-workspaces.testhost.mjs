// Test-host run of the workspaces migration (spec docs/specs/WS-workspaces.md, WS-R11, WS-S5e, WS-D15): the host copy,
// built in the old layout by host-copy.testhost.mjs, is moved by migrate-workspaces as a user would run it, from a
// scratch checkout whose host file sets workspaces.root. The workspaces root is a tmpfs mount, another filesystem than
// paths.root, so every move is a real copy, its checks and its rename, the old copy left. Steps: the old layout with a
// pushed branch and the archive's files recorded; a dry run (nothing changed); an interrupted copy (a leftover
// .nbs-new: stopped before any move, then resumed); the migration (the same branches and files, root's hooks, the old
// copies left and named); a second run (nothing left to move); then the test VM, provisioned again, pushes through the
// gate to the new mailbox, and an hourly pass copies its logs into development-logs/ and lists the branch.
// LAY-S1 (ADR-0023): workspaces.root is gone; the split layout has one root, so the move from another root waits for
// LAY-S5 (migrate-layout --from <old root>), which rewrites this file. Until then its steps are skipped, even when asked.
// CHANGES THE SYSTEM: refuses to run without /etc/nbs/test-host, so never on the real host (DEV-R6).
// It leaves the host copy migrated (the scratch checkout is removed; the tmpfs stays mounted until the next run or a
// reboot): host-copy.testhost.mjs, run again, keeps the old bare repo and archive (left by the copy) and rewrites the
// units and the forced command for the old layout; the next run of this file empties the tmpfs before moving again.
// Prerequisite: host-copy.testhost.mjs has run in this dev VM (the old layout, the test VM nbs-sample); passwordless
// sudo; about 2.5 GiB of free memory for the test VM. The tmpfs is limited to 8 GiB (a cap, not memory taken: the moved
// data is a few MiB), because the hourly pass needs 5 GiB free on the logs' filesystem before it copies.
// Never beside host-copy.testhost.mjs (node --test runs files in parallel): host-copy skips its steps while this
// file's variable is set, and this file skips its steps unless it is set:
//   NBS_TEST_MIGRATION=1 node --test ops/lib/migrate-workspaces.testhost.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePoolPath } from "./base-image-plan.mjs";
import { loadConfig } from "./config.mjs";
import { vmPaths } from "./create-vm-plan.mjs";
import { AUTHORIZED_KEYS, FACTORY, factoryPaths, projectPaths, workspacePaths } from "./layout.mjs";
import { LIBVIRT_URI, domainAddress } from "./libvirt.mjs";
import { cloneUrl, originUrl } from "./provision-vm-plan.mjs";
import { vmName, vmSshOptions } from "./vm-content.mjs";
import { requireTestHost } from "./testhost-guard.mjs";

requireTestHost();
const ASKED = process.env.NBS_TEST_MIGRATION === "1";
const MIGRATION_FROM_ANOTHER_ROOT = false;

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const HOST_NAME = "nbs-nobody-and-sons";
const WORKSPACES_ROOT = "/var/lib/nbs-ws-test";
const HOURLY_UNIT = "/etc/systemd/system/nbs-hourly.service";

const sudo = (args, { cwd = "/" } = {}) => spawnSync("sudo", ["-n", ...args], { cwd, encoding: "utf8" });
const asFactory = (...args) => sudo(["-u", FACTORY, "-H", ...args]);
const assertRan = (result, what) => assert.equal(result.status, 0, `${what}\n${result.stdout}\n${result.stderr}`);
const exists = (path) => sudo(["test", "-e", path]).status === 0;
const virsh = (...args) => spawnSync("virsh", ["--connect", LIBVIRT_URI, ...args], { encoding: "utf8" });
const systemctl = (...args) => spawnSync("systemctl", args, { encoding: "utf8" }).stdout.trim();
// No ssh-agent: the copy's own test key alone (DEV-D10).
const { SSH_AUTH_SOCK: _agentSocket, ...OWN_KEYS_ONLY } = process.env;
const USER_KEY = join(homedir(), ".ssh", "id_ed25519");

// DEV-D7, WS-D15: one step per test; after a failed step the rest is skipped. Nothing runs unless asked by name.
let failedStep = null;
const step = (name, body) =>
  test(name, async (t) => {
    if (!ASKED) return t.skip("asked by name only: NBS_TEST_MIGRATION=1 (never beside host-copy.testhost.mjs)");
    if (!MIGRATION_FROM_ANOTHER_ROOT) return t.skip("LAY-S5: the move from another root to the split layout (--from) is not built yet");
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
const migrated = { ...old, root: WORKSPACES_ROOT, layout: "split" };
const moved = workspacePaths(migrated, project.name);

let checkout;
// migrate-workspaces and provision-vm as the user runs them, from the scratch checkout (its host file has the setting).
const fromCheckout = (name, ...args) =>
  spawnSync(process.execPath, [`ops/${name}.mjs`, ...args], { cwd: checkout, encoding: "utf8", env: OWN_KEYS_ONLY, maxBuffer: 64 * 1024 * 1024, timeout: 30 * 60 * 1000 });

const waitFor = async (what, check, minutes) => {
  const deadline = Date.now() + minutes * 60 * 1000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  assert.fail(`${what}: not within ${minutes} min`);
};
// The timer stopped and no pass running: one the timer starts (Persistent=true, an hour's boundary) would make the
// migration stop on "the hourly pass is running", or the test's own pass merge into it (as host-copy guards).
const quietHourly = async () => {
  assertRan(sudo(["systemctl", "stop", "nbs-hourly.timer"]), "stop nbs-hourly.timer");
  await waitFor("the hourly pass to end", () => ["inactive", "failed"].includes(systemctl("show", "-p", "ActiveState", "--value", "nbs-hourly.service")), 10);
};
const migrate = async (...args) => {
  await quietHourly();
  return fromCheckout("migrate-workspaces", ...args);
};

const domainState = () => virsh("domstate", vm).stdout.trim();
const shutDownVm = async () => {
  if (domainState() !== "running") return;
  virsh("shutdown", vm);
  await waitFor(`${vm} shut off`, () => domainState() === "shut off", 3).catch(() => virsh("destroy", vm));
};
let testVm;
const inTestVm = (command) =>
  spawnSync("ssh", [...vmSshOptions(testVm.knownHosts), "-o", "IdentitiesOnly=yes", "-i", USER_KEY, `agent@${testVm.address}`, command], { encoding: "utf8", env: OWN_KEYS_ONLY, timeout: 5 * 60 * 1000 });

// A repo's branches and an archive's files, as factory sees them: what the move must keep.
const branches = (gitDir) => asFactory("git", `--git-dir=${gitDir}`, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/").stdout;
// A folder's size is the filesystem's own bookkeeping (it differs on a tmpfs): sizes are for files only, as the
// migration's own check (treeDifferences).
const files = (folder) =>
  [...asFactory("find", folder, "-mindepth", "1", "-printf", "%P %y %m %u\\n").stdout.split("\n"), ...asFactory("find", folder, "-type", "f", "-printf", "%P size %s\\n").stdout.split("\n")].filter(Boolean).sort();

// What a dry run or a stopped run must leave as it was.
const snapshot = () => ({
  bareRepo: exists(before.bareRepo),
  archive: exists(before.archive),
  keys: sudo(["sha256sum", AUTHORIZED_KEYS]).stdout,
  unit: sudo(["sha256sum", HOURLY_UNIT]).stdout,
  timer: systemctl("is-enabled", "nbs-hourly.timer"),
  mailbox: exists(moved.mailbox),
  logs: exists(moved.logs),
});

const BEFORE_BRANCH = "test/gate-ws-before";
let recorded;

after(async () => {
  if (!ASKED) return;
  await shutDownVm();
  sudo(["systemctl", "start", "nbs-hourly.timer"]);
  if (checkout) rmSync(checkout, { recursive: true, force: true });
});

step("WS-R11: the host copy in the old layout, with a pushed branch and the archive's files recorded; an empty tmpfs as the workspaces root; a scratch checkout with the setting", async () => {
  assert.equal(hostname(), HOST_NAME, `this VM is ${hostname()}, not ${HOST_NAME}`);
  assert.ok(exists(before.bareRepo) && exists(before.archive), `no old layout at ${old.root}: run host-copy.testhost.mjs first`);
  assert.equal(virsh("dominfo", vm).status, 0, `no test VM ${vm}: run host-copy.testhost.mjs first`);
  await shutDownVm();
  assert.equal(domainState(), "shut off");
  // A branch as a VM's push leaves it (host-copy removes its own gate branches at its end).
  const main = asFactory("git", `--git-dir=${before.bareRepo}`, "rev-parse", "refs/heads/main");
  assertRan(main, "main in the old bare repo");
  assertRan(asFactory("git", `--git-dir=${before.bareRepo}`, "update-ref", `refs/heads/${BEFORE_BRANCH}`, main.stdout.trim()), "a branch in the old bare repo");
  recorded = { branches: branches(before.bareRepo), files: files(before.archive) };
  assert.ok(recorded.files.length > 1, "the old archive is empty");
  // Another filesystem than paths.root: a tmpfs, the user's, 755 (an earlier run's is emptied: test data only).
  const { uid, gid } = userInfo();
  if (sudo(["mountpoint", "-q", WORKSPACES_ROOT]).status === 0) assertRan(sudo(["umount", WORKSPACES_ROOT]), "unmount the earlier run's tmpfs");
  assertRan(sudo(["rm", "-rf", WORKSPACES_ROOT]), "remove the earlier run's workspaces root");
  assertRan(sudo(["mkdir", "-m", "755", WORKSPACES_ROOT]), "make the mount point");
  assertRan(sudo(["mount", "-t", "tmpfs", "-o", `size=8g,mode=755,uid=${uid},gid=${gid}`, "nbs-ws-test", WORKSPACES_ROOT]), "mount the tmpfs");
  assert.notEqual(spawnSync("stat", ["-c", "%d", WORKSPACES_ROOT], { encoding: "utf8" }).stdout, sudo(["stat", "-c", "%d", old.root]).stdout, "the same filesystem");
  checkout = mkdtempSync(join(tmpdir(), "nbs-migrate-"));
  cpSync(REPO, checkout, { recursive: true, filter: (source) => !source.split("/").includes(".git") });
  const hostFile = join(checkout, "config", "hosts", `${HOST_NAME}.json`);
  writeFileSync(hostFile, `${JSON.stringify({ ...JSON.parse(readFileSync(hostFile, "utf8")), layout: "split", paths: { root: WORKSPACES_ROOT } }, null, 2)}\n`);
});

step("WS-R10: a dry run changes nothing and shows every step", async () => {
  await quietHourly(); // stops the timer: is-enabled, which the snapshot reads, stays as it was
  const was = snapshot();
  const result = fromCheckout("migrate-workspaces", "--dry-run");
  assert.match(result.stdout, /migrate-workspaces: host nbs-nobody-and-sons \(dry run/, result.stdout);
  for (const name of ["move-workspace", "install-host", "rewrite-gate-keys"]) assert.match(result.stdout, new RegExp(`ops/${name}\\.mjs`), `${name}\n${result.stdout}`);
  assert.deepEqual(snapshot(), was);
});

step("WS-R10: a leftover .nbs-new (an interrupted copy) stops the run before any move, saying what to remove; the timer is held, and said so", async () => {
  mkdirSync(join(moved.workspace, "development-logs.nbs-new"), { recursive: true });
  const was = snapshot();
  const result = await migrate();
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stdout, /development-logs\.nbs-new is left from an interrupted copy: remove it/, result.stdout);
  assert.match(result.stdout, /hourly timer is still held \(disabled\)/, result.stdout);
  assert.deepEqual({ ...snapshot(), timer: was.timer }, was, "something moved");
  assert.equal(systemctl("is-enabled", "nbs-hourly.timer"), "disabled");
  rmSync(join(moved.workspace, "development-logs.nbs-new"), { recursive: true });
});

step("WS-R10: the migration copies the mailbox and the archive across filesystems, intact, root's hooks kept, the old copies left and named; the forced command rewritten; the timer enabled again", async () => {
  const result = await migrate();
  assertRan(result, "migrate-workspaces");
  assert.equal(branches(moved.mailbox), recorded.branches, "the mailbox's branches");
  assert.deepEqual(files(moved.logs), recorded.files, "development-logs/ against the old archive");
  assertRan(asFactory("git", `--git-dir=${moved.mailbox}`, "fsck", "--no-dangling", "--no-progress"), "git fsck of the mailbox");
  assert.equal(sudo(["stat", "-c", "%U", join(moved.mailbox, "hooks"), join(moved.mailbox, "hooks", "pre-receive")]).stdout, "root\nroot\n", "hooks/ and pre-receive still root's");
  // Raw logs are never deleted by a script: the old copies stay, named in the plan.
  assert.ok(exists(before.bareRepo) && exists(before.archive), "an old copy was removed");
  assert.match(result.stdout, new RegExp(`${before.archive.replaceAll("/", "\\/")} is left`), result.stdout);
  const keys = sudo(["cat", AUTHORIZED_KEYS]).stdout;
  assert.match(keys, new RegExp(`command="git-gate ${project.name} ${moved.mailbox}" ssh-ed25519 `));
  assert.doesNotMatch(keys, new RegExp(`command="git-gate ${project.name} ${old.root}"`), "an old-root line is left");
  assert.equal(systemctl("is-enabled", "nbs-hourly.timer"), "enabled");
  assert.match(result.stdout, new RegExp(`node ops/provision-vm\\.mjs ${project.name} before its director resumes`), result.stdout);
});

step("WS-R10: a second run moves nothing and rewrites no key (the targets match their left-behind sources)", async () => {
  const was = snapshot();
  const result = await migrate();
  assertRan(result, "second migrate-workspaces");
  // Each project's check and move, then rewrite-gate-keys: nothing to do in any of them.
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
  // The plan describes the step (describeAction), naming both URLs; the log shows the command itself.
  const described = `set /home/agent/${project.name}'s origin in ${vm} from ${cloneUrl(old.root, project.name)} to ${originUrl(migrated, project.name)}`;
  assert.ok(result.stdout.includes(described), `${described}\n${result.stdout}`);
  assert.equal(inTestVm(`git -C ~/${project.name} remote get-url origin`).stdout.trim(), originUrl(migrated, project.name));
});

let branch;
step("WS-R7: from the test VM, a branch goes through the gate into the new mailbox", () => {
  branch = `test/gate-ws-${Date.now()}`;
  const commit = [`cd ~/${project.name}`, "git fetch --quiet origin", `git switch --quiet -c ${branch} origin/main`, `git -c user.name=nbs-test -c user.email=test@nbs.invalid commit --quiet --allow-empty -m "test: gate after the migration"`].join(" && ");
  assertRan(inTestVm(commit), "commit in the test VM");
  assertRan(inTestVm(`cd ~/${project.name} && git push --quiet origin ${branch}`), "push through the gate");
  const pushed = asFactory("git", `--git-dir=${moved.mailbox}`, "rev-parse", `refs/heads/${branch}`);
  assertRan(pushed, "the branch in the mailbox");
  assert.equal(pushed.stdout.trim(), inTestVm(`git -C ~/${project.name} rev-parse HEAD`).stdout.trim());
});

step("WS-R5, WS-R11: an hourly pass copies the test VM's logs into development-logs/ and lists the branch in the factory's state", async (t) => {
  // The branches this file made, once the queue is checked (the gate refuses deletions: factory removes them).
  t.after(() => {
    for (const ref of [branch, BEFORE_BRANCH]) asFactory("git", `--git-dir=${moved.mailbox}`, "update-ref", "-d", `refs/heads/${ref}`);
  });
  const marker = `migrated-${Date.now()}`;
  assertRan(inTestVm(`mkdir -p ~/.agent-workflow/logs/ws-test && echo moved > ~/.agent-workflow/logs/ws-test/${marker}`), "a log line in the test VM");
  await quietHourly();
  assertRan(sudo(["systemctl", "start", "nbs-hourly.service"]), "start nbs-hourly.service");
  assert.equal(systemctl("show", "nbs-hourly.service", "--property=Result", "--value"), "success", systemctl("status", "nbs-hourly.service"));
  assertRan(asFactory("test", "-f", join(moved.logs, "vm-logs", "agent-workflow", "ws-test", marker)), "the log copied into development-logs/");
  const queue = asFactory("cat", factoryPaths(migrated).toReview);
  assertRan(queue, "to-review.md in the factory's state");
  assert.ok(queue.stdout.split("\n").some((line) => line.startsWith(`| ${branch} |`)), queue.stdout);
});
