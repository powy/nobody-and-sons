// Pure core of migrate-workspaces (spec docs/specs/WS-workspaces.md, WS-R10, WS-S5b, WS-D14): the stops checked as the
// user before any step, the steps (each root one through sudo, printed first, as nbs runs them: CMD-D2), the report.
import { HOURLY_TIMER } from "./hourly-units.mjs";
import { INSTANCE_POOL, usesWorkspaces } from "./layout.mjs";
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

/**
 * WS-R10: what stops the migration before any step (pure).
 * @param {object} config parsed config
 * @param {{uid: number, vmStates: Object<string, string|null>, hourlyActive: boolean|null, poolLock: object|null|"unknown"}} facts
 *   vmStates: each project's VM state, null without a VM, "unknown" unread; poolLock: its live holder, null, or unread
 *   (read from config.libvirtPool: the pool that holds the VMs, since a host whose VMs must move waits for WS-S5c)
 */
export const migrationStops = (config, facts) => {
  if (!usesWorkspaces(config)) return ["layout is not split in the host file: the move to it comes with LAY-S5 (migrate-layout), not built yet; nothing to do on the old layout"];
  if (facts.uid === 0) return ["migrate-workspaces runs as you, not as root: run it without sudo (it runs the steps that need root through sudo itself)"];
  // WS-D14: moving the VM files into the instance pool is WS-S5c; until then the VMs stay in the pool the host names.
  if (config.libvirtPool === INSTANCE_POOL) return [`the VM files' move into the instance pool (${INSTANCE_POOL}) is not built yet (WS-S5c): until then the migration runs only on a host whose host file names its pool (libvirt.pool)`];
  return [
    ...config.projects.flatMap((project) => vmStop(project.name, facts.vmStates[project.name] ?? null)),
    ...(facts.hourlyActive === true ? ["the hourly pass is running: wait for it to end (systemctl status nbs-hourly.service), then run again"] : []),
    ...(facts.hourlyActive === null ? ["the hourly pass's state can't be read (systemctl show nbs-hourly.service): check it, then run again"] : []),
    ...lockStop(config.libvirtPool, facts.poolLock),
  ];
};

const HOLD = "hold the hourly timer";
const CHECK = "check move-workspace";
// The steps between the hold and install-host: a failure there leaves the timer held; at install-host, maybe (it starts
// it at its end), and at the hold itself (disable --now may have done half its work).
const BEFORE_INSTALL = [CHECK, "move-workspace"];

/**
 * WS-R10, WS-D14: the steps: the hourly timer held (between the moves and install-host the hourly pass would still run
 * the old engine; disabled, not only stopped, so a reboot mid-migration doesn't start it), every project's move checked by a root dry run before the first move (a target with other content
 * or too little space stops before any change), each project's data moved, install-host (the state folder, the units,
 * the instance's pool; it starts the timer again, after rewriting the engine and units), the forced commands (WS-R7).
 * @param {object} config parsed config
 * @param {{repoDir, userNode, factoryNode, host, dryRun, timerActive: boolean}} context
 */
export const migrationSteps = (config, { timerActive, ...context }) => {
  const step = (name, args = []) => stepInvocation({ step: name, args }, context);
  // A root dry run: move-workspace sees what the user can't (factory's folders) and stops on what would stop the move.
  const check = (project) => {
    if (context.dryRun) return { name: CHECK, skip: "the moves' own dry runs below are the check" };
    const real = step("move-workspace", [project]);
    return { name: CHECK, command: real.command, args: [...real.args, "--dry-run"] };
  };
  const hold = context.dryRun ? { name: HOLD, skip: "a dry run leaves the timer as it is" } : { name: HOLD, command: "sudo", args: ["systemctl", "disable", "--now", HOURLY_TIMER] };
  return [
    // A real run always holds (a disabled timer is unchanged); a dry run shows the hold only for a running timer.
    ...(timerActive || !context.dryRun ? [hold] : []),
    ...config.projects.map((project) => check(project.name)),
    ...config.projects.map((project) => step("move-workspace", [project.name])),
    step("install-host"),
    step("rewrite-gate-keys"),
  ];
};

/**
 * WS-R10: what the user must still do, after the steps' own output (pure).
 * @param {{ok: boolean, failed: string|null, held: boolean}} outcome failed: the step that failed; held: the run held the
 *   timer, or found it disabled (an earlier run's hold)
 */
export const migrationReport = (config, { ok, failed, held }) => [
  ...(!ok && held && BEFORE_INSTALL.includes(failed) ? [`The hourly timer is still held (disabled): the next run's install-host enables it again; to give the migration up, sudo systemctl enable --now ${HOURLY_TIMER}`] : []),
  ...(!ok && held && [HOLD, "install-host"].includes(failed) ? [`The hourly timer may still be held: check systemctl is-enabled ${HOURLY_TIMER} (the next run's install-host enables it again; to give the migration up, sudo systemctl enable --now ${HOURLY_TIMER})`] : []),
  ...config.projects.map((project) => `Run node ops/provision-vm.mjs ${project.name} before its director resumes: until then the VM pushes to the old path, which the gate refuses`),
  `${config.root} is left (factory's), with any copy made across filesystems: remove it yourself once you no longer need it (raw logs are never deleted by a script)`,
  "Note: a copy left behind makes a later run stop once the new one has changed (a push, a log pull): remove it first",
  // PRM-S5 review: the meeting job isn't installed on the old layout (the approved WS-R10 test keeps "timer" out of a success).
  ...(ok ? ["Then run nbs factory update from your own login session: it installs the hourly meeting job (PRM-S5), which the old layout had none of"] : []),
];
