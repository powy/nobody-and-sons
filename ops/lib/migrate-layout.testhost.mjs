// Test-host run of the move to the split layout (spec docs/specs/LAY-layout.md, LAY-R8, LAY-R9, LAY-S5a; WS-R11's
// steps): the host copy, built in the old layout by host-copy.testhost.mjs, is moved by migrate-layout --from <old root>
// as a user would run it, from a scratch checkout whose host file sets layout: "split", the new root a tmpfs mount
// (another filesystem than the old root, so every move is a real copy, its checks and its rename, the old copy left)
// and keeps its pool (the VM files' move into vms/ is LAY-S5b). Steps: the old layout with a pushed branch, the
// archive's files and the user's run logs recorded; a dry run (nothing changed); an interrupted copy (a leftover
// staged copy in .nbs-move/: stopped before any move, then resumed); the move (the same branches and files in exchange/<project>/, root's
// hooks, the old copies left and named, the run logs in nbs-instance/state/, the old root recorded); a second run
// (nothing left to move); then the test VM, provisioned again, pushes through the gate to the new mailbox, and an hourly
// pass copies its logs into exchange/<project>/logs/ and lists the branch.
// LAY-S6 adds: the user's checkout of the project, with a worktree beside it, moved by --checkout (LAY-S5c) and still
// working; the user's tools writing into nbs-instance/state/ after the move (a provision-vm log, prune's report,
// LAY-R6); a project declared after the move, seen by the installed engine once install-host (what nbs factory update
// runs) has installed it, the hourly unit unchanged (LAY-R5).
// migrate-layout runs with a scratch HOME (its user steps read the user's state from there: the meetings always sit
// under ~/.local/state/nbs), never this VM's own state, which is checked unchanged; provision-vm keeps the real HOME
// (its ~/.ssh).
// CHANGES THE SYSTEM: refuses to run without /etc/nbs/test-host, so never on the real host (DEV-R6).
// It leaves the host copy migrated (the scratch checkout is removed; the tmpfs stays mounted until the next run or a
// reboot): host-copy.testhost.mjs, run again, keeps the old bare repo and archive (left by the copy) and rewrites the
// units and the forced command for the old layout; the next run of this file empties the tmpfs before moving again.
// Prerequisite: host-copy.testhost.mjs has run in this dev VM (the old layout, the test VM nbs-sample); passwordless
// sudo; about 2.5 GiB of free memory for the test VM. The tmpfs is limited to 8 GiB (a cap, not memory taken: the moved
// data is a few MiB), because the hourly pass needs 5 GiB free on the logs' filesystem before it copies.
// Never beside host-copy.testhost.mjs (node --test runs files in parallel): host-copy skips its steps while this
// file's variable is set, and this file skips its steps unless it is set:
//   NBS_TEST_MIGRATION=1 node --test ops/lib/migrate-layout.testhost.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePoolPath } from "./base-image-plan.mjs";
import { loadConfig } from "./config.mjs";
import { vmPaths } from "./create-vm-plan.mjs";
import { logKeyPaths } from "./vm-log-key-plan.mjs";
import { AUTHORIZED_KEYS, ENGINE_LINK, FACTORY, checkoutPath, factoryPaths, movedFromRecord, projectPaths, splitFolders, userStatePaths, workspacePaths } from "./layout.mjs";
import { LIBVIRT_URI, domainAddress } from "./libvirt.mjs";
import { cloneUrl, originUrl } from "./provision-vm-plan.mjs";
import { vmName, vmSshOptions } from "./vm-content.mjs";
import { requireTestHost } from "./testhost-guard.mjs";
import { OLD_TIMER, oldTimerPaths, REVIEW_TIMER, reviewTimerPaths } from "./review-timer-plan.mjs";

requireTestHost();
const ASKED = process.env.NBS_TEST_MIGRATION === "1";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const HOST_NAME = "nbs-nobody-and-sons";
const NEW_ROOT = "/var/lib/nbs-split-test";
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
const migrated = { ...old, root: NEW_ROOT, layout: "split" };
const moved = workspacePaths(migrated, project.name);
const newState = userStatePaths(migrated, {}, "/nowhere"); // under the new root with the split layout: no home in it

