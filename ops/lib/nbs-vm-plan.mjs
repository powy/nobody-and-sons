// Pure core of nbs start and nbs stop (spec docs/specs/CMD-user-commands.md, CMD-R7, CMD-R8, CMD-R10): from the
// VM's state, observed by ops/nbs.mjs, the plan that starts or stops the work on a project.
// A plan is {stops, actions, notes} (ops/lib/plan.mjs); the scripts that run in the VM are plain bash, run as agent.
import { refusal } from "../hooks/pre-receive.mjs";
import { emptyPlan } from "./plan.mjs";
import { vmName } from "./vm-content.mjs";

/** CMD-D8: room the host keeps for itself over the VM's memory. */
export const MEMORY_MARGIN_MIB = 512;
/** CMD-R7: how long nbs start waits for the VM to answer over SSH. */
const SSH_WAIT_MINUTES = 5;

/** The director's tmux session in the VM, the same as nbs-director's (VM-D8). */
export const directorSession = (project) => `director-${project}`;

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
  if (facts.domainError) return { ...emptyPlan(), stops: [`cannot ask libvirt about ${name}: ${facts.domainError} (is your user in group libvirt? log in again after install-host added you)`] };
  if (facts.domainState === null) return { ...emptyPlan(), stops: [`${name} doesn't exist: run nbs project init first`] };
  if (facts.domainState === "running") return { ...emptyPlan(), actions: [wait] };
  if (facts.domainState !== "shut off") return { ...emptyPlan(), stops: [`${name} is ${facts.domainState}: bring it back to running or shut off by hand (virsh)`] };
  const stop = memoryStop(facts);
  return stop ? { ...emptyPlan(), stops: [stop] } : { ...emptyPlan(), actions: [{ type: "startVm", name }, wait] };
};

const PROBE_KEYS = ["repo", "goals", "director", "branch", "clean"];
const YES_NO = ["repo", "goals", "director", "clean"];
const BRANCH_VALUE = /^[A-Za-z0-9._\/-]{0,200}$/;

/**
 * CMD-R10: the read-only script nbs runs in the VM (as agent) to read its state: key=value lines.
 * @param {string} project a checked project name
 */
export const vmProbeScript = (project) =>
  [
    `cd ~ || exit 1`,
    `yes_no() { if "$@" >/dev/null 2>&1; then echo yes; else echo no; fi; }`,
    `echo "repo=$(yes_no test -d ${project}/.git)"`,
    `echo "goals=$(yes_no test -f director/${project}/goals.md)"`,
    `echo "director=$(yes_no tmux has-session -t =${directorSession(project)})"`,
    `echo "branch=$(git -C ${project} symbolic-ref --short -q HEAD 2>/dev/null)"`,
    // CMD-F19: untracked files don't block a fast-forward (merge --ff-only refuses to overwrite one anyway).
    `echo "branches=$(git -C ${project} for-each-ref --format='%(refname:short)' refs/heads/ 2>/dev/null | tr '\\n' ' ')"`,
    `echo "clean=$(if [ -z "$(git -C ${project} status --porcelain --untracked-files=no 2>/dev/null)" ]; then echo yes; else echo no; fi)"`,
  ].join("\n");

/**
 * The VM's answer to vmProbeScript, read into facts.
 * @returns {{ok: true, value: {repo: boolean, goals: boolean, director: boolean, branch: string, clean: boolean}} | {ok: false, error: string}}
 */
