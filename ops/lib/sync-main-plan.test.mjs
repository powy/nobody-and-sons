// FLW-S1 (FLW-R1, FLW-R2): GitHub's main brought into every mailbox by a user timer, without a password, doing nothing
// when main hasn't moved; the run's report; the timer's units and plan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENGINE_LINK, NODE_BIN } from "./layout.mjs";
import { STEPS, stepInvocation } from "./nbs-steps.mjs";
import { formatPlan } from "./plan.mjs";
import { takeWords } from "./pr-sync-plan.mjs";
import {
  SYNC_MAIN_TIMER,
  mailboxMainSha,
  mainHeld,
  planSyncMainTimer,
  syncMainTimerPaths,
  syncMainUnits,
  syncReport,
  syncTargets,
  unattendedGitEnv,
} from "./sync-main-plan.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);
const split = { hostName: "box", root: "/home/me/work", layout: "split", projects: [{ name: "shop" }, { name: "blog" }] };

test("FLW-R1: the mailbox's main read from its files (never by running git there): the loose ref first, else packed-refs", () => {
  assert.equal(mailboxMainSha(`${A}\n`, null), A);
  assert.equal(mailboxMainSha(null, `# pack-refs with: peeled fully-peeled sorted\n${B} refs/heads/feat/x\n${A} refs/heads/main\n`), A);
  assert.equal(mailboxMainSha(`${B}\n`, `${A} refs/heads/main\n`), B, "a loose ref is newer than packed-refs");
  assert.equal(mailboxMainSha(null, `${A} refs/heads/main-old\n`), null, "only the exact ref");
  assert.equal(mailboxMainSha(null, null), null);
  for (const bad of ["ref: refs/heads/other\n", "zz\n", `${A}x\n`]) assert.equal(mailboxMainSha(bad, null), null, bad);
});

test("FLW-R1, FLW-R2: the unattended take runs sudo -n (a password asked is a failure, never a wait); nbs pr's is unchanged", () => {
  assert.deepEqual(takeWords("shop", { unattended: true }), ["sudo", "-n", "-u", "factory", "/opt/nbs/bin/nbs-take-main", "shop"]);
  assert.deepEqual(takeWords("shop"), ["sudo", "-u", "factory", "/opt/nbs/bin/nbs-take-main", "shop"]);
});

test("FLW-R1: an unattended fetch never waits on a prompt: no terminal prompt, ssh in batch mode unless the user set their own", () => {
  const env = unattendedGitEnv({ HOME: "/home/me" });
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
  assert.equal(env.GIT_SSH_COMMAND, "ssh -o BatchMode=yes");
  assert.equal(env.HOME, "/home/me");
  assert.equal(unattendedGitEnv({ GIT_SSH_COMMAND: "ssh -i k" }).GIT_SSH_COMMAND, "ssh -i k");
});

test("FLW-R1: every declared project with a checkout is synced; one without a checkout is said and skipped", () => {
  const targets = syncTargets(split, { shop: true, blog: false });
  assert.deepEqual(targets.projects, ["shop"]);
  assert.match(targets.notes.join("\n"), /blog.*no checkout/);
  const old = syncTargets({ ...split, layout: undefined }, { shop: true, blog: true });
  assert.deepEqual(old.projects, []);
  assert.match(old.notes.join("\n"), /split layout/);
});

test("FLW-R1: the run's log: a moved main is said, an unchanged one says nothing, a failure says why and fails the run", () => {
  const quiet = syncReport([{ project: "shop", ok: true, moved: false }]);
  assert.deepEqual([quiet.lines, quiet.exitCode], [[], 0]);
  const moved = syncReport([{ project: "shop", ok: true, moved: true, sha: A }]);
  assert.deepEqual(moved.lines, [`shop: the mailbox's main is now GitHub's main, ${A}`]);
  assert.equal(moved.exitCode, 0);
  const failed = syncReport([{ project: "shop", ok: false, error: "GitHub's main can't be fetched: no credential" }, { project: "blog", ok: true, moved: false }]);
  assert.deepEqual(failed.lines, ["shop: GitHub's main can't be fetched: no credential"]);
  assert.equal(failed.exitCode, 1, "the unit is marked failed, so systemctl --user --failed shows it");
});