let checkout;
let scratchHome;
// LAY-S6 (S5c's m4): the user's own checkout of the project, in the scratch HOME, with a worktree beside it.
let userCheckout;
let userWorktree;
const movedCheckout = checkoutPath(migrated, project.name);
// The work tree's files (.git's own files change: the repair rewrites the worktrees' records, git status the index).
const workFiles = (folder) => files(folder, asUser).filter((line) => !line.startsWith(".git"));
const userGit = (cwd, ...args) => spawnSync("git", ["-c", "user.name=nbs-test", "-c", "user.email=test@nbs.invalid", ...args], { cwd, encoding: "utf8" });
// migrate-layout and provision-vm as the user runs them, from the scratch checkout (its host file has the setting).
const fromCheckout = (name, ...args) =>
  spawnSync(process.execPath, [`ops/${name}.mjs`, ...args], { cwd: checkout, encoding: "utf8", env: OWN_KEYS_ONLY, maxBuffer: 64 * 1024 * 1024, timeout: 30 * 60 * 1000 });
// Review of the LAY-S5a tests, B1: migrate-layout with a scratch HOME, no XDG_STATE_HOME: the user's state is the scratch one.
const { XDG_STATE_HOME: _ownState, ...NO_XDG } = OWN_KEYS_ONLY;
const migrateLayout = (...args) =>
  spawnSync(process.execPath, ["ops/migrate-layout.mjs", "--from", old.root, "--checkout", `${project.name}=${userCheckout}`, ...args], { cwd: checkout, encoding: "utf8", env: { ...NO_XDG, HOME: scratchHome }, maxBuffer: 64 * 1024 * 1024, timeout: 30 * 60 * 1000 });
// This VM's own state, which the run must leave as it was.
const OWN_STATE = join(homedir(), ".local", "state", "nbs");
const ownState = () => spawnSync("find", [OWN_STATE, "-printf", "%P %y %s %T@\\n"], { encoding: "utf8" }).stdout.split("\n").sort().join("\n");
let ownStateBefore;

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
  return migrateLayout(...args);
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
const files = (folder, as = asFactory) =>
  [...as("find", folder, "-mindepth", "1", "-printf", "%P %y %m %u\\n").stdout.split("\n"), ...as("find", folder, "-type", "f", "-printf", "%P size %s\\n").stdout.split("\n")].filter(Boolean).sort();

// What a dry run or a stopped run must leave as it was.
const snapshot = () => ({
  bareRepo: exists(before.bareRepo),
  archive: exists(before.archive),
  keys: sudo(["sha256sum", AUTHORIZED_KEYS]).stdout,
  unit: sudo(["sha256sum", HOURLY_UNIT]).stdout,
  timer: systemctl("is-enabled", "nbs-hourly.timer"),
  mailbox: exists(moved.mailbox),
  logs: exists(moved.logs),
  runLogs: exists(newState.uiRuns),
  checkout: existsSync(movedCheckout),
});
const asUser = (...args) => spawnSync(args[0], args.slice(1), { encoding: "utf8" });

const BEFORE_BRANCH = "test/gate-ws-before";
let recorded;

after(async () => {
  if (!ASKED) return;
  await shutDownVm();
  sudo(["systemctl", "start", "nbs-hourly.timer"]);
  if (checkout) rmSync(checkout, { recursive: true, force: true });
  if (scratchHome) rmSync(scratchHome, { recursive: true, force: true });
});

