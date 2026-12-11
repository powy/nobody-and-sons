// Pure core of migrate-layout (spec docs/specs/LAY-layout.md, LAY-R8, LAY-S5a, LAY-D9; from WS-R10, WS-S5b, WS-D14): the
// stops checked as the user before any step, the steps (each root one through sudo, printed first, as nbs runs them:
// CMD-D2), the report.
import { HOURLY_TIMER } from "./hourly-units.mjs";
import { checkoutPath, INSTANCE_POOL, movedFromRecord, usesWorkspaces, vmName } from "./layout.mjs";
import { NOT_SPLIT, projectMoves } from "./move-workspace-plan.mjs";
import { fromStops, parseRecord, recordStops } from "./moved-record.ts";
import { stepInvocation } from "./nbs-steps.mjs";
import { fromPoolStops, poolLockStops, runningVmStops, vmsFolder } from "./vm-files-move.ts";
import { checkoutArgStops } from "./checkout-move.ts";


/** The old copies --from must hold one of: each declared project's bare repo and archive. */
export const oldCopies = (config, from) => config.projects.flatMap((project) => projectMoves(config, project.name, from).map((move) => move.from));

/**
 * Review of LAY-S5a (C-B1): --from as observed by the user: folder "dir", "missing", "other" or "unreadable"; found:
 * one of oldCopies exists. A recorded move from it is a resume: its copies may be renamed away already.
 */
const oldLayoutStops = (config, from, observed, recorded) => {
  if (observed?.folder === "missing") return [`--from ${from} doesn't exist: give the old layout's root (paths.root before the switch)`];
  if (observed?.folder === "other") return [`--from ${from} is not a folder: give the old layout's root (paths.root before the switch)`];
  if (observed?.folder === "unreadable") return [`--from ${from} can't be read as you: log in again if install-host has just added you to group factory, then run again`];
  if (observed?.found || recorded) return [];
  return [`--from ${from} holds no old layout of a declared project (${oldCopies(config, from).join(", ")}): check --from`];
};

/**
 * WS-R10, LAY-R8: what stops the move before any step (pure).
 * @param {object} config parsed config
 * @param {{from: string, fromPool?: string, oldLayout: {folder: string, found: boolean}, record: string|null, uid: number, vmStates: Object<string, string|null>, hourlyActive: boolean|null, poolLock: object|null|"unknown"}} facts
 *   vmStates: each project's VM state, null without a VM, "unknown" unread; poolLock: its live holder, null, or unread
 *   (read from the pool that holds the VMs: --from-pool when given, else the one the host file names)
 */
export const migrationStops = (config, facts) => {
  if (!usesWorkspaces(config)) return [NOT_SPLIT];
  if (facts.uid === 0) return ["migrate-layout runs as you, not as root: run it without sudo (it runs the steps that need root through sudo itself)"];
  const wrongFrom = fromStops(config, facts.from);
  if (wrongFrom.length) return wrongFrom;
  // LAY-S5c, LAY-D17: each --checkout <project>=<path> names a declared project's old checkout.
  const wrongCheckouts = checkoutArgStops(config, facts.checkouts ?? []);
  if (wrongCheckouts.length) return wrongCheckouts;
  // Review of LAY-S5a (S2): the record read before the timer is held: another root's, or unreadable, stops here.
  const record = parseRecord(facts.record);
  const recorded = recordStops(record, facts.from, movedFromRecord(config));
  if (recorded.length) return recorded;
  // Review of LAY-S5a (C-B1): --from must hold a declared project's old copy, unless the record names it (a resume).
  const oldLayout = oldLayoutStops(config, facts.from, facts.oldLayout, record !== null);
  if (oldLayout.length) return oldLayout;
  // LAY-S5b, LAY-Q6, D12: the VM files move with --from-pool (the host file names that pool until the move drops it);
  // without it, the VMs stay in the pool the host file names, and a host file naming none needs it.
  if (facts.fromPool !== undefined) {
    const pool = fromPoolStops(config, facts.fromPool);
    if (pool.length) return pool;
  } else if (config.libvirtPool === INSTANCE_POOL) return ["the host file names no pool: give --from-pool <pool>, the pool your VMs are in (the host file's libvirt.pool before the move removed it, LAY-Q6)"];
  return [
    ...runningVmStops(config, facts.vmStates, facts.fromPool),
    ...(facts.hourlyActive === true ? ["the hourly pass is running: wait for it to end (systemctl status nbs-hourly.service), then run again"] : []),
    ...(facts.hourlyActive === null ? ["the hourly pass's state can't be read (systemctl show nbs-hourly.service): check it, then run again"] : []),
    ...poolLockStops(facts.fromPool ?? config.libvirtPool, facts.poolLock ?? null),
  ];
};

