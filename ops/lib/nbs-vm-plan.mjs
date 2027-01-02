// Pure core of nbs start, nbs stop and nbs director start|stop (spec docs/specs/CMD-user-commands.md, CMD-R7, CMD-R8,
// CMD-R10, CMD-R11, CMD-R12): from the VM's state, observed by ops/nbs.mjs, the plan that starts or stops the work.
// A plan is {stops, actions, notes} (ops/lib/plan.mjs); the scripts that run in the VM are plain bash, run as agent.
import { refusal } from "../hooks/pre-receive.mjs";
import { HASH_VALUE, directorFilesHashCommand } from "./director-files.mjs";
import { AGENT } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { vmName } from "./vm-content.mjs";

/** CMD-D8: room the host keeps for itself over the VM's memory. */
export const MEMORY_MARGIN_MIB = 512;
/** CMD-R7: how long nbs start waits for the VM to answer over SSH. */
const SSH_WAIT_MINUTES = 5;

/** The director's tmux session in the VM, the same as nbs-director's (VM-D8). */
export const directorSession = (project) => `director-${project}`;

/** CMD-R15, DIR-S2b: the director's loop service of a project: its instance of the image's template (DIR-D15). */
export const directorUnit = (project) => `nbs-director@${project}.service`;
/** CMD-R15: the image's template of the loop service; its presence tells a VM with the service. */
export const UNIT_TEMPLATE = "/etc/systemd/user/nbs-director@.service";
// CMD-R15: systemctl --user needs the user's runtime folder; a timer's run (CMD-R13) has none of its own.
export const USER_BUS = 'export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"';
// The states of a unit that is running (or starting, or ending).
const UNIT_RUNNING_STATES = "active|activating|deactivating|reloading";
const unitRunning = (project) => `case "$(systemctl --user show ${directorUnit(project)} -p ActiveState --value 2>/dev/null)" in ${UNIT_RUNNING_STATES}) true;; *) false;; esac`;
/**
 * AGC-R8, VM-R18, VM-D25: a shell condition, true while the director runs: its loop service (CMD-R15), or the tmux
 * session of an older VM. Read-only. provision-vm checks it before it changes the agent kit or the director's files.
 */
export const directorRunning = (project) =>
  `{ ${USER_BUS}; ${unitRunning(project)} || tmux has-session -t "=${directorSession(project)}" 2>/dev/null; }`;

/** CMD-R7: MemAvailable from /proc/meminfo, in KiB, or null. */
export const parseMemAvailableKiB = (text) => {
  const match = /^MemAvailable:\s+(\d+) kB$/m.exec(text);
  return match ? Number(match[1]) : null;
};

/**
 * CMD-R7, CMD-D8: why the VM can't be started for lack of memory, or null.
 * @param {{project: {name: string, vm: {memoryGiB: number}}, availableKiB: number|null, runningVms: string[]}} facts
 */
export const memoryStop = ({ project, availableKiB, runningVms }) => {
  if (availableKiB === null) return "the host's available memory can't be read (MemAvailable in /proc/meminfo)";
  const neededMiB = project.vm.memoryGiB * 1024 + MEMORY_MARGIN_MIB;
  const availableMiB = Math.floor(availableKiB / 1024);
  if (availableMiB >= neededMiB) return null;
  const running = runningVms === null ? "the running VMs can't be listed" : runningVms.length ? `running VMs: ${runningVms.join(", ")}` : "no VM running";
  return `the host has ${availableMiB} MiB available; ${vmName(project.name)} needs ${neededMiB} MiB (${project.vm.memoryGiB} GiB and a ${MEMORY_MARGIN_MIB} MiB margin). ${running}: stop one (nbs stop <project>) or free memory, then run again`;
};

/**
 * CMD-R7, first half: the host's side of nbs start (pure).
 * @param {{project: object, domainState: string|null, domainError?: string, availableKiB: number|null, runningVms: string[]|null}} facts
 *   domainState: as `virsh domstate` says it ("running", "shut off"…), null when the VM doesn't exist;
 *   domainError: why libvirt couldn't be asked (then domainState means nothing); runningVms: null when unreadable
 */
export const planStartHost = (facts) => {
  const name = vmName(facts.project.name);
  const wait = { type: "waitForSsh", name, timeoutMinutes: SSH_WAIT_MINUTES };
  // CMD-F16: libvirt unreachable is not "no VM": the advice differs.
  if (facts.domainError) return { ...emptyPlan(), stops: [libvirtStop(name, facts.domainError)] };
  if (facts.domainState === null) return { ...emptyPlan(), stops: [`${name} doesn't exist: run nbs project init first`] };
  if (facts.domainState === "running") return { ...emptyPlan(), actions: [wait] };
  if (facts.domainState !== "shut off") return { ...emptyPlan(), stops: [`${name} is ${facts.domainState}: bring it back to running or shut off by hand (virsh)`] };
  const stop = memoryStop(facts);
  return stop ? { ...emptyPlan(), stops: [stop] } : { ...emptyPlan(), actions: [{ type: "startVm", name }, wait] };
};

/** ROL-R18: a file of the VM's loop that came with the pause: without it, the loop would ignore one. */
export const PAUSE_MODULE = "~/.claude/skills/director/lib/pause.mjs";
/** ROL-R18: the pause's request in the director's folder: there until the resume; its date is the pause's. */
const pauseFile = (project) => `~/director/${project}/.nbs-pause-requested`;

const PROBE_KEYS = ["repo", "goals", "director", "branch", "clean"];
const YES_NO = ["repo", "goals", "director", "clean"];
const BRANCH_VALUE = /^[A-Za-z0-9._\/-]{0,200}$/;
const PAUSED_AT_VALUE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const STOP_AT_VALUE = /^[A-Za-z0-9 :.\/+-]{0,80}$/;

// CMD-F16: libvirt unreachable is not "no VM": the advice differs.
const libvirtStop = (name, error) => `cannot ask libvirt about ${name}: ${error} (is your user in group libvirt? log in again after install-host added you)`;

/**
 * CMD-R10: the read-only script nbs runs in the VM (as agent) to read its state: key=value lines.
 * @param {string} project a checked project name
 * @param {{unitTemplate?: string}} [options] the unit template's path (tests give their own)
 */