step("LAY-R9: the host copy in the old layout, with a pushed branch, the archive's files and the user's run logs recorded; an empty tmpfs as the new root; a scratch checkout with the setting", async () => {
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
  if (sudo(["mountpoint", "-q", NEW_ROOT]).status === 0) assertRan(sudo(["umount", NEW_ROOT]), "unmount the earlier run's tmpfs");
  assertRan(sudo(["rm", "-rf", NEW_ROOT]), "remove the earlier run's workspaces root");
  assertRan(sudo(["mkdir", "-m", "755", NEW_ROOT]), "make the mount point");
  assertRan(sudo(["mount", "-t", "tmpfs", "-o", `size=8g,mode=755,uid=${uid},gid=${gid}`, "nbs-ws-test", NEW_ROOT]), "mount the tmpfs");
  assert.notEqual(spawnSync("stat", ["-c", "%d", NEW_ROOT], { encoding: "utf8" }).stdout, sudo(["stat", "-c", "%d", old.root]).stdout, "the same filesystem");
  // The user's run logs and meetings in the old place, the scratch HOME's ~/.local/state/nbs/ (LAY-R6).
  ownStateBefore = ownState();
  scratchHome = mkdtempSync(join(tmpdir(), "nbs-migrate-home-"));
  const oldState = join(scratchHome, ".local", "state", "nbs");
  mkdirSync(join(oldState, "ui-runs"), { recursive: true });
  mkdirSync(join(oldState, "meetings"), { recursive: true });
  writeFileSync(join(oldState, "ui-runs", "2026-12-08T080000Z-up.log"), "a run log\n");
  writeFileSync(join(oldState, "meetings", "2026-12-08_0800.md"), "a meeting\n");
  recorded.runLogs = files(join(oldState, "ui-runs"), asUser);
  recorded.meetings = files(join(oldState, "meetings"), asUser);
  // LAY-R8 (S5c): the user's checkout (another filesystem than the tmpfs: copied, checked, renamed), a worktree beside it,
  // uncommitted work in both.
  userCheckout = join(scratchHome, "src", project.name);
  userWorktree = join(scratchHome, "src", `${project.name}-try`);
  mkdirSync(userCheckout, { recursive: true });
  for (const args of [["init", "--quiet", "-b", "main"], ["commit", "--quiet", "--allow-empty", "-m", "test: the user's checkout"], ["worktree", "add", "--quiet", "-b", "try", userWorktree]]) assertRan(userGit(userCheckout, ...args), `git ${args[0]} in the user's checkout`);
  writeFileSync(join(userCheckout, "notes.txt"), "uncommitted in the checkout\n");
  writeFileSync(join(userWorktree, "try.txt"), "uncommitted in the worktree\n");
  recorded.checkout = workFiles(userCheckout);
  checkout = mkdtempSync(join(tmpdir(), "nbs-migrate-"));
  cpSync(REPO, checkout, { recursive: true, filter: (source) => !source.split("/").includes(".git") });
  const hostFile = join(checkout, "config", "hosts", `${HOST_NAME}.json`);
  writeFileSync(hostFile, `${JSON.stringify({ ...JSON.parse(readFileSync(hostFile, "utf8")), layout: "split", paths: { root: NEW_ROOT } }, null, 2)}\n`);
  // provision-vm sends kit/agent-setup with git archive of the checkout's commit (AGC-R8): the copy is a repo of its own.
  const git = (...args) => assertRan(spawnSync("git", ["-c", "user.name=nbs-test", "-c", "user.email=test@nbs.invalid", ...args], { cwd: checkout, encoding: "utf8" }), `git ${args[0]} in the scratch checkout`);
  git("init", "--quiet", "-b", "main");
  git("add", "--all");
  git("commit", "--quiet", "-m", "test: the scratch checkout of migrate-layout.testhost");
});

step("LAY-R8: a dry run changes nothing and shows every step", async () => {
  await quietHourly(); // stops the timer: is-enabled, which the snapshot reads, stays as it was
  const was = snapshot();
  const result = migrateLayout("--dry-run");
  // Review of LAY-S5a (S1): the first dry run goes through.
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /migrate-layout: host nbs-nobody-and-sons \(dry run/, result.stdout);
  for (const name of ["move-workspace", "install-host", "rewrite-gate-keys", "move-user-state", "move-checkouts"]) assert.match(result.stdout, new RegExp(`ops/${name}\\.mjs`), `${name}\n${result.stdout}`);
  assert.deepEqual(snapshot(), was);
});