export const parseVmProbe = (text) => {
  const fields = Object.fromEntries(
    text
      .split("\n")
      .map((line) => /^([a-z]+)=(.*)$/.exec(line.trim()))
      .filter(Boolean)
      .map(([, key, value]) => [key, value]),
  );
  const missing = PROBE_KEYS.filter((key) => !(key in fields));
  if (missing.length) return { ok: false, error: `the VM's answer lacks ${missing.join(", ")}` };
  const notYesNo = YES_NO.filter((key) => !["yes", "no"].includes(fields[key]));
  if (notYesNo.length) return { ok: false, error: `the VM's answer has unexpected values for ${notYesNo.join(", ")}` };
  // VM-D16: a value from the VM is accepted only as a short, plain branch name.
  if (!BRANCH_VALUE.test(fields.branch)) return { ok: false, error: "the VM's answer has an unexpected branch name" };
  // CMD-R8: the local branches, optional (nbs start doesn't need them); each a plain ref name (VM-D16).
  const branches = "branches" in fields ? fields.branches.split(" ").filter(Boolean) : undefined;
  if (branches?.some((name) => !BRANCH_VALUE.test(name))) return { ok: false, error: "the VM's answer has an unexpected branch name" };
  const { branches: _listed, ...rest } = fields;
  return { ok: true, value: { ...rest, ...Object.fromEntries(YES_NO.map((key) => [key, fields[key] === "yes"])), ...(branches ? { branches } : {}) } };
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
 * CMD-R7, second half: the VM's side of nbs start, from its probe (pure).
 * @param {{name: string}} project
 * @param {{repo: boolean, goals: boolean, director: boolean, branch: string, clean: boolean}} vm
 */
export const planStartVm = (project, vm) => {
  const name = vmName(project.name);
  if (!vm.repo) return { ...emptyPlan(), stops: [`${name} has no checkout ~/${project.name}: run nbs project init first`] };
  const update = { type: "updateMain", name, script: updateMainScript(project.name, vm) };
  const dirtyNote = vm.branch === "main" && !vm.clean ? [`main is checked out with uncommitted changes in ${name}: it was fetched, not fast-forwarded`] : [];
  const join = `join the director: ssh -t ${name} nbs-director (detach with Ctrl-b d)`;
  if (vm.director) return { ...emptyPlan(), actions: [update], notes: [...dirtyNote, `the director is already running in ${name}`, join] };
  if (!vm.goals) {
    return { ...emptyPlan(), stops: [`no goals for the director: write ~/director/${project.name}/goals.md in ${name}, then run again`] };
  }
  const session = directorSession(project.name);
  // VM-D8: the same session as nbs-director, typed into an interactive shell so the dotfiles put claude on the PATH.
  const start = {
    type: "startDirector",
    name,
    script: `tmux new-session -d -s ${session} -c ~/${project.name} && tmux send-keys -t ${session} "claude '/loop /director'" Enter`,
  };
  return { ...emptyPlan(), actions: [update, start], notes: [...dirtyNote, join] };
};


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
  if (facts.domainError) return { ...emptyPlan(), stops: [`cannot ask libvirt about ${name}: ${facts.domainError} (is your user in group libvirt?)`] };
  if (facts.domainState === null) return { ...emptyPlan(), stops: [`${name} doesn't exist: run nbs project init first`] };
  if (facts.domainState === "shut off") return { ...emptyPlan(), notes: [`${name} is shut off, not running: nothing to stop`] };
  // CMD-D13: paused, crashed…: work may still be inside, so nbs doesn't call it stopped.
  if (facts.domainState !== "running") return { ...emptyPlan(), stops: [`${name} is ${facts.domainState}: bring it back to running (virsh resume, or start) to stop it with its work, or shut it off by hand`] };
  return { ...emptyPlan(), actions: [{ type: "waitForSsh", name, timeoutMinutes: SSH_WAIT_MINUTES }] };
};

// CMD-D5: Claude Code exits on two Ctrl-C; the session is closed once it has, or after the wait anyway.
// The pane's command is a shell again once Claude has exited.
const stopDirectorScript = (session) =>
  [
    `tmux send-keys -t =${session} C-c`,
    `sleep 1`,
    `tmux send-keys -t =${session} C-c`,
    `for _ in $(seq ${DIRECTOR_EXIT_SECONDS}); do`,
    `  case "$(tmux display-message -p -t =${session} '#{pane_current_command}' 2>/dev/null)" in bash|zsh|sh|fish|dash|"") break;; esac`,
    `  sleep 1`,
    `done`,
    `tmux kill-session -t =${session} 2>/dev/null || true`,
  ].join("\n");

// CMD-D6: one push per branch, never forced; a refused branch is reported and the others go on (no set -e).
const pushBranchesScript = (project, branches) =>
  [
    `cd ~/${project} || exit 1`,
    `refused=""`,
    ...branches.map((branch) => `git push origin "refs/heads/${branch}:refs/heads/${branch}" || refused="$refused ${branch}"`),
    `if [ -n "$refused" ]; then echo "refused by the host:$refused" >&2; fi`,
  ].join("\n");

/**
 * CMD-R8, second half: the VM's side of nbs stop, from its probe (pure).
 * @param {{name: string}} project
 * @param {{director: boolean, branches: string[]}} vm
 */
export const planStopVm = (project, vm) => {
  const name = vmName(project.name);
  const { push, kept } = branchesToPush(vm.branches ?? []);
  const actions = [
    ...(vm.director ? [{ type: "stopDirector", name, script: stopDirectorScript(directorSession(project.name)) }] : []),
    ...(push.length ? [{ type: "pushBranches", name, script: pushBranchesScript(project.name, push) }] : []),
    { type: "pullLogs", name, project: project.name },
    { type: "shutdownVm", name, timeoutMinutes: SHUTDOWN_WAIT_MINUTES },
  ];
  const notes = kept.length ? [`these branches stay in ${name}, the host's hook refuses their names: ${kept.join(", ")}`] : [];
  return { ...emptyPlan(), actions, notes };
};

/** CMD-R8, CMD-D9: the stop when the VM is still running after the wait: the force command is the user's to run. */
export const shutdownTimeoutStop = (name, timeoutMinutes) =>
  `${name} is still running after ${timeoutMinutes} min of shutdown. Its work was pushed and its logs pulled; wait and run nbs stop again, or force it off yourself (unsaved data in the VM is lost): virsh --connect qemu:///system destroy ${name}`;