export const vmProbeScript = (project, { unitTemplate = UNIT_TEMPLATE } = {}) =>
  [
    `cd ~ || exit 1`,
    `yes_no() { if "$@" >/dev/null 2>&1; then echo yes; else echo no; fi; }`,
    `echo "repo=$(yes_no test -d ${project}/.git)"`,
    `echo "goals=$(yes_no test -f director/${project}/goals.md)"`,
    // CMD-R15: the loop service where the image has it (its template), the tmux session of older VMs otherwise.
    `echo "service=$(yes_no test -f ${unitTemplate})"`,
    `if [ -f ${unitTemplate} ]; then ${USER_BUS}; echo "director=$(if ${unitRunning(project)}; then echo yes; else echo no; fi)"; echo "enabled=$(if [ \"$(systemctl --user is-enabled ${directorUnit(project)} 2>/dev/null)\" = enabled ]; then echo yes; else echo no; fi)"; echo "unit-failed=$(if [ \"$(systemctl --user show ${directorUnit(project)} -p ActiveState --value 2>/dev/null)\" = failed ]; then echo yes; else echo no; fi)"; else echo "director=$(yes_no tmux has-session -t =${directorSession(project)})"; fi`,
    `echo "branch=$(git -C ${project} symbolic-ref --short -q HEAD 2>/dev/null)"`,
    // CMD-F19: untracked files don't block a fast-forward (merge --ff-only refuses to overwrite one anyway).
    `echo "branches=$(git -C ${project} for-each-ref --format='%(refname)' refs/heads/ 2>/dev/null | tr '\\n' ' ')"`,
    `echo "clean=$(if [ -z "$(git -C ${project} status --porcelain --untracked-files=no 2>/dev/null)" ]; then echo yes; else echo no; fi)"`,
    // CMD-R13: the scheduled stop's next time, only while its timer is active (empty otherwise).
    `echo "stop-at=$(u=${scheduledStopUnit(project)}.timer; [ "$(systemctl show $u -p ActiveState --value 2>/dev/null)" = active ] && systemctl show $u -p NextElapseUSecRealtime --value 2>/dev/null)"`,
    // CMD-D19: a scheduled stop under way (its timer then has no next time).
    `echo "stop-running=$(case "$(systemctl show ${scheduledStopUnit(project)}.service -p ActiveState --value 2>/dev/null)" in ${RUNNING_STATES}) echo yes;; *) echo no;; esac)"`,
    // ROL-R18: since when the director is paused (empty: it isn't), and whether the VM's loop knows a pause.
    `echo "paused-at=$(date -u -r ${pauseFile(project)} +%Y-%m-%dT%H:%M:%SZ 2>/dev/null)"`,
    `echo "pause-known=$(yes_no test -f ${PAUSE_MODULE})"`,
    // CMD-R16: the hash of the director's installed files, compared with the factory's (VM-R18).
    `echo "director-files=$(${directorFilesHashCommand()})"`,
  ].join("\n");

/**
 * The VM's answer to vmProbeScript, read into facts.
 * @returns {{ok: true, value: {repo: boolean, goals: boolean, director: boolean, branch: string, clean: boolean}} | {ok: false, error: string}}
 */