step("WS-R10, LAY-D10: a leftover staged copy (an interrupted copy) stops the run before any move, saying what to remove; the timer is held, and said so", async () => {
  // exchange/ and exchange/<project>/ as install-host and the move make them (factory's, 2750), a leftover copy in it.
  assertRan(sudo(["install", "-d", "-o", FACTORY, "-g", FACTORY, "-m", "2750", splitFolders(NEW_ROOT).exchange]), "exchange/");
  assertRan(sudo(["install", "-d", "-o", FACTORY, "-g", FACTORY, "-m", "2750", moved.exchange]), "exchange/<project>/");
  // LAY-D10 (review of LAY-S5a): a copy is staged in root's <root>/.nbs-move/ (group factory, 710: factory runs git fsck
  // on the staged mailbox).
  const leftover = join(NEW_ROOT, ".nbs-move", `${project.name}-mailbox`);
  assertRan(sudo(["install", "-d", "-o", "root", "-g", FACTORY, "-m", "710", join(NEW_ROOT, ".nbs-move")]), "the staging folder");
  assertRan(sudo(["install", "-d", "-o", "root", "-g", "root", "-m", "700", leftover]), "a leftover staged copy");
  const was = snapshot();
  const result = await migrate();
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stdout, new RegExp(`${leftover.replaceAll(".", "\\.")} is left from an interrupted copy: remove it \\(sudo rm -rf`), result.stdout);
  assert.match(result.stdout, /hourly timer is still held \(disabled\)/, result.stdout);
  assert.deepEqual({ ...snapshot(), timer: was.timer }, was, "something moved");
  assert.equal(systemctl("is-enabled", "nbs-hourly.timer"), "disabled");
  assertRan(sudo(["rmdir", leftover]), "remove the leftover");
});

step("LAY-R8: the move copies the mailbox and the archive into exchange/<project>/ across filesystems, intact, root's hooks kept, the old copies left and named; the forced command rewritten; the run logs moved; the old root recorded; the timer enabled again", async () => {
  const result = await migrate();
  assertRan(result, "migrate-layout");
  assert.equal(branches(moved.mailbox), recorded.branches, "the mailbox's branches");
  assert.deepEqual(files(moved.logs), recorded.files, "exchange/<project>/logs/ against the old archive");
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
  // LAY-R6, R8: the user's run logs in nbs-instance/state/, the old root recorded there for prune (LAY-D8).
  assert.deepEqual(files(newState.uiRuns, asUser), recorded.runLogs, "nbs-instance/state/ui-runs/ against the old run logs");
  // PRV-S4 (REV-D7): the old meetings land in nbs-instance/state/reviews/.
  assert.deepEqual(files(newState.reviews, asUser), recorded.meetings, "nbs-instance/state/reviews/ against the old meetings");
  // LAY-R2, R8 (review m6): the drops add-project makes, made by the move.
  assert.equal(sudo(["stat", "-c", "%U:%G %a", moved.factoryDrop, moved.userDrop]).stdout, `${FACTORY}:${FACTORY} 2750\n${userInfo().username}:${FACTORY} 2750\n`);
  assert.equal(ownState(), ownStateBefore, "this VM's own ~/.local/state/nbs unchanged");
  // LAY-D8, D9: the record names the old root and every finished move's target.
  const record = JSON.parse(readFileSync(movedFromRecord(migrated), "utf8"));
  assert.equal(record.from, old.root);
  for (const target of [moved.mailbox, moved.logs, newState.uiRuns, newState.reviews, movedCheckout]) assert.ok(record.moved.includes(target), `${target} recorded as moved`);
  // LAY-R8 (S5c, m4): the checkout in projects/<project>-ws/, intact; the worktree beside it repaired to it and working;
  // the old checkout left (another filesystem: copied).
  assert.deepEqual(workFiles(movedCheckout), recorded.checkout, "the moved checkout's work tree against the old one");
  assert.match(userGit(movedCheckout, "status", "--porcelain").stdout, /\?\? notes\.txt/);
  assert.equal(readFileSync(join(userWorktree, ".git"), "utf8").trim(), `gitdir: ${movedCheckout}/.git/worktrees/${project.name}-try`);
  assert.match(userGit(userWorktree, "status", "--porcelain").stdout, /\?\? try\.txt/);
  assert.doesNotMatch(userGit(movedCheckout, "worktree", "list", "--porcelain").stdout, /prunable/);
  assert.ok(existsSync(join(userCheckout, ".git")), "the old checkout was removed");
});

step("WS-R10: a second run moves nothing and rewrites no key (the targets match their left-behind sources)", async () => {
  const was = snapshot();
  const result = await migrate();
  assertRan(result, "second migrate-layout");
  // The checks (move-user-state's, each project's), the record, move-user-state, each project's move and its record,
  // rewrite-gate-keys: nothing to do in any of them.
  // LAY-S6: move-checkouts' check and its move add two.
  assert.equal(result.stdout.match(/^Nothing to do\.$/gm)?.length, 3 * migrated.projects.length + 6, result.stdout);
  assert.equal(ownState(), ownStateBefore, "this VM's own ~/.local/state/nbs unchanged");
  assert.deepEqual(snapshot(), was);
});