const HOLD = "hold the hourly timer";
const CHECK = "check move-workspace";
const CHECK_STATE = "check move-user-state";
const CHECK_CHECKOUTS = "check move-checkouts";
const RECORD = "record the old root";
const recordMovesOf = (project) => `record the moves of ${project}`;
const CHECK_VMS = "check move-vm-files";
const MOVE_VMS = "move-vm-files";
const DROP_KEY = "drop libvirt.pool from the host file";

/**
 * WS-R10, LAY-R8, D9: the steps: the hourly timer held (between the moves and install-host the hourly pass would still
 * run the old engine; disabled, not only stopped, so a reboot mid-move doesn't start it); every move checked by a dry run
 * before the first (move-user-state's as the user, each project's as root: a target with other content or too little
 * space stops before any change); the old root recorded (a resume finds it); the user's run logs moved (the record step
 * makes the instance folder, which lets the user's writers write there: into folders already moved); each project's data
 * moved, then recorded as moved once its step exited 0; install-host (the folders, the units; it starts the timer again);
 * the forced commands (WS-R7).
 * @param {object} config parsed config
 * @param {{repoDir, userNode, factoryNode, host, dryRun, timerActive: boolean, from: string}} context
 */
export const migrationSteps = (config, { timerActive, from, fromPool, checkouts = [], ...context }) => {
  const step = (name, args = []) => stepInvocation({ step: name, args }, context);
  const fromArgs = ["--from", from];
  // LAY-S5c, LAY-D17, D18: the checkouts named with --checkout, moved as the user.
  const checkoutArgs = [...fromArgs, ...checkouts.flatMap((checkout) => ["--checkout", checkout])];
  const named = (name, invocation) => ({ ...invocation, name });
  // A dry run: the moves' own dry runs are the checks.
  const check = (name, invocation) => {
    if (context.dryRun) return { name, skip: "the moves' own dry runs below are the check" };
    const real = invocation();
    return { name, command: real.command, args: [...real.args, "--dry-run"] };
  };
  const hold = context.dryRun ? { name: HOLD, skip: "a dry run leaves the timer as it is" } : { name: HOLD, command: "sudo", args: ["systemctl", "disable", "--now", HOURLY_TIMER] };
  return [
    // A real run always holds (a disabled timer is unchanged); a dry run shows the hold only for a running timer.
    ...(timerActive || !context.dryRun ? [hold] : []),
    check(CHECK_STATE, () => step("move-user-state", fromArgs)),
    ...(checkouts.length ? [check(CHECK_CHECKOUTS, () => step("move-checkouts", checkoutArgs))] : []),
    ...config.projects.map((project) => check(CHECK, () => step("move-workspace", [project.name, ...fromArgs]))),
    // LAY-S5b: the VM files' move checked with the others, before any change.
    ...(fromPool ? [check(CHECK_VMS, () => step("move-vm-files", ["--from-pool", fromPool]))] : []),
    named(RECORD, step("move-user-state", [...fromArgs, "--record-only"])),
    step("move-user-state", fromArgs),
    // LAY-S5c: right after the run logs, before the projects' data (the checkouts are the user's: quick, and theirs).
    ...(checkouts.length ? [step("move-checkouts", checkoutArgs)] : []),
    // Review of LAY-S5a (S1): a dry run has no record to append to: the records are skipped, as the checks are.
    ...config.projects.flatMap((project) => [
      step("move-workspace", [project.name, ...fromArgs]),
      context.dryRun ? { name: recordMovesOf(project.name), skip: "a dry run records nothing (the record step's own dry run above says what it would)" } : named(recordMovesOf(project.name), step("move-user-state", [...fromArgs, "--record-moved", project.name])),
    ]),
    // LAY-S5b, LAY-D12: the VM files into vms/ (root), then libvirt.pool dropped from the host file (the user's), once
    // they have all moved; install-host then defines the pool nbs in vms/ (LAY-R4).
    ...(fromPool ? [step("move-vm-files", ["--from-pool", fromPool]), named(DROP_KEY, step("drop-pool-key", ["--from-pool", fromPool, "--drop-pool-key"]))] : []),
    step("install-host"),
    step("rewrite-gate-keys", fromArgs),
  ];
};

// The steps before install-host: a failure there leaves the timer held; at install-host, maybe (it starts it at its
// end), and at the hold itself (disable --now may have done half its work).
// Review of LAY-S6 (B3): before the record, the run stopped at its checks: nothing has changed, the move can be given up.
const atChecks = (failed) => [CHECK, CHECK_STATE, CHECK_CHECKOUTS, CHECK_VMS].includes(failed);
const beforeInstall = (failed) => [CHECK, CHECK_STATE, CHECK_CHECKOUTS, "move-checkouts", RECORD, "move-user-state", "move-workspace", CHECK_VMS, MOVE_VMS, DROP_KEY].includes(failed) || failed?.startsWith("record the moves of ");

/**
 * WS-R10, LAY-D9: what the user must still do, after the steps' own output (pure).
 * @param {{ok: boolean, failed: string|null, held: boolean, from: string, fromPool?: string}} outcome failed: the step
 *   that failed; held: the run held the timer, or found it disabled (an earlier run's hold); from: the old root;
 *   fromPool: the pool the VM files moved from (LAY-S5b)
 */