test("FLW-R1: a moved main is said with the commit it had; a mailbox that had none (a new project) has none to say", () => {
  assert.deepEqual(syncReport([{ project: "shop", ok: true, moved: true, sha: A, mailbox: B }]).lines, [`shop: the mailbox's main is now GitHub's main, ${A} (it was ${B})`]);
  assert.deepEqual(syncReport([{ project: "shop", ok: true, moved: true, sha: A, mailbox: null }]).lines, [`shop: the mailbox's main is now GitHub's main, ${A}`]);
});

test("FLW-R1: a main that can't be brought is said once per pair of commits, whatever its words; a run that goes through forgets it", () => {
  const failed = { ok: false, error: "refused", github: A, mailbox: B };
  const first = mainHeld(null, failed);
  assert.deepEqual(first, { say: true, remember: { github: A, mailbox: B } });
  assert.equal(mainHeld(first.remember, { ...failed, error: "refused, pid 12" }).say, false);
  assert.equal(mainHeld(first.remember, { ...failed, github: B }).say, true, "GitHub's main moved");
  assert.equal(mainHeld(first.remember, { ...failed, mailbox: A }).say, true, "the mailbox's main moved");
  assert.equal(mainHeld(first.remember, { ...failed, github: null }).say, true, "GitHub not reached now");
  assert.deepEqual(mainHeld(first.remember, { ok: true, moved: false }), { say: false, remember: null });
});

test("FLW-R1: a failure before any commit is known (the checkout's origin, the lock's file) is said at each run", () => {
  const refused = { ok: false, error: "no origin" };
  assert.equal(mainHeld(null, refused).say, true);
  assert.equal(mainHeld(mainHeld(null, refused).remember, refused).say, true);
});

test("FLW-R1: the units: the installed engine's sync-main, every 15 minutes, a sudo allowed (no NoNewPrivileges)", () => {
  const units = syncMainUnits({ hostName: "box" });
  assert.match(units.service, new RegExp(`^ExecStart=${NODE_BIN} ${ENGINE_LINK}/ops/sync-main\\.mjs --host box$`, "m"));
  assert.match(units.service, /^Type=oneshot$/m);
  assert.match(units.service, /^TimeoutStartSec=/m);
  assert.doesNotMatch(units.service, /NoNewPrivileges|--dry-run/, "sudo -n must work in the service");
  assert.match(units.timer, /^OnCalendar=\*:0\/15$/m);
  assert.match(units.timer, /^Unit=nbs-sync-main\.service$/m);
  assert.match(units.timer, /^WantedBy=timers\.target$/m);
  assert.equal(SYNC_MAIN_TIMER, "nbs-sync-main.timer");
  assert.deepEqual(syncMainTimerPaths({}, "/home/me"), { service: "/home/me/.config/systemd/user/nbs-sync-main.service", timer: "/home/me/.config/systemd/user/nbs-sync-main.timer" });
});

const want = { hostName: "box", paths: syncMainTimerPaths({}, "/home/me"), dryRun: false, workspaces: true };
const facts = { service: null, timer: null, enabled: false, active: false, linger: true, uid: 1000, engine: true };

test("FLW-R1: a first run writes both units, reloads and enables the timer; a second plans nothing; refused as root", () => {
  const plan = planSyncMainTimer(want, facts);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["writeUserUnit", "writeUserUnit", "userDaemonReload", "enableUserTimer"]);
  assert.equal(plan.actions[3].unit, SYNC_MAIN_TIMER);
  const units = syncMainUnits(want);
  assert.deepEqual(planSyncMainTimer(want, { ...facts, service: units.service, timer: units.timer, enabled: true, active: true }).actions, []);
  assert.match(planSyncMainTimer(want, { ...facts, uid: 0 }).stops.join("\n"), /root/);
  assert.match(formatPlan("sync-main-timer", plan), /nbs-sync-main\.timer/);
});

test("FLW-R1: on the old layout there are no mailboxes' bundles: the timer isn't installed, and that is said", () => {
  const plan = planSyncMainTimer({ ...want, workspaces: false }, facts);
  assert.deepEqual([plan.stops, plan.actions], [[], []]);
  assert.match(plan.notes.join("\n"), /split layout/);
});

test("FLW-R1: sync-main-timer is a user step that takes the host and has a dry run", () => {
  assert.equal(STEPS["sync-main-timer"].root, false);
  const where = { repoDir: "/r", userNode: "/u/node", factoryNode: "/f/node", host: "box" };
  assert.deepEqual(stepInvocation({ step: "sync-main-timer" }, { ...where, dryRun: false }), { name: "sync-main-timer", command: "/u/node", args: ["/r/ops/sync-main-timer.mjs", "--host", "box"] });
});