export const parseVmProbe = (text) => {
  const fields = Object.fromEntries(
    text
      .split("\n")
      .map((line) => /^([a-z-]+)=(.*)$/.exec(line.trim()))
      .filter(Boolean)
      .map(([, key, value]) => [key, value]),
  );
  const missing = PROBE_KEYS.filter((key) => !(key in fields));
  if (missing.length) return { ok: false, error: `the VM's answer lacks ${missing.join(", ")}` };
  const notYesNo = YES_NO.filter((key) => !["yes", "no"].includes(fields[key]));
  if (notYesNo.length) return { ok: false, error: `the VM's answer has unexpected values for ${notYesNo.join(", ")}` };
  // VM-D16, CMD-F31: a checked-out branch with an unusual name is read as "" (not main, never printed): start then
  // only moves the main ref, stop doesn't need it. It never blocks either command.
  const branch = BRANCH_VALUE.test(fields.branch) ? fields.branch : "";
  // CMD-R8, CMD-F31: the local branches (full ref names, so a tag of the same name can't blur them), optional.
  // A name that isn't plain is only counted, never printed (VM-D16), and never blocks start or stop: the hook would
  // refuse it anyway.
  const listed = "branches" in fields ? fields.branches.split(" ").filter(Boolean).map((ref) => ref.replace(/^refs\/heads\//, "")) : null;
  const branches = listed?.filter((name) => BRANCH_VALUE.test(name) && name !== "");
  // CMD-R13: optional (an older VM's answer has none); a value that isn't plain reads as none (VM-D16).
  const stopAt = "stop-at" in fields ? { stopAt: STOP_AT_VALUE.test(fields["stop-at"]) ? fields["stop-at"] : "" } : {};
  const stopRunning = fields["stop-running"] === "yes" ? { stopRunning: true } : {};
  // ROL-R18: optional; a date that isn't plain reads as none (VM-D16).
  const pausedAt = PAUSED_AT_VALUE.test(fields["paused-at"] ?? "") ? { pausedAt: fields["paused-at"] } : {};
  const pauseKnown = fields["pause-known"] === "yes" ? { pauseKnown: true } : {};
  // CMD-R16: optional (an older probe's answer has none); a value that isn't a hash reads as none (VM-D16).
  const directorFiles = HASH_VALUE.test(fields["director-files"] ?? "") ? { directorFiles: fields["director-files"] } : {};
  const {
    branches: _branchesLine,
    "stop-at": _stopAtLine,
    "stop-running": _stopRunningLine,
    "paused-at": _pausedAtLine,
    "pause-known": _pauseKnownLine,
    service: _serviceLine,
    enabled: _enabledLine,
    "unit-failed": _unitFailedLine,
    "director-files": _directorFilesLine,
    ...rest
  } = { ...fields, branch };
  return {
    ok: true,
    value: {
      ...rest,
      ...Object.fromEntries(YES_NO.map((key) => [key, fields[key] === "yes"])),
      ...(listed ? { branches, unreadableBranches: listed.length - branches.length } : {}),
      ...stopAt,
      ...stopRunning,
      ...pausedAt,
      ...pauseKnown,
      ...directorFiles,
      // CMD-R15: only when yes, as stop-running (an older VM's answer has none: the tmux director).
      ...(fields.service === "yes" ? { service: true } : {}),
      // CMD-R15: the service enabled (it would start at the next boot), only when yes.
      ...(fields.service === "yes" && fields.enabled === "yes" ? { enabled: true } : {}),
      // DSK-R4: the service gave up after repeated crashes (its restart limit), only when yes.
      ...(fields.service === "yes" && fields["unit-failed"] === "yes" ? { unitFailed: true } : {}),
    },
  };
};

// CMD-R7: main follows origin/main by fast-forward only; nothing else in the checkout changes.
// CMD-F18: the director may change the tree after the probe, so the in-place fast-forward checks again, in the VM,
// that main is still checked out and clean. From another branch, git itself refuses main:main if main got checked out.
const updateMainScript = (project, { branch, clean }) => {
  const fetch = `cd ~/${project} && git fetch origin`;
  if (branch !== "main") return `${fetch} && git fetch origin main:main`;
  const stillCleanMain = `{ [ "$(git symbolic-ref -q --short HEAD)" = main ] && [ -z "$(git status --porcelain --untracked-files=no)" ]; } || { echo "main is no longer checked out and clean: not fast-forwarded" >&2; exit 1; }`;
  return clean ? `${fetch} && ${stillCleanMain} && git merge --ff-only origin/main` : fetch;
};

/**
 * CMD-R16: a note when the VM's director files are not the factory's: never a stop, the director still starts with
 * the files it has. Nothing when either hash is unknown (an older probe, a host that couldn't read its files).
 */
const directorFilesNote = (name, project, vm, host) =>
  host.directorFilesHash && vm.directorFiles && vm.directorFiles !== host.directorFilesHash
    ? [`the director's files in ${name} are not this factory's: bring them with node ops/provision-vm.mjs ${project.name} (with the director stopped: nbs director stop ${project.name}) (VM-R18)`]
    : [];

/**
 * CMD-R7, second half: the VM's side of nbs start, from its probe (pure).
 * @param {{name: string}} project
 * @param {{repo: boolean, goals: boolean, director: boolean, branch: string, clean: boolean, directorFiles?: string}} vm
 * @param {{directorFilesHash?: string}} [host] CMD-R16: the hash of the factory's director files, when it could be read
 */
export const planStartVm = (project, vm, host = {}) => {
  const name = vmName(project.name);
  if (!vm.repo) return { ...emptyPlan(), stops: [`${name} has no checkout ~/${project.name}: run nbs project init first`] };
  const update = { type: "updateMain", name, script: updateMainScript(project.name, vm) };
  const dirtyNote = vm.branch === "main" && !vm.clean ? [`main is checked out with uncommitted changes in ${name}: it was fetched, not fast-forwarded`] : [];
  const join = joinNote(name, project, vm);
  const scheduled = [...pausedNote(project, vm), ...scheduledNote(project, vm)];
  const filesNote = directorFilesNote(name, project, vm, host);
  if (vm.director) return { ...emptyPlan(), actions: [update], notes: [...dirtyNote, `the director is already running in ${name}`, join, ...scheduled, ...filesNote] };
  if (!vm.goals) {
    return { ...emptyPlan(), stops: [`no goals for the director: write ~/director/${project.name}/goals.md in ${name}, then run again`] };
  }
  return { ...emptyPlan(), actions: [update, startDirectorAction(project, vm)], notes: [...dirtyNote, ...failedUnitNote(name, project, vm), join, ...scheduled, ...filesNote] };
};

// VM-D8: the same session as nbs-director, typed into an interactive shell so the dotfiles put claude on the PATH.
/**
 * AGC-R9: `f` set to the director's claude flags from the VM's settings.json (invalid settings: the reason, and the
 * start stops before the session is made). An older VM without the helper (its image predates AGC-S5): no flags, said.
 */
const DIRECTOR_FLAGS = "~/.claude/skills/director/director-flags.mjs";
const OLDER_VM_NOTE = "no director-flags.mjs in this VM (its image predates AGC-S5): the account's model and effort; settings.json's directorModel, directorEffort, taskModel and taskEffort need a newer image (this VM's loop refuses them as unknown keys)";
/** AGC-R9: the loop service reads settings.json itself; checked here too, so an invalid file is said at start, not only in the journal. */
const directorSettingsCheck = (project) =>
  `if [ -f ${DIRECTOR_FLAGS} ]; then "\${NBS_NODE:-/opt/nbs/node/bin/node}" ${DIRECTOR_FLAGS} ${project} >/dev/null || exit 1; else echo "${OLDER_VM_NOTE}"; fi`;
const directorFlagsScript = (project) =>
  `if [ -f ${DIRECTOR_FLAGS} ]; then f=$("\${NBS_NODE:-/opt/nbs/node/bin/node}" ${DIRECTOR_FLAGS} ${project}) || exit 1; else f=; echo "${OLDER_VM_NOTE}"; fi`;

// CMD-R12: a stop request or answer left by a clean stop cut off midway would stop the new director at once: removed.
// DSK-R4: reset-failed first: a unit that hit its restart limit refuses to start until cleared (no error when it didn't).
// CMD-R15: with the loop service, its unit enabled (it runs until stopped, across reboots of the VM) and started.
const startDirectorAction = (project, vm) => {
  const session = directorSession(project.name);
  const { request, answer } = stopFiles(project.name);
  if (vm.service) {
    return { type: "startDirector", name: vmName(project.name), service: true, script: `rm -f ${request} ${answer} && ${directorSettingsCheck(project.name)} && ${USER_BUS} && { systemctl --user reset-failed ${directorUnit(project.name)} 2>/dev/null || true; } && systemctl --user enable --now ${directorUnit(project.name)}` };
  }
  return {
    type: "startDirector",
    name: vmName(project.name),
    script: `rm -f ${request} ${answer} && ${directorFlagsScript(project.name)} && tmux new-session -d -s ${session} -c ~/${project.name} && tmux send-keys -t ${paneOf(session)} "claude $f '/loop /director'" Enter`,
  };
};

const joinNote = (name, project, vm) =>
  vm?.service
    ? `follow the director: ssh ${name} journalctl --user -fu nbs-director@${project.name} (its tasks and sessions: ~/director/${project.name}/tasks, ~/.agent-workflow/logs/${project.name}/director/sessions)`
    : `join the director: ssh -t ${name} nbs-director (detach with Ctrl-b d)`;

/** CMD-R8: how long nbs stop waits for the director (Claude) to exit after Ctrl-C, and for the VM to power off. */
const DIRECTOR_EXIT_SECONDS = 60;
const SHUTDOWN_WAIT_MINUTES = 3;
const NEW_BRANCH = { oldSha: "0".repeat(40), newSha: "1".repeat(40) };

/**
 * CMD-R8, CMD-D6: the VM's branches the gate's pre-receive hook would accept as new branches (its own rule, so the
 * two never drift), and the others, which stay in the VM. main is never pushed.
 * @param {string[]} branches local branch names
 * @returns {{push: string[], kept: string[]}}
 */
export const branchesToPush = (branches) => {
  const others = branches.filter((branch) => branch !== "main");
  const accepted = (branch) => refusal({ ref: `refs/heads/${branch}`, ...NEW_BRANCH }, () => true) === null;
  return { push: others.filter(accepted), kept: others.filter((branch) => !accepted(branch)) };
};

/**
 * CMD-R8, first half: the host's side of nbs stop (pure).
 * @param {{project: object, domainState: string|null, domainError?: string}} facts
 */
export const planStopHost = (facts) => {
  const name = vmName(facts.project.name);
  if (facts.domainError) return { ...emptyPlan(), stops: [libvirtStop(name, facts.domainError)] };
  if (facts.domainState === null) return { ...emptyPlan(), stops: [`${name} doesn't exist: run nbs project init first`] };
  if (facts.domainState === "shut off") return { ...emptyPlan(), notes: [`${name} is shut off, not running: nothing to stop`] };
  // CMD-F35: a rerun after the shutdown timeout finds it shutting down.
  if (facts.domainState === "in shutdown") return { ...emptyPlan(), stops: [`${name} is already shutting down: wait and run nbs stop again, or force it off yourself (unsaved data in the VM is lost): virsh --connect qemu:///system destroy ${name}`] };
  // CMD-D13: paused, crashed…: work may still be inside, so nbs doesn't call it stopped.
  if (facts.domainState !== "running") return { ...emptyPlan(), stops: [`${name} is ${facts.domainState}: bring it back to running (virsh resume, or start) to stop it with its work, or shut it off by hand`] };
  return { ...emptyPlan(), actions: [{ type: "waitForSsh", name, timeoutMinutes: SSH_WAIT_MINUTES }] };
};

/** CMD-D14: how long the clean stop waits for the director to wrap up. */
export const WRAP_UP_MINUTES = 15;

/** CMD-R12: the director's request and answer files, nbs's own (never committed in the director's folder). */
const stopFiles = (project) => ({ request: `~/director/${project}/.nbs-stop-requested`, answer: `~/director/${project}/.nbs-wrapped-up` });

/** VM-R14's exclude of nbs's own files, for a director repo made before nbs had files there (never through a linked .git). */
const excludeNbsFiles = (project) => {
  const folder = `~/director/${project}`;
  return `if [ -d ${folder}/.git ] && [ ! -L ${folder}/.git ]; then grep -qxF '/.nbs-*' ${folder}/.git/info/exclude 2>/dev/null || { mkdir -p ${folder}/.git/info && printf '\\n/.nbs-*\\n' >> ${folder}/.git/info/exclude; }; fi`;
};

/** CMD-R12: the line the clean stop prints each second while it waits (the host drops it, stopOutputShown). */
const HEARTBEAT = "nbs-waiting";

/** CMD-R12, CMD-D15: the line typed into Claude's prompt (no quote: it goes between single quotes). */
const wrapUpMessage = (project) =>
  `nbs: please wrap up and stop now, within ${WRAP_UP_MINUTES} min (Stopping in the director skill): finish your current step, commit, update progress.md, commit your folder, stop the loop, then write ~/director/${project}/.nbs-wrapped-up`;

// A pane target needs the colon: tmux 3.4 finds no pane for `=<session>` alone (CMD-D17); a session target doesn't.
const paneOf = (session) => `=${session}:`;
// The pane's command is a shell (Claude has exited, or never ran: VM-D8 types claude into a shell).
const shellInPane = (session, tmux) =>
  `case "$(${tmux} display-message -p -t ${paneOf(session)} '#{pane_current_command}' 2>/dev/null)" in bash|zsh|sh|fish|dash|"") true;; *) false;; esac`;

// CMD-D5: Claude Code exits on two Ctrl-C; the session is closed once it has, or after the wait anyway. Each wait
// is bounded by the clock ($SECONDS) as well as by its count of rounds, and prints the heartbeat. `tmux` is the command (tests name
// their own socket).
const ctrlCLadder = (session, exitSeconds, tmux) => [
  // CMD-D5 (unverified until DEV-S4): the first Ctrl-C may only interrupt a running turn; the second, soon after, exits.
  `${tmux} send-keys -t ${paneOf(session)} C-c`,
  `sleep 0.3`,
  `${tmux} send-keys -t ${paneOf(session)} C-c`,
  `start=$SECONDS; pair=no`,
  // At most exitSeconds rounds, and never past exitSeconds of the clock.
  `for second in $(seq ${exitSeconds}); do`,
  `  if [ $((SECONDS - start)) -ge ${exitSeconds} ] || ${shellInPane(session, tmux)}; then break; fi`,
  // Still running after a few seconds: one more pair, in case the first only interrupted a turn.
  `  if [ $pair = no ] && [ $((SECONDS - start)) -ge 3 ]; then pair=yes; ${tmux} send-keys -t ${paneOf(session)} C-c; sleep 0.3; ${tmux} send-keys -t ${paneOf(session)} C-c; fi`,
  // Once Claude got Ctrl-C, the session is always closed: the host going away no longer ends the script here.
  `  echo ${HEARTBEAT} 2>/dev/null || true; sleep 1`,
  `done`,
  `${tmux} kill-session -t =${session} 2>/dev/null || true`,
];

/**
 * CMD-R12, CMD-D15: the clean stop, run in the VM as agent: the director asked to wrap up (a request file and a typed
 * message), its answer file awaited at most `wrapUpSeconds`, then CMD-D5's Ctrl-C, both files removed. The last
 * line says how it went (parseWrappedUp): `yes` it answered, `no` it didn't in time, `gone` Claude wasn't running
 * or ended by itself. An answer left by an earlier stop is removed first: only this one counts. If the host goes away
 * (Ctrl-C on nbs, its SSH limit), the next heartbeat fails: the script removes the request and ends, Claude untouched.
 * @param {string} project a checked project name
 * @param {number} wrapUpSeconds the wrap-up wait
 * @param {{tmux?: string}} [options] the tmux command (tests give their own socket)
 */
export const cleanStopScript = (project, wrapUpSeconds, { tmux = "tmux" } = {}) => {
  const session = directorSession(project);
  const folder = `~/director/${project}`;
  const { request, answer } = stopFiles(project);
  return [
    `trap 'rm -f ${request}; exit 1' PIPE HUP TERM`,
    `rm -f ${answer}`,
    excludeNbsFiles(project),
    `wrapped=gone`,
    `if ! ${shellInPane(session, tmux)}; then`,
    `  mkdir -p ${folder} && date -u +%Y-%m-%dT%H:%M:%SZ > ${request}`,
    // CMD-D15: typed literally, then Enter apart: an idle director wakes, a busy one queues it.
    `  ${tmux} send-keys -t ${paneOf(session)} -l '${wrapUpMessage(project)}'`,
    `  sleep 0.5`,
    `  ${tmux} send-keys -t ${paneOf(session)} Enter`,
    `  wrapped=no; start=$SECONDS`,
    // The wait ends early if the director answered, or if Claude is gone (the session closed, or a shell again).
    // At least wrapUpSeconds rounds of a second, and never past one second more of the clock (a busy VM).
    `  for second in $(seq ${wrapUpSeconds}); do`,
    `    if [ -e ${answer} ]; then wrapped=yes; break; fi`,
    `    if [ $((SECONDS - start)) -gt ${wrapUpSeconds} ]; then break; fi`,
    `    if ! ${tmux} has-session -t =${session} 2>/dev/null || ${shellInPane(session, tmux)}; then wrapped=gone; break; fi`,
    // A failed write ends it too, whatever SIGPIPE's setting (the trap alone would miss an ignored SIGPIPE).
    `    echo ${HEARTBEAT} || { rm -f ${request}; exit 1; }`,
    `    sleep 1`,
    `  done`,
    `fi`,
    // From here on Claude is stopped and its session closed, host or not (CMD-D14).
    `trap '' PIPE; trap 'rm -f ${request}' HUP TERM`,
    ...ctrlCLadder(session, DIRECTOR_EXIT_SECONDS, tmux),
    `rm -f ${request} ${answer}`,
    `echo "wrapped-up=$wrapped"`,
  ].join("\n");
};

/**
 * CMD-R15: the clean stop of the loop service, run in the VM as agent: the stop request written (the loop answers it
 * at its next step, DIR-R12), its answer awaited at most `wrapUpSeconds` or until the unit ends, then the unit
 * disabled and stopped: the loop and any session it left end (DIR-D16). Same result line as cleanStopScript; the
 * same end if the host goes away during the wait (the request removed, the director untouched).
 * @param {string} project a checked project name
 * @param {number} wrapUpSeconds the wrap-up wait
 */
export const cleanStopServiceScript = (project, wrapUpSeconds) => {
  const folder = `~/director/${project}`;
  const { request, answer } = stopFiles(project);
  return [
    `trap 'rm -f ${request}; exit 1' PIPE HUP TERM`,
    USER_BUS,
    `rm -f ${answer}`,
    excludeNbsFiles(project),
    `wrapped=gone`,
    `if ${unitRunning(project)}; then`,
    `  mkdir -p ${folder} && date -u +%Y-%m-%dT%H:%M:%SZ > ${request}`,
    `  wrapped=no; start=$SECONDS`,
    // The wait ends early if the loop answered, or if the unit ended without answering.
    `  for second in $(seq ${wrapUpSeconds}); do`,
    `    if [ -e ${answer} ]; then wrapped=yes; break; fi`,
    `    if [ $((SECONDS - start)) -gt ${wrapUpSeconds} ]; then break; fi`,
    `    if ! ${unitRunning(project)}; then if [ -e ${answer} ]; then wrapped=yes; else wrapped=gone; fi; break; fi`,
    `    echo ${HEARTBEAT} || { rm -f ${request}; exit 1; }`,
    `    sleep 1`,
    `  done`,
    `fi`,
    // From here on the director is stopped, host or not: not started again at the next boot, and ended now.
    `trap '' PIPE; trap 'rm -f ${request}' HUP TERM`,
    `systemctl --user disable --now ${directorUnit(project)} 2>/dev/null || true`,
    `rm -f ${request} ${answer}`,
    // Checked, not assumed: the unit ended and disabled, as systemd says (no answer from it: not stopped).
    `stopped=yes`,
    `after=$(systemctl --user show ${directorUnit(project)} -p ActiveState -p UnitFileState 2>/dev/null) || stopped=no`,
    `[ -n "$after" ] || stopped=no`,
    `case "$after" in *ActiveState=active*|*ActiveState=activating*|*ActiveState=deactivating*|*ActiveState=reloading*) stopped=no;; esac`,
    `case "$after" in *UnitFileState=enabled*) stopped=no;; esac`,
    `echo "service-stopped=$stopped"`,
    `echo "wrapped-up=$wrapped"`,
  ].join("\n");
};

const WRAPPED_LINE = /^wrapped-up=(yes|no|gone)$/;

/** CMD-R12: how the clean stop went, from its last result line: true, false, "gone", or null when there is none. */
export const parseWrappedUp = (stdout) => {
  const line = stdout.split("\n").map((candidate) => candidate.trim()).findLast((candidate) => WRAPPED_LINE.test(candidate));
  if (line === undefined) return null;
  const value = line.slice("wrapped-up=".length);
  return value === "gone" ? "gone" : value === "yes";
};

const STOPPED_LINE = /^service-stopped=(yes|no)$/;

/** CMD-R15: whether the service's clean stop left the unit ended and disabled: true, false, or null without the line. */
export const parseServiceStopped = (stdout) => {
  const line = stdout.split("\n").map((candidate) => candidate.trim()).findLast((candidate) => STOPPED_LINE.test(candidate));
  return line === undefined ? null : line === "service-stopped=yes";
};

/** CMD-R12: the clean stop's output as shown to the user: without the heartbeat and the result lines. */
export const stopOutputShown = (stdout) =>
  stdout
    .split("\n")
    .filter((line) => line.trim() !== HEARTBEAT && !WRAPPED_LINE.test(line.trim()) && !STOPPED_LINE.test(line.trim()))
    .join("\n");

/** CMD-R12: what nbs says after a clean stop, from parseWrappedUp's answer. */
export const wrapUpReport = (name, wrapped, { service = false } = {}) => {
  if (service) {
    if (wrapped === true) return `the director in ${name} wrapped up, then its service was stopped and disabled`;
    if (wrapped === false) return `! the director in ${name} didn't answer within ${WRAP_UP_MINUTES} min: its service was stopped anyway (its running session too); its work since its last commit stays in the VM's tree`;
    if (wrapped === "gone") return `! the director's service in ${name} wasn't running (or ended by itself before answering): it was disabled`;
    return `! nbs couldn't read whether the director in ${name} wrapped up; its service was stopped at the latest`;
  }
  if (wrapped === true) return `the director in ${name} wrapped up, then was stopped`;
  if (wrapped === false) return `! the director in ${name} didn't answer within ${WRAP_UP_MINUTES} min: it was stopped with Ctrl-C anyway; its work since its last commit stays in the VM's tree`;
  if (wrapped === "gone") return `! Claude was not running in ${name}'s director session (or ended by itself): the session was closed`;
  return `! nbs couldn't read whether the director in ${name} wrapped up; it was stopped with Ctrl-C at the latest`;
};

/** CMD-R12, CMD-R14: the director's clean stop, for nbs stop and nbs director stop alike. */
const stopDirectorAction = (project, vm) => ({
  type: "stopDirector",
  name: vmName(project.name),
  wrapUpMinutes: WRAP_UP_MINUTES,
  exitSeconds: DIRECTOR_EXIT_SECONDS,
  ...(vm.service ? { service: true, unit: directorUnit(project.name) } : {}),
  script: stopScriptFor(project.name, vm),
});

/** CMD-R15: a service stopped but still enabled (a clean stop cut off before its end) would start at the next boot. */
const disableDirectorAction = (project) => ({
  type: "disableDirector",
  name: vmName(project.name),
  unit: directorUnit(project.name),
  script: `${USER_BUS} && systemctl --user disable --now ${directorUnit(project.name)}`,
});
/** DSK-R4: a unit that gave up after repeated crashes is said plainly, at start and in the probe's facts. */
const failedUnitNote = (name, project, vm) =>
  vm.unitFailed ? [`the director's service in ${name} had stopped after repeated crashes (its restart limit): cleared and started again; see why: ssh ${name} journalctl --user -u ${directorUnit(project.name)} -n 50`] : [];
const lingeringNote = (name) => `the director's service in ${name} isn't running but is still enabled (it would start at the next boot): it is disabled`;

/** CMD-R12, CMD-R15: the clean stop the VM's director needs: the service's, or the tmux session's. */
const stopScriptFor = (project, vm) => (vm.service ? cleanStopServiceScript(project, WRAP_UP_MINUTES * 60) : cleanStopScript(project, WRAP_UP_MINUTES * 60));

// CMD-D6: one push per branch, never forced; a refused branch is reported and the others go on (no set -e).
const pushBranchesScript = (project, branches) =>
  [
    `cd ~/${project} || exit 1`,
    `refused=""`,
    ...branches.map((branch) => `git push origin "refs/heads/${branch}:refs/heads/${branch}" || refused="$refused ${branch}"`),
    // CMD-F32: one fixed line the host reads back; the names were checked before they reached this script.
    `echo "not-pushed=$refused"`,
  ].join("\n");

/**
 * CMD-F32, LOGS-D6: what nbs stop could not bring back to the host, for its closing lines. The VM is off by then, and a
 * pass copies only a running VM: the copy waits for its next start.
 */
export const stopLeftBehind = (state, name) => [
  ...(state.notPushed.length ? [`not pushed to the host (they stay in ${name}): ${state.notPushed.join(", ")}`] : []),
  ...(state.logsIncomplete
    ? [`logs not fully copied (${state.logsIncomplete}): they stay on ${name}'s disk; once it runs again (nbs start), the hourly pass copies them within the hour, or at once with: sudo systemctl start nbs-hourly.service`]
    : []),
];

/**
 * CMD-R8, second half: the VM's side of nbs stop, from its probe (pure).
 * @param {{name: string}} project
 * @param {{director: boolean, branches?: string[], unreadableBranches?: number, branch?: string, clean?: boolean, repo?: boolean}} vm
 */
export const planStopVm = (project, vm) => {
  const name = vmName(project.name);
  const { push, kept } = branchesToPush(vm.branches ?? []);
  const actions = [
    // CMD-R14, CMD-D19: a scheduled stop is cancelled first, so it never runs alongside this stop.
    ...(hasScheduledStop(vm) ? [cancelScheduledStopAction(project, vm)] : []),
    ...(vm.director ? [stopDirectorAction(project, vm)] : vm.service && vm.enabled ? [disableDirectorAction(project)] : []),
    ...(push.length ? [{ type: "pushBranches", name, branches: push, script: pushBranchesScript(project.name, push) }] : []),
    { type: "pullLogs", name, project: project.name },
    { type: "shutdownVm", name, timeoutMinutes: SHUTDOWN_WAIT_MINUTES },
  ];
  const notes = [
    ...(!vm.director && vm.service && vm.enabled ? [lingeringNote(name)] : []),
    ...(kept.length ? [`these branches stay in ${name}, the host's hook refuses their names: ${kept.join(", ")}`] : []),
    ...(vm.unreadableBranches ? [`${vm.unreadableBranches} more branch(es) in ${name} have names the host refuses (not shown: unusual characters)`] : []),
    // CMD-F36: uncommitted work stays on the VM's disk (CMD-Q2); the user is told it is there.
    ...(vm.repo && vm.clean === false ? [`uncommitted changes in ~/${project.name} (on ${vm.branch || "a detached HEAD or a branch not shown"}) stay in ${name} until the next start`] : []),
    ...(vm.stopAt ? [`the stop of the director scheduled at ${vm.stopAt} is cancelled first`] : []),
    ...(vm.stopRunning ? [`the scheduled stop of the director running now is cancelled first`] : []),
  ];
  return { ...emptyPlan(), actions, notes };
};

/**
 * CMD-R8, CMD-D9: the stop when the VM is still running after the wait: the force command is the user's to run.
 * @param {boolean} [workSaved] true when every branch was pushed and the logs pulled
 */
export const shutdownTimeoutStop = (name, timeoutMinutes, workSaved = false) =>
  `${name} is still running after ${timeoutMinutes} min of shutdown. ${workSaved ? "Its branches were pushed and its logs pulled" : "Some of its work was not brought back (listed below)"}; wait and run nbs stop again, or force it off yourself (unsaved data in the VM is lost): virsh --connect qemu:///system destroy ${name}`;

/** CMD-F32: the branches the push script could not push, from its marker line (pure). */
export const parseNotPushed = (stdout) => {
  const line = stdout.split("\n").find((candidate) => candidate.startsWith("not-pushed="));
  return line === undefined ? null : line.slice("not-pushed=".length).split(" ").filter(Boolean);
};

/**
 * CMD-R11, CMD-R12, CMD-R22: the host's side of nbs director start|stop|pause|resume (pure): the VM must be running.
 * @param {{project: object, domainState: string|null, domainError?: string}} facts
 * @param {"start"|"stop"|"pause"|"resume"|"schedule"|"cancel"} action stop --at is "schedule", stop --cancel is "cancel"
 */
export const planDirectorHost = (facts, action) => {
  const name = vmName(facts.project.name);
  if (facts.domainError) return { ...emptyPlan(), stops: [libvirtStop(name, facts.domainError)] };
  if (facts.domainState === null) return { ...emptyPlan(), stops: [`${name} doesn't exist: run nbs project init first`] };
  if (facts.domainState === "running") return { ...emptyPlan(), actions: [{ type: "waitForSsh", name, timeoutMinutes: SSH_WAIT_MINUTES }] };
  if (action === "start") return { ...emptyPlan(), stops: [`${name} is not running (${facts.domainState}): start it with nbs start ${facts.project.name}`] };
  if (action === "pause" || action === "resume") return { ...emptyPlan(), stops: [`${name} is not running (${facts.domainState}): a pause is a file in the VM, so start it first (nbs start ${facts.project.name})`] };
  // CMD-R13: a stop is scheduled in a running VM only; a VM shut off holds none (its transient timer went with it).
  if (action === "schedule") return { ...emptyPlan(), stops: [`${name} is not running (${facts.domainState}): a stop can only be scheduled in a running VM (nbs start ${facts.project.name})`] };
  if (action === "cancel" && facts.domainState === "shut off") return { ...emptyPlan(), notes: [`${name} is shut off: no scheduled stop (it ends with the VM)`] };
  if (action === "cancel") return { ...emptyPlan(), stops: [`${name} is ${facts.domainState}: bring it back to running to cancel its scheduled stop`] };
  if (facts.domainState === "shut off") return { ...emptyPlan(), notes: [`${name} is shut off, not running: no director to stop`] };
  // CMD-D13: paused, crashed…: the director may still be inside, frozen; nbs doesn't call it stopped.
  return { ...emptyPlan(), stops: [`${name} is ${facts.domainState}: bring it back to running (virsh resume, or start) to stop its director, or shut it off by hand`] };
};

/**
 * CMD-R11: the VM's side of nbs director start (pure): the director started as nbs start starts it; main untouched.
 * @param {{name: string}} project
 * @param {{repo: boolean, goals: boolean, director: boolean}} vm
 */
export const planDirectorStartVm = (project, vm) => {
  const name = vmName(project.name);
  if (vm.director) return { ...emptyPlan(), stops: [`the director is already running in ${name}: ${joinNote(name, project, vm)}`] };
  if (!vm.repo) return { ...emptyPlan(), stops: [`${name} has no checkout ~/${project.name}: run nbs project init first`] };
  if (!vm.goals) return { ...emptyPlan(), stops: [`no goals for the director: write ~/director/${project.name}/goals.md in ${name}, then run again`] };
  return { ...emptyPlan(), actions: [startDirectorAction(project, vm)], notes: [...failedUnitNote(name, project, vm), joinNote(name, project, vm), ...pausedNote(project, vm), ...scheduledNote(project, vm)] };
};

/**
 * CMD-R12: the VM's side of nbs director stop (pure): the clean stop, or nothing to do.
 * @param {{name: string}} project
 * @param {{director: boolean}} vm
 */
export const planDirectorStopVm = (project, vm) => {
  const name = vmName(project.name);
  if (!vm.director && vm.service && vm.enabled) return { ...emptyPlan(), actions: [disableDirectorAction(project)], notes: [lingeringNote(name), ...scheduledNote(project, vm)] };
  if (!vm.director) return { ...emptyPlan(), notes: [`no director running in ${name}: nothing to stop`, ...scheduledNote(project, vm)] };
  return {
    ...emptyPlan(),
    // CMD-D19: a scheduled stop under way is ended first, never alongside this one; a pending one stays (noted).
    actions: [...(vm.stopRunning ? [cancelScheduledStopAction(project, vm)] : []), stopDirectorAction(project, vm)],
    notes: [stopNote(vm), ...scheduledNote(project, vm)],
  };
};

/** CMD-R12, CMD-R15: what the clean stop does, said before it runs. */
const stopNote = (vm) =>
  vm.service
    ? `the director is asked to wrap up and given at most ${WRAP_UP_MINUTES} min; then its service is stopped and disabled`
    : `the director is asked to wrap up and given at most ${WRAP_UP_MINUTES} min; then Claude is ended with Ctrl-C and its session closed`;

/** ROL-R18: a pause, said by every start, which leaves it as it is. */
const pausedNote = (project, vm) =>
  vm.pausedAt ? [`the director in ${vmName(project.name)} is paused since ${vm.pausedAt}: it starts nothing new until nbs director resume ${project.name}`] : [];

const noDirectorRunning = (name) => `no director running in ${name}`;

/**
 * ROL-R18, CMD-R22: the VM's side of nbs director pause (pure): the request written, its first date kept. Refused for a loop
 * that would ignore it.
 * @param {{name: string}} project
 * @param {{repo: boolean, director: boolean, pausedAt?: string, pauseKnown?: boolean}} vm
 */
export const planDirectorPauseVm = (project, vm) => {
  const name = vmName(project.name);
  if (!vm.repo) return { ...emptyPlan(), stops: [`${name} has no checkout ~/${project.name}: run nbs project init first`] };
  if (!vm.pauseKnown) return { ...emptyPlan(), stops: [`the director's files in ${name} are older than this command, and would ignore a pause: bring them with node ops/provision-vm.mjs ${project.name} (with the director stopped: nbs director stop ${project.name})`] };
  const resume = `start again with nbs director resume ${project.name}`;
  if (vm.pausedAt) return { ...emptyPlan(), notes: [`the director in ${name} is already paused since ${vm.pausedAt}: nothing to do; ${resume}`] };
  const request = pauseFile(project.name);
  return {
    ...emptyPlan(),
    actions: [{ type: "pauseDirector", name, script: ["set -e", `mkdir -p ~/director/${project.name}`, excludeNbsFiles(project.name), `[ -e ${request} ] || : > ${request}`].join("\n") }],
    notes: [
      vm.director ? "what runs (a session, its check) ends and is delivered; then nothing new starts, and only the branches merged on main are recorded" : `${noDirectorRunning(name)}: it will be paused when it starts`,
      resume,
    ],
  };
};

/**
 * ROL-R18, CMD-R22: the VM's side of nbs director resume (pure): the request removed, whatever the age of the VM's loop.
 * @param {{name: string}} project
 * @param {{director: boolean, pausedAt?: string}} vm
 */
export const planDirectorResumeVm = (project, vm) => {
  const name = vmName(project.name);
  if (!vm.pausedAt) return { ...emptyPlan(), notes: [`the director in ${name} is not paused: nothing to do`] };
  return {
    ...emptyPlan(),
    actions: [{ type: "resumeDirector", name, pausedAt: vm.pausedAt, script: `rm -f ${pauseFile(project.name)}` }],
    notes: [vm.director ? "work starts again at the director's next step, within a minute or so" : `${noDirectorRunning(name)}: start it with nbs director start ${project.name}`],
  };
};

/** CMD-R13: the scheduled stop's systemd unit in the VM (a .timer and its .service). */
export const scheduledStopUnit = (project) => `nbs-director-stop-${project}`;

const scheduledStopFolder = "~/.local/share/nbs";

/** CMD-R13: the clean stop the timer runs, written in the VM (systemd would expand $ and % in a command line). */
export const scheduledStopFile = (project) => `${scheduledStopFolder}/director-stop-${project}.sh`;

/** CMD-R13: the pending scheduled stop, shown by every command that reads the VM. */
const scheduledNote = (project, vm) => [
  ...(vm.stopAt ? [`a stop of the director is scheduled in ${vmName(project.name)} at ${vm.stopAt}; it stays, and stops a director running then (cancel it: nbs director stop ${project.name} --cancel)`] : []),
  ...(vm.stopRunning ? [`a scheduled stop of the director is running now in ${vmName(project.name)} (cancel it: nbs director stop ${project.name} --cancel)`] : []),
];

/** A scheduled stop pending or under way. */
const hasScheduledStop = (vm) => Boolean(vm.stopAt || vm.stopRunning);

// The states of a service that is running (or starting, or ending): a scheduled stop under way.
const RUNNING_STATES = "active|activating|deactivating|reloading";

// The timer gone, a failed run's record cleared; never an error when there is none (`project` is a name). With
// `running`, a stop already under way is ended too (its trap removes the request).
const unscheduleLines = (project, { running = false } = {}) => {
  const unit = scheduledStopUnit(project);
  return [
    `sudo -n systemctl stop ${unit}.timer${running ? ` ${unit}.service` : ""} 2>/dev/null || true`,
    `sudo -n systemctl reset-failed ${unit}.timer ${unit}.service 2>/dev/null || true`,
  ];
};

// CMD-R13, CMD-D19: nothing changes until the time is checked by systemd (a time that never comes or repeats refused), tmux
// is found and no scheduled stop is under way; the new script is written before the old timer goes, so a failure
// leaves the old schedule standing; the timer gets the login shell's PATH (the director's tmux). `at` passed the
// host's STOP_TIME check.
const scheduleStopScript = (project, at, stopScript, { service = false } = {}) => {
  const unit = scheduledStopUnit(project);
  const folder = scheduledStopFolder;
  return [
    "set -e",
    `t=; trap 'rm -f "$t"' EXIT`,
    // TZ unset: the time printed is the one PID 1 uses. Options after the time keep its argument first.
    `c=$(env -u TZ systemd-analyze calendar '${at}' --iterations=2 2>&1) || { echo "systemd refuses the time '${at}': $c" >&2; exit 1; }`,
    // A valid time already past never elapses: systemd would make a timer that never fires.
    `if printf '%s\\n' "$c" | grep -q 'Next elapse: never'; then echo "the time '${at}' never comes (systemd: Next elapse: never)" >&2; exit 1; fi`,
    `next=$(printf '%s\\n' "$c" | sed -n 's/^ *Next elapse: //p' | head -n 1)`,
    // "Iteration #2:" ("Iter. #2:" in older systemd): a second elapse.
    `again=$(printf '%s\\n' "$c" | sed -n 's/^ *Iter[a-z.]* #2: //p' | head -n 1)`,
    // CMD-D19 (by: user, 2026-12-08): a time with a second elapse repeats; refused, with the next elapse as a one-time
    // time: its UTC form when systemd prints one (a zone shown as an offset such as +03 is not a time systemd reads back).
    `once=$(printf '%s\\n' "$c" | sed -n 's/^ *(in UTC): //p' | head -n 1); [ -n "$once" ] || once=$next`,
    `if [ -n "$again" ]; then echo "the time '${at}' repeats (next at $next, then $again, and so on): a scheduled stop happens once; give a date and a time, e.g. --at '\${once#* }'" >&2; exit 1; fi`,
    ...(service ? [] : [`command -v tmux >/dev/null || { echo "no tmux on agent's PATH: a scheduled stop could not reach the director" >&2; exit 1; }`]),
    `case "$(systemctl show ${unit}.service -p ActiveState --value 2>/dev/null)" in ${RUNNING_STATES}) echo "a scheduled stop of the director is running now: wait for it (at most ${WRAP_UP_MINUTES + 1} min) or cancel it with --cancel" >&2; exit 1;; esac`,
    `mkdir -p ${folder}`,
    `t=$(mktemp ${folder}/.director-stop.XXXXXX)`,
    `printf %s ${Buffer.from(stopScript).toString("base64")} | base64 -d > "$t"`,
    `chmod 700 "$t"`,
    `mv -fT "$t" ${scheduledStopFile(project)}`,
    ...unscheduleLines(project),
    `sudo -n systemd-run --uid=${AGENT} --unit=${unit} --on-calendar='${at}' --setenv=PATH="$PATH" --timer-property=AccuracySec=1s --description='nbs: the clean stop of the director of ${project}' /bin/bash "${scheduledStopFile(project).replace(/^~/, "$HOME")}" || { echo "systemd-run failed: no stop is scheduled now (an earlier one was removed)" >&2; exit 1; }`,
    `echo "scheduled for: $next"`,
  ].join("\n");
};

const cancelScheduledStopAction = (project, vm) => ({
  type: "cancelScheduledStop",
  name: vmName(project.name),
  stopAt: vm.stopAt,
  running: Boolean(vm.stopRunning),
  script: [...unscheduleLines(project.name, { running: true }), `rm -f ${scheduledStopFile(project.name)}`].join("\n"),
});

/**
 * CMD-R13: the VM's side of nbs director stop --at (pure): the clean stop scheduled, replacing one already there.
 * @param {{name: string}} project
 * @param {{director: boolean, stopAt?: string}} vm
 * @param {string} at a time that passed the host's check (nbs-plan.mjs)
 */
export const planDirectorStopAtVm = (project, vm, at) => {
  const name = vmName(project.name);
  const stopScript = stopScriptFor(project.name, vm);
  if (vm.stopRunning) return { ...emptyPlan(), stops: [`a scheduled stop of the director is running now in ${name}: wait for it (at most ${WRAP_UP_MINUTES + 1} min) or cancel it with nbs director stop ${project.name} --cancel`] };
  return {
    ...emptyPlan(),
    actions: [{ type: "scheduleStop", name, at, unit: scheduledStopUnit(project.name), scriptPath: scheduledStopFile(project.name), stopScript, script: scheduleStopScript(project.name, at, stopScript, { service: Boolean(vm.service) }) }],
    notes: [
      ...(vm.stopAt ? [`it replaces the one at ${vm.stopAt}`] : []),
      ...(vm.director ? [] : [`no director running in ${name} now: the stop will find none if it isn't started by then`]),
      `the clean stop (asked to wrap up, at most ${WRAP_UP_MINUTES} min, then ${vm.service ? "its service stopped and disabled" : "Ctrl-C"}) runs in ${name} at ${at}; see it with nbs director stop ${project.name} --dry-run, cancel it with nbs director stop ${project.name} --cancel`,
    ],
  };
};

/**
 * CMD-R13: the VM's side of nbs director stop --cancel (pure).
 * @param {{name: string}} project
 * @param {{stopAt?: string, stopRunning?: boolean}} vm
 */
export const planDirectorCancelVm = (project, vm) => {
  if (!hasScheduledStop(vm)) return { ...emptyPlan(), notes: [`no scheduled stop in ${vmName(project.name)}: nothing to cancel`] };
  return { ...emptyPlan(), actions: [cancelScheduledStopAction(project, vm)] };
};