export const migrationReport = (config, { ok, failed, held, from, fromPool, checkouts = [] }) => [
  ...(!ok && held && atChecks(failed) ? [`The hourly timer is still held (disabled): the next run's install-host enables it again; nothing has moved yet (the run stopped at its checks): to give the migration up, sudo systemctl enable --now ${HOURLY_TIMER}, then take layout out of the host file`] : []),
  ...(!ok && held && beforeInstall(failed) && !atChecks(failed) ? [`The hourly timer is still held (disabled): files may have moved: fix what the step names and run the same command again; its install-host enables the timer again`] : []),
  ...(!ok && held && failed === HOLD ? [`The hourly timer may still be held: check systemctl is-enabled ${HOURLY_TIMER} (the next run's install-host enables it again; nothing has moved yet: to give the migration up, sudo systemctl enable --now ${HOURLY_TIMER})`] : []),
  ...(!ok && held && failed === "install-host" ? [`The hourly timer may still be held: check systemctl is-enabled ${HOURLY_TIMER} (the next run's install-host enables it again: fix what it names and run the same command again)`] : []),
  // Review of LAY-S6 (B1): provision-vm needs the VM running, and nbs start would start the director too, which pushes to
  // the old path until provision-vm has run. With --from-pool, the VM files' report gives the whole order.
  ...(fromPool && ok ? [] : config.projects.map((project) => `Start ${project.name}'s VM without its director (virsh --connect qemu:///system start ${vmName(project.name)}), then run node ops/provision-vm.mjs ${project.name} before its director resumes (node ops/nbs.mjs start ${project.name}): until then the VM pushes to the old path, which the gate refuses`)),
  `${from} is left (factory's), with any copy made across filesystems: remove it yourself once you no longer need it (raw logs are never deleted by a script)`,
  `The copies left behind are kept: a later run counts those recorded as moved in ${movedFromRecord(config)} as done; nothing has to be removed for it`,
  // PRM-S5 review: the review job isn't installed on the old layout (the approved WS-R10 test keeps "timer" out of a success).
  ...(ok ? ["Then run nbs factory update from your own login session: it installs the hourly review job (PRM-S5, PRV-R9), which the old layout had none of"] : []),
  ...vmFilesReport(config, { ok, failed, from, fromPool }),
  // LAY-Q5 (by: user), LAY-S5c: the checkouts move only when named.
  ...(ok && !checkouts.length ? [`Your checkouts weren't moved (LAY-Q5): run node ops/migrate-layout.mjs --from ${from} --checkout <project>=<path> for each, or clone them into ${checkoutPath(config, "<project>")}`] : []),
];

/** LAY-S5b, LAY-Q6, D12: the VM files' part of the report. */
const vmFilesReport = (config, { ok, failed, from, fromPool }) => {
  const hostFile = `config/hosts/${config.hostName}.json`;
  if (!fromPool) return ok && config.libvirtPool !== INSTANCE_POOL ? [`To move the VM files and base images into ${vmsFolder(config)} as well (LAY-Q6): run node ops/migrate-layout.mjs --from ${from} --from-pool ${config.libvirtPool} (it removes libvirt.pool from the host file once they have moved)`] : [];
  return [
    // Files may have moved, and the pool nbs isn't defined before install-host: nbs stop and create-vm don't work yet.
    ...([MOVE_VMS, DROP_KEY, "install-host"].includes(failed) ? [`Keep the VMs stopped until install-host has run: run migrate-layout --from ${from} --from-pool ${fromPool} again`] : []),
    ...(ok
      ? [
          // LAY-D12 (the user, 2026-12-11): the host file stays local, its change not committed.
          `libvirt.pool was removed from ${hostFile}, which stays a local file (not committed, LAY-D12); ${hostFile}.before-lay-s5b is the old file, kept beside it: remove it once the moved host file works`,
          `The pool ${fromPool} is left defined, with what in its folder isn't the factory's: once nothing uses it, virsh --connect qemu:///system pool-destroy ${fromPool}, then virsh --connect qemu:///system pool-undefine ${fromPool} (libvirt forgets the pool; its folder and the files in it stay)`,
          // Review of LAY-S6 (B1): create-vm never starts an existing domain; provision-vm needs the VM running; the director last.
          ...config.projects.map((project) => `Bring ${project.name}'s VM back, in this order: virsh --connect qemu:///system start ${vmName(project.name)} (the VM alone, not its director); node ops/create-vm.mjs ${project.name} (it rewrites ~/.ssh/config.d/nbs-${project.name} with the known_hosts file's new path); node ops/provision-vm.mjs ${project.name} (the VM's origin to its mailbox: until then it pushes to the old path, which the gate refuses); ssh nbs-${project.name} true (it answers); node ops/nbs.mjs start ${project.name} (its director, last)`),
        ]
      : []),
  ];
};