step("WS-R10, WS-D5: provision-vm sets the VM's origin to the mailbox (shown in its plan)", async () => {
  assertRan(virsh("start", vm), `start ${vm}`);
  const pool = parsePoolPath(virsh("pool-dumpxml", migrated.libvirtPool).stdout);
  await waitFor(`${vm} address`, () => domainAddress(vm) !== null, 5);
  testVm = { address: domainAddress(vm), knownHosts: vmPaths(pool, project.name).knownHosts };
  await waitFor(`${vm} SSH`, () => inTestVm("true").status === 0, 5);
  // The test VM outlives a run: a run before this one may have moved its origin already. Its clone starts on the old
  // root's URL, as on a host still in the old layout (test-host run of the LAY-S5a review).
  assertRan(inTestVm(`git -C ~/${project.name} remote set-url origin ${cloneUrl(old.root, project.name)}`), "the VM's origin on the old root");
  const logsBefore = existsSync(newState.provisionLogs) ? readdirSync(newState.provisionLogs) : [];
  const result = fromCheckout("provision-vm", project.name);
  assertRan(result, "provision-vm");
  // LAY-R6 (S4): its log in nbs-instance/state/provision-vm/.
  assert.ok(readdirSync(newState.provisionLogs).some((name) => name.startsWith(`${project.name}-`) && !logsBefore.includes(name)), `no new log in ${newState.provisionLogs}`);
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

step("LAY-R5, R9: an hourly pass copies the test VM's logs into exchange/<project>/logs/ and lists the branch in the factory's state", async (t) => {
  // The branches this file made, once the queue is checked (the gate refuses deletions: factory removes them).
  t.after(() => {
    for (const ref of [branch, BEFORE_BRANCH]) asFactory("git", `--git-dir=${moved.mailbox}`, "update-ref", "-d", `refs/heads/${ref}`);
  });
  const marker = `migrated-${Date.now()}`;
  assertRan(inTestVm(`mkdir -p ~/.agent-workflow/logs/ws-test && echo moved > ~/.agent-workflow/logs/ws-test/${marker}`), "a log line in the test VM");
  await quietHourly();
  assertRan(sudo(["systemctl", "start", "nbs-hourly.service"]), "start nbs-hourly.service");
  assert.equal(systemctl("show", "nbs-hourly.service", "--property=Result", "--value"), "success", systemctl("status", "nbs-hourly.service"));
  assertRan(asFactory("test", "-f", join(moved.logs, "vm-logs", "agent-workflow", "ws-test", marker)), "the log copied into exchange/<project>/logs/");
  const queue = asFactory("cat", factoryPaths(migrated).toReview);
  assertRan(queue, "to-review.md in the factory's state");
  assert.ok(queue.stdout.split("\n").some((line) => line.startsWith(`| ${branch} |`)), queue.stdout);
});

// PRV-S1 (PRV-R2, R6, PRV-Q3, Q5; review of PRV-S1): nbs review prepare <project> on the moved host, as the user without
// a terminal (sudo -n, passwordless in the dev VM): the hourly pass started and waited for, then the report from its
// copy; then with a sudo that refuses systemctl (a PATH stub, everything else passed to the real sudo), the report from
// the last copy, the reason on its summary line, exit 0.
step("PRV-R2, R6: nbs review prepare starts the hourly pass and waits for it, then reports from that copy; a pass that can't start: the last copy, said why, exit 0", async (t) => {
  const prepare = (env) => spawnSync(process.execPath, ["ops/nbs.mjs", "review", "prepare", project.name], { cwd: checkout, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"], timeout: 30 * 60 * 1000 });
  const summaryOf = (result) => result.stdout.split("\n").find((line) => line.startsWith(`${project.name}: `) && line.includes(".md;")) ?? "";
  const reportPathOf = (result) => summaryOf(result).slice(`${project.name}: `.length).split(";")[0];
  await quietHourly();
  const invocation = () => systemctl("show", "-p", "InvocationID", "--value", "nbs-hourly.service");
  const before = invocation();
  const started = prepare({ ...NO_XDG, HOME: scratchHome });
  assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
  assert.notEqual(invocation(), before, "nbs-hourly.service didn't start");
  assert.match(started.stdout, /sudo -n systemctl start nbs-hourly\.service/);
  const fresh = summaryOf(started);
  assert.match(fresh, /; copy \d+ minutes old; \d+ ready, \d+ not ready, \d+ waiting for your answer$/, started.stdout);
  assert.doesNotMatch(fresh, /not refreshed/);
  // PRV-S4 (REV-D7): the report in nbs-instance/state/reviews/<project>/, headed "# Review:".
  const report = reportPathOf(started);
  assert.ok(report.startsWith(`${newState.reviews}/${project.name}/`), fresh);
  // HRLY-D12: the test host's own disks may be low: their warnings, if any, come before the heading. One about the
  // record itself ("disk use …": missing, unreadable, old) still fails, here and below: the pass has just written it.
  assert.match(readFileSync(report, "utf8"), /^(Warning: (?!disk use ).*\n\n)*# Review: /);
  // A sudo that refuses systemctl: the pass fails to start; the report still comes, from the last copy.
  const stubs = mkdtempSync(join(tmpdir(), "nbs-prv-sudo-"));
  t.after(() => rmSync(stubs, { recursive: true, force: true }));
  const realSudo = spawnSync("sh", ["-c", "command -v sudo"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(join(stubs, "sudo"), `#!/bin/sh\ncase " $* " in *" systemctl "*) echo "sudo: refused by the test" >&2; exit 1 ;; esac\nexec ${realSudo} "$@"\n`, { mode: 0o755 });
  const after = invocation();
  const refused = prepare({ ...NO_XDG, HOME: scratchHome, PATH: `${stubs}:${process.env.PATH}` });
  assert.equal(refused.status, 0, `PRV-Q5: the report written from the last copy\n${refused.stdout}\n${refused.stderr}`);
  assert.equal(invocation(), after, "no pass started");
  assert.match(summaryOf(refused), /; copy \d+ minutes old, not refreshed \(sudo -n systemctl start nbs-hourly\.service ended with 1: .*\); /, refused.stdout);
  // PRV-D5: the report's own first line says it too.
  assert.match(readFileSync(reportPathOf(refused), "utf8"), /^Copy not refreshed: sudo -n systemctl start nbs-hourly\.service ended with 1: .*, \d+ minutes old\.\n\n(Warning: (?!disk use ).*\n\n)*# Review: /);
});

step("LAY-R6: after the move, prune's report (written by every run, a dry run too: PRN-R7) lands in nbs-instance/state/prune/, never the old place", () => {
  const report = join(newState.prune, "last.json");
  rmSync(report, { force: true });
  const result = spawnSync(process.execPath, ["ops/prune.mjs", "--dry-run", "--only", "ui-runs"], { cwd: checkout, encoding: "utf8", env: { ...NO_XDG, HOME: scratchHome } });
  assertRan(result, "prune --dry-run");
  assert.ok(existsSync(report), `no report at ${report}`);
  assert.ok(!existsSync(join(scratchHome, ".local", "state", "nbs", "prune")), "a report in the old place");
  assert.equal(ownState(), ownStateBefore, "this VM's own ~/.local/state/nbs unchanged");
});

step("LAY-R5: a project declared after the move needs no new hourly unit: install-host (what nbs factory update runs) installs the engine that declares it, add-project makes its folders, and the next pass lists its branch", async (t) => {
  const hostFile = join(checkout, "config", "hosts", `${HOST_NAME}.json`);
  const original = readFileSync(hostFile, "utf8");
  const later = "later-sample";
  const laterPaths = workspacePaths({ ...migrated, projects: [...migrated.projects, { name: later }] }, later);
  const asRoot = (script, ...args) => sudo([process.execPath, `ops/${script}.mjs`, ...args], { cwd: checkout });
  const installedProjects = () => Object.keys(JSON.parse(sudo(["cat", join(ENGINE_LINK, "config", "hosts", `${HOST_NAME}.json`)]).stdout).projects ?? {});
  // Review of the LAY-S6 tests, G4: exactly what install-host and add-project made for it outside the tmpfs (its log
  // key pair, as factory, and the published public halves), then the engine installed again without it.
  t.after(() => {
    const keys = logKeyPaths(later);
    asFactory("rm", "-rf", keys.dir);
    sudo(["rm", "-f", keys.published, keys.publishedNext]);
    writeFileSync(hostFile, original);
    assertRan(asRoot("install-host"), "install-host again, without the later project");
  });
  assert.ok(!installedProjects().includes(later), "already declared");
  const unit = sudo(["sha256sum", HOURLY_UNIT]).stdout;
  const config = JSON.parse(original);
  writeFileSync(hostFile, `${JSON.stringify({ ...config, projects: { ...config.projects, [later]: { github: `nbs--placeholder/${later}` } } }, null, 2)}\n`);
  assert.ok(!installedProjects().includes(later), "seen before the engine is installed again");
  await quietHourly();
  assertRan(asRoot("install-host"), "install-host with the later project");
  assert.ok(installedProjects().includes(later), "the installed engine doesn't declare the later project");
  assert.equal(sudo(["sha256sum", HOURLY_UNIT]).stdout, unit, "the hourly unit was rewritten");
  // Review of the LAY-S6 tests, G3: its folders in exchange/, a branch in its mailbox (as a push leaves it), and a pass.
  assertRan(asRoot("add-project", later), "add-project later-sample");
  const git = (...args) => asFactory("git", "-c", "user.name=nbs-test", "-c", "user.email=test@nbs.invalid", `--git-dir=${laterPaths.mailbox}`, ...args);
  const tree = spawnSync("sudo", ["-n", "-u", FACTORY, "-H", "git", `--git-dir=${laterPaths.mailbox}`, "mktree"], { input: "", encoding: "utf8" });
  assertRan(tree, "an empty tree in the later mailbox");
  const commit = git("commit-tree", tree.stdout.trim(), "-m", "test: a branch of the later project");
  assertRan(commit, "a commit in the later mailbox");
  const laterBranch = `test/later-${Date.now()}`;
  assertRan(git("update-ref", `refs/heads/${laterBranch}`, commit.stdout.trim()), "a branch in the later mailbox");
  const since = new Date(Date.now() - 1000).toISOString().replace("T", " ").slice(0, 19);
  await quietHourly();
  // The pass may end with 1 (the later project has no VM: its logs aren't copied): the queue and the journal tell.
  // Review of the LAY-S6 tests, N2: the service did start (a new invocation), whatever the pass's result.
  const invocation = () => systemctl("show", "-p", "InvocationID", "--value", "nbs-hourly.service");
  const before = invocation();
  sudo(["systemctl", "start", "nbs-hourly.service"]);
  assert.notEqual(invocation(), before, "nbs-hourly.service didn't start");
  const queue = asFactory("cat", factoryPaths(migrated).toReview);
  assertRan(queue, "to-review.md in the factory's state");
  assert.ok(queue.stdout.split("\n").some((line) => line.startsWith(`| ${laterBranch} |`)), queue.stdout);
  const journal = sudo(["journalctl", "--utc", "-u", "nbs-hourly.service", "--since", `${since} UTC`, "--no-pager", "-o", "cat"]).stdout;
  assert.doesNotMatch(journal, new RegExp(`${later} skipped`), journal);
});

// PRV-S4 (REV-D7, by: user, 2026-12-11): on a host already on the split layout, nbs factory update's review-timer step
// disables and removes the old nbs-meeting pair and renames <state>/meetings/ to <state>/reviews/ before enabling
// nbs-review.timer; both folders there: refused, nothing changed. This VM's user manager runs the units (as
// host-copy's prune-timer step); the new pair is removed afterwards, the old one too if a failure left it.
step("PRV-R9: review-timer removes the old nbs-meeting pair and renames <state>/meetings/ to <state>/reviews/ (refused while both exist), then enables nbs-review.timer", (t) => {
  const userctl = (...args) => spawnSync("systemctl", ["--user", ...args], { encoding: "utf8", env: OWN_KEYS_ONLY });
  const oldUnits = oldTimerPaths(process.env, homedir());
  const newUnits = reviewTimerPaths(process.env, homedir());
  const legacy = join(newState.state, "meetings");
  const aside = `${newState.reviews}.before-prv-s4`;
  t.after(() => {
    for (const timer of [REVIEW_TIMER, OLD_TIMER]) userctl("disable", "--now", timer);
    userctl("stop", "nbs-meeting.service");
    userctl("reset-failed", "nbs-meeting.service");
    for (const path of [...Object.values(newUnits), ...Object.values(oldUnits)]) rmSync(path, { force: true });
    userctl("daemon-reload");
  });
  // The old pair, as nbs factory update installed it before PRV-S4 (a harmless service), enabled.
  mkdirSync(join(oldUnits.timer, ".."), { recursive: true });
  writeFileSync(oldUnits.service, "[Unit]\nDescription=old meeting job (test)\n\n[Service]\nType=oneshot\nExecStart=/bin/sleep 300\n");
  writeFileSync(oldUnits.timer, "[Unit]\nDescription=old meeting timer (test)\n\n[Timer]\nOnCalendar=*-*-* *:20:00\nUnit=nbs-meeting.service\n\n[Install]\nWantedBy=timers.target\n");
  assertRan(userctl("daemon-reload"), "daemon-reload");
  assertRan(userctl("enable", "--now", OLD_TIMER), "enable the old timer");
  // The reports under the old name, beside the reviews/ the earlier prepare step wrote: refused, nothing changed.
  mkdirSync(join(legacy, project.name), { recursive: true });
  writeFileSync(join(legacy, project.name, "2026-12-08T080000Z.md"), "# Meeting: an old report\n");
  assert.ok(existsSync(newState.reviews), "the prepare step wrote reviews/");
  const refused = fromCheckout("review-timer", "--host", HOST_NAME);
  assert.equal(refused.status, 1, `${refused.stdout}\n${refused.stderr}`);
  assert.match(refused.stdout, /reviews and .*\/meetings both exist/);
  assert.equal(userctl("is-enabled", OLD_TIMER).stdout.trim(), "enabled", "the old timer kept");
  assert.ok(existsSync(join(legacy, project.name, "2026-12-08T080000Z.md")), "the old reports kept");
  // reviews/ moved aside by hand, as the refusal says: the real run.
  rmSync(aside, { recursive: true, force: true });
  assertRan(spawnSync("mv", [newState.reviews, aside]), "move reviews/ aside");
  t.after(() => rmSync(aside, { recursive: true, force: true }));
  // Review of PRV-S4: the old job still running (a oneshot runs as "activating"): refused, nothing changed; then stopped.
  assertRan(userctl("start", "--no-block", "nbs-meeting.service"), "start the old service");
  // The start is only queued by --no-block: wait until the manager says it runs (review of PRV-S4, round 3).
  const deadline = Date.now() + 10_000;
  while (userctl("is-active", "nbs-meeting.service").stdout.trim() !== "activating" && Date.now() < deadline) spawnSync("sleep", ["0.2"]);
  assert.equal(userctl("is-active", "nbs-meeting.service").stdout.trim(), "activating", "the old job runs");
  const busy = fromCheckout("review-timer", "--host", HOST_NAME);
  assert.equal(busy.status, 1, `${busy.stdout}\n${busy.stderr}`);
  assert.match(busy.stdout, /nbs-meeting\.service is running/);
  assert.ok(existsSync(legacy) && !existsSync(newState.reviews), "nothing renamed while the old job runs");
  assertRan(userctl("stop", "nbs-meeting.service"), "stop the old service");
  assertRan(fromCheckout("review-timer", "--host", HOST_NAME), "review-timer");
  assert.ok(!existsSync(oldUnits.service) && !existsSync(oldUnits.timer), "the old unit files removed");
  assert.doesNotMatch(userctl("list-unit-files", OLD_TIMER, "--no-legend").stdout, /nbs-meeting\.timer/);
  assert.equal(userctl("is-enabled", REVIEW_TIMER).stdout.trim(), "enabled");
  assert.equal(userctl("is-active", REVIEW_TIMER).stdout.trim(), "active");
  assert.ok(!existsSync(legacy), "<state>/meetings/ renamed");
  assert.equal(readFileSync(join(newState.reviews, project.name, "2026-12-08T080000Z.md"), "utf8"), "# Meeting: an old report\n");
  // A second run plans nothing.
  const again = fromCheckout("review-timer", "--host", HOST_NAME, "--dry-run");
  assertRan(again, "review-timer --dry-run");
  assert.match(again.stdout, /^Nothing to do\.$/m, again.stdout);
});
