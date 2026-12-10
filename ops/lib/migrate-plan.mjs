// Pure core of migrate-layout (spec docs/specs/LAY-layout.md, LAY-R8, LAY-S5a, LAY-D9; from WS-R10, WS-S5b, WS-D14): the
// stops checked as the user before any step, the steps (each root one through sudo, printed first, as nbs runs them:
// CMD-D2), the report.
import { HOURLY_TIMER } from "./hourly-units.mjs";
import { INSTANCE_POOL, movedFromRecord, usesWorkspaces } from "./layout.mjs";
import { NOT_SPLIT, projectMoves } from "./move-workspace-plan.mjs";
import { fromStops, parseRecord, recordStops } from "./moved-record.ts";
import { stepInvocation } from "./nbs-steps.mjs";
import { vmName } from "./vm-content.mjs";

/** A VM's state lets the migration go on only when known to be shut off, or when there is no VM (null). */
const vmStop = (project, state) => {
  if (state === null || state === "shut off") return [];
  if (state === "unknown") return [`VM ${vmName(project)}'s state can't be read (virsh domstate ${vmName(project)}): check libvirt, then run again`];
  return [`VM ${vmName(project)} is ${state}: shut it down (nbs stop ${project}), then run again`];
};

/** The pool's lock (PRN-R3): its live holder stops the run, and so does a lock that can't be read. */
const lockStop = (pool, lock) => {
  if (lock === null) return [];
  if (lock === "unknown") return [`the pool ${pool}'s lock can't be read: check the pool (virsh pool-dumpxml ${pool}), then run again`];
  return [`the pool ${pool} is locked by ${lock.what} (pid ${lock.pid}, since ${lock.started}): wait for it to end, then run again`];
};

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
 * @param {{from: string, oldLayout: {folder: string, found: boolean}, record: string|null, uid: number, vmStates: Object<string, string|null>, hourlyActive: boolean|null, poolLock: object|null|"unknown"}} facts
 *   vmStates: each project's VM state, null without a VM, "unknown" unread; poolLock: its live holder, null, or unread
 *   (read from config.libvirtPool: the pool that holds the VMs, since a host whose VMs must move waits for WS-S5c)
 */
export const migrationStops = (config, facts) => {
  if (!usesWorkspaces(config)) return [NOT_SPLIT];
  if (facts.uid === 0) return ["migrate-layout runs as you, not as root: run it without sudo (it runs the steps that need root through sudo itself)"];
  const wrongFrom = fromStops(config, facts.from);
  if (wrongFrom.length) return wrongFrom;
  // Review of LAY-S5a (S2): the record read before the timer is held: another root's, or unreadable, stops here.
  const record = parseRecord(facts.record);
  const recorded = recordStops(record, facts.from, movedFromRecord(config));
  if (recorded.length) return recorded;
  // Review of LAY-S5a (C-B1): --from must hold a declared project's old copy, unless the record names it (a resume).
  const oldLayout = oldLayoutStops(config, facts.from, facts.oldLayout, record !== null);
  if (oldLayout.length) return oldLayout;
  // WS-D14, LAY-D5: moving the VM files into vms/ (the instance pool) is LAY-S5b; until then the VMs stay in the pool the host names.
  if (config.libvirtPool === INSTANCE_POOL) return [`the VM files' move into vms/ (the instance pool ${INSTANCE_POOL}) is not built yet (LAY-S5b): until then the move runs only on a host whose host file names its pool (libvirt.pool)`];
  return [
    ...config.projects.flatMap((project) => vmStop(project.name, facts.vmStates[project.name] ?? null)),
    ...(facts.hourlyActive === true ? ["the hourly pass is running: wait for it to end (systemctl status nbs-hourly.service), then run again"] : []),
    ...(facts.hourlyActive === null ? ["the hourly pass's state can't be read (systemctl show nbs-hourly.service): check it, then run again"] : []),
    ...lockStop(config.libvirtPool, facts.poolLock),
  ];
};

const HOLD = "hold the hourly timer";
const CHECK = "check move-workspace";
const CHECK_STATE = "check move-user-state";
const RECORD = "record the old root";
const recordMovesOf = (project) => `record the moves of ${project}`;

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
export const migrationSteps = (config, { timerActive, from, ...context }) => {
  const step = (name, args = []) => stepInvocation({ step: name, args }, context);
  const fromArgs = ["--from", from];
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
    ...config.projects.map((project) => check(CHECK, () => step("move-workspace", [project.name, ...fromArgs]))),
    named(RECORD, step("move-user-state", [...fromArgs, "--record-only"])),
    step("move-user-state", fromArgs),
    // Review of LAY-S5a (S1): a dry run has no record to append to: the records are skipped, as the checks are.
    ...config.projects.flatMap((project) => [
      step("move-workspace", [project.name, ...fromArgs]),
      context.dryRun ? { name: recordMovesOf(project.name), skip: "a dry run records nothing (the record step's own dry run above says what it would)" } : named(recordMovesOf(project.name), step("move-user-state", [...fromArgs, "--record-moved", project.name])),
    ]),
    step("install-host"),
    step("rewrite-gate-keys", fromArgs),
  ];
};

// The steps before install-host: a failure there leaves the timer held; at install-host, maybe (it starts it at its
// end), and at the hold itself (disable --now may have done half its work).
const beforeInstall = (failed) => [CHECK, CHECK_STATE, RECORD, "move-user-state", "move-workspace"].includes(failed) || failed?.startsWith("record the moves of ");

/**
 * WS-R10, LAY-D9: what the user must still do, after the steps' own output (pure).
 * @param {{ok: boolean, failed: string|null, held: boolean, from: string}} outcome failed: the step that failed; held: the
 *   run held the timer, or found it disabled (an earlier run's hold); from: the old root
 */
export const migrationReport = (config, { ok, failed, held, from }) => [
  ...(!ok && held && beforeInstall(failed) ? [`The hourly timer is still held (disabled): the next run's install-host enables it again; to give the migration up, sudo systemctl enable --now ${HOURLY_TIMER}`] : []),
  ...(!ok && held && [HOLD, "install-host"].includes(failed) ? [`The hourly timer may still be held: check systemctl is-enabled ${HOURLY_TIMER} (the next run's install-host enables it again; to give the migration up, sudo systemctl enable --now ${HOURLY_TIMER})`] : []),
  ...config.projects.map((project) => `Run node ops/provision-vm.mjs ${project.name} before its director resumes: until then the VM pushes to the old path, which the gate refuses`),
  `${from} is left (factory's), with any copy made across filesystems: remove it yourself once you no longer need it (raw logs are never deleted by a script)`,
  `The copies left behind are kept: a later run counts those recorded as moved in ${movedFromRecord(config)} as done; nothing has to be removed for it`,
  // PRM-S5 review: the meeting job isn't installed on the old layout (the approved WS-R10 test keeps "timer" out of a success).
  ...(ok ? ["Then run nbs factory update from your own login session: it installs the hourly meeting job (PRM-S5), which the old layout had none of"] : []),
];
