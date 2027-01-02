#!/usr/bin/env node
// nbs: the user's commands (spec docs/specs/CMD-user-commands.md, ADR-0011). Each command runs the scripts of ops/
// in order, as they are, printing each one; the steps that need root go through sudo. Safe to run again: the scripts
// skip what is done, so a run after a stop goes on from there.
//
// Usage: node ops/nbs.mjs <command> [--host <name>] [--dry-run]   (node ops/nbs.mjs --help)
import { spawnSync } from "node:child_process";
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readSync, writeSync } from "node:fs";
import { join } from "node:path";
import { lockHeldBy, releaseLock, takeLock } from "./lib/pool-lock.mjs";
import { homedir, hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { ENGINE_LINK, FACTORY, NODE_BIN, oldLayoutNote, userStatePaths, usesWorkspaces, workspacePaths } from "./lib/layout.mjs";
import { userStateRefusal } from "./lib/user-state.mjs";
import { reviewsRename } from "./lib/user-state-move.ts";
import { lockPool } from "./lib/image-pool.mjs";
import { planProjectRemove, recheckResult, runRemoveActions } from "./lib/project-remove-plan.mjs";
import { applyRemoveAction, observeRemove } from "./lib/project-remove.mjs";
import { hasMainRef } from "./lib/add-project-plan.mjs";
import { USAGE, baseImageDecision, declaredProject, mainDecision, factorySteps, oldNameNote, parseCommandLine, projectFor, projectSteps, rootRefusal, warnsAboutDisks } from "./lib/nbs-plan.mjs";
import { findCommandRun } from "./lib/command-run.ts";
import { runSteps } from "./lib/nbs-run.mjs";
import { shellLine, stepInvocation } from "./lib/nbs-steps.mjs";
import { observeBaseImage, observeDomain, observeHost, probeVm, runInVm, shutDownVm, startVm, vmAccess, waitForSsh } from "./lib/nbs-vm.mjs";
import {
  parseNotPushed,
  parseServiceStopped,
  parseWrappedUp,
  planDirectorCancelVm,
  planDirectorHost,
  planDirectorStartVm,
  planDirectorStopAtVm,
  planDirectorStopVm,
  planStartHost,
  planStartVm,
  planStopHost,
  planStopVm,
  shutdownTimeoutStop,
  stopOutputShown,
  wrapUpReport,
  stopLeftBehind,
} from "./lib/nbs-vm-plan.mjs";
import { HOURLY_SERVICE, HOURLY_TIMER, hourlyNowCommands, hourlyNowFailure, hourlyNowRefusal } from "./lib/hourly-units.mjs";
import { describeAction, formatPlan } from "./lib/plan.mjs";
import { applyPlan, readAccounts, readPlainFile } from "./lib/host.mjs";
import { COMMAND_LIMIT_MS, runLimited } from "./lib/limited-run.ts";
import { runPr } from "./lib/pr-io.mjs";
import { printable } from "./lib/pr-plan.mjs";
import { runApprove } from "./lib/pr-approve-io.ts";
import { runBatch } from "./lib/pr-batch-io.mjs";
import { runCheck } from "./lib/pr-check-io.ts";
import { runPrepare, runPrepareRetitle } from "./lib/pr-prepare-io.ts";
import { runReady } from "./lib/pr-ready-io.ts";
import { runRetitle } from "./lib/pr-retitle-io.ts";
import { prepareReview, pushReview } from "./lib/review-io.mjs";
import { runApproveSpec } from "./lib/approve-spec-io.ts";
import { NO_TERMINAL } from "./lib/approve-spec-plan.ts";
import { runDirectorSend } from "./lib/director-send-io.ts";
import { runProveBuilders } from "./lib/prove-builders-io.ts";
import { PREPARE_BUSY, PREPARE_LOCK, afterPass, oldReportsRefusal, copyPlan, dryRunCopyLine, prepareExitCode, preparingMessage, summaryLine } from "./lib/prepare-review.ts";
import { reviewProjects } from "./lib/review-report-plan.mjs";
import { approved, terminalRefusal } from "./lib/pr-batch-plan.mjs";
import { listBranches } from "./lib/pr-merged-io.mjs";
import { runSync } from "./lib/pr-sync-io.mjs";
import { bundleWords, takeWords } from "./lib/pr-sync-plan.mjs";
import { vmName } from "./lib/vm-content.mjs";
import { readDisksRecord, serveUi } from "./lib/ui-server.mjs";
import { readDirectorFiles } from "./lib/director-files-tree.mjs";
import { projectDiskWarnings, warnAboutDisks } from "./lib/disk-warning.mjs";

const repoDir = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const say = (line) => console.log(line);
const complain = (line) => console.error(line);

// CMD-R3: the factory's Node once install-host has put it in place, read when each step is prepared.
const factoryNode = () => (existsSync(NODE_BIN) ? NODE_BIN : null);

// CMD-R7, CMD-R10: nbs start. The host's side is planned first; the VM's side once it answers over SSH.
const START_FAILURE_HINT = "Nothing is undone. Fix the cause and run nbs start again: what is done is skipped.";

const showVmOutput = ({ stdout, stderr }) => {
  for (const text of [stdout, stderr]) if (text.trim()) say(text.trimEnd().replace(/^/gm, "    "));
};

// Runs a VM action's script, shows its output, and throws `what` on failure.
const runVmScript = (access, action, what) => {
  const result = runInVm(access, action.script);
  showVmOutput(result);
  if (!result.ok) throw new Error(`${what} in ${action.name}: ${result.error}`);
  return undefined;
};

// CMD-R7: waits until the VM answers over SSH; `state.access` is how to reach it from then on.
const connectVm = async (config, project, state, action) => {
  const access = await waitForSsh(config, project, action.timeoutMinutes);
  if (access.error) throw new Error(access.error);
  state.access = access;
  return undefined;
};

// CMD-R7, CMD-R11: the director started in its tmux session (VM-D8).
const startDirector = (access, action) => runVmScript(access, action, "the director did not start");

// Applies one action of nbs start (CMD-R7). `state.access` is how to reach the VM, set once it answers.
const applyStartAction = (config, project, state) => async (action) => {
  switch (action.type) {
    case "startVm":
      return startVm(action.name);
    case "waitForSsh":
      return connectVm(config, project, state, action);
    case "updateMain": {
      const result = runInVm(state.access, action.script);
      showVmOutput(result);
      // CMD-D12: a main that can't be fast-forwarded leaves the director on the main it has; the start goes on.
      if (!result.ok) say(`  ! main was not updated in ${action.name}: ${result.error}; the director starts on the main it has`);
      return undefined;
    }
    case "startDirector":
      return startDirector(state.access, action);
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

// CMD-R12, CMD-R14: the director's clean stop, for nbs stop and nbs director stop. SSH waits for the wrap-up, the
// Ctrl-C ladder and 3 minutes more (the login shell, a busy VM). The script's own last line says how it went. Ctrl-C
// here ends the script in the VM too (its heartbeat fails): Claude is left running, the request removed.
const STOP_SSH_MARGIN_SECONDS = 180;
const stopDirector = (access, action) => {
  const result = runInVm(access, action.script, { timeoutMs: (action.wrapUpMinutes * 60 + action.exitSeconds + STOP_SSH_MARGIN_SECONDS) * 1000 });
  showVmOutput({ stdout: stopOutputShown(result.stdout), stderr: result.stderr });
  if (!result.ok) throw new Error(`the director could not be stopped in ${action.name}: ${result.error}`);
  say(`  ${wrapUpReport(action.name, parseWrappedUp(result.stdout), { service: Boolean(action.service) })}`);
  // CMD-R15: the service's end is checked in the VM, never assumed.
  if (action.service && parseServiceStopped(result.stdout) !== true) say(`  ! the director's service in ${action.name} may still run, or start at the next boot: check it with ssh ${action.name} systemctl --user status ${action.unit}`);
  return undefined;
};

// CMD-R15: a service stopped but still enabled, disabled; a failure is said (the next stop tries again).
const disableDirector = (access, action) => {
  const result = runInVm(access, action.script);
  showVmOutput(result);
  say(result.ok ? `  the director's service in ${action.name} is disabled` : `  ! the director's service in ${action.name} could not be disabled (${result.error}): it may start at the next boot`);
  return undefined;
};

// CMD-R8, CMD-R10: nbs stop. Each step needs the one before: the director stops before its branches are read and
// pushed, and the VM shuts down only after its work and logs were brought back, or the user was told what wasn't.
const STOP_FAILURE_HINT = "Fix the cause and run nbs stop again: what is done is skipped.";

/**
 * LOGS-D6: the logs copied now by the hourly pass (one mechanism, two triggers): started, and started again after a
 * pass that was running. The first failure ends it, with its reason; null when every pass ended well.
 */
/** LOGS-D6: what the refusal reads: the installed engine's projects and the timer's state, read once per run. */
const installedEngine = (hostName) => {
  const installed = loadConfig(`${ENGINE_LINK}/config/`, hostName);
  const timer = spawnSync("systemctl", ["is-enabled", HOURLY_TIMER], { encoding: "utf8" });
  return { projects: installed.ok ? installed.config.projects.map(({ name }) => name) : null, timerState: timer.stdout ?? "" };
};
const hourlyNowRefusalHere = (project, hostName) => hourlyNowRefusal(project, installedEngine(hostName));
/** LOGS-D6: the pass started (again after one that was running) and waited for; the first failure's reason, or null. */
const startHourlyNow = () => {
  const state = spawnSync("systemctl", ["is-active", HOURLY_SERVICE], { encoding: "utf8" });
  const since = new Date().toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
  for (const words of hourlyNowCommands(state.error ? "" : state.stdout, { interactive: Boolean(process.stdin.isTTY) })) {
    say(`+ ${shellLine(words)}`);
    const result = spawnSync(words[0], words.slice(1), { stdio: "inherit" });
    if (result.status !== 0) return hourlyNowFailure(words, result.status, since);
  }
  return null;
};
const runHourlyNow = (project, hostName) => hourlyNowRefusalHere(project, hostName) ?? startHourlyNow();
const listLines = (lines) => lines.map((line) => `  - ${line}`).join("\n");

// Applies one action of nbs stop (CMD-R8). `state` carries the VM's access and what could not be brought back.
const applyStopAction = (config, project, state, hostName) => async (action) => {
  switch (action.type) {
    case "waitForSsh":
      return connectVm(config, project, state, action);
    case "stopDirector":
      return stopDirector(state.access, action);
    case "disableDirector":
      return disableDirector(state.access, action);
    case "cancelScheduledStop": {
      // CMD-R14: a transient timer goes with the shutdown anyway, so a failure here is said, never a stop.
      const result = runInVm(state.access, action.script);
      showVmOutput(result);
      if (!result.ok) say(`  ! the scheduled stop in ${action.name} could not be cancelled (${result.error}); the shutdown removes it`);
      return undefined;
    }
    case "pushBranches": {
      // CMD-D6, CMD-F32: a branch that can't be pushed is collected and named at the end; the stop goes on.
      const result = runInVm(state.access, action.script);
      showVmOutput(result);
      const notPushed = result.ok ? parseNotPushed(result.stdout) : null;
      state.notPushed.push(...(notPushed ?? action.branches));
      return undefined;
    }
    case "pullLogs": {
      // CMD-F33: the logs stay on the VM's disk, so a partial or failed copy is reported and the shutdown goes on.
      const failure = runHourlyNow(project.name, hostName);
      if (failure) state.logsIncomplete = failure;
      return undefined;
    }
    case "shutdownVm": {
      const left = stopLeftBehind(state, action.name);
      if (!(await shutDownVm(action.name, action.timeoutMinutes))) {
        const stop = shutdownTimeoutStop(action.name, action.timeoutMinutes, !left.length);
        throw new Error(left.length ? `${stop}\nNot brought back:\n${listLines(left)}` : stop);
      }
      return undefined;
    }
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

// The VM's side of nbs stop: a director still running is stopped first, then the VM is read again, so the branches
// pushed are those it left (CMD-F34).
const stopInVm = async (project, state, apply) => {
  const name = vmName(project.name);
  const probe = probeVm(state.access, project.name);
  if (!probe.ok) return failVm(`cannot read ${name}'s state over SSH: ${probe.error}`, STOP_FAILURE_HINT);
  const firstPlan = planStopVm(project, probe.value);
  // CMD-R14, CMD-D19: a scheduled stop is cancelled before the director's clean stop, never alongside it.
  const director = firstPlan.actions.filter((action) => ["cancelScheduledStop", "stopDirector"].includes(action.type));
  if (director.length) {
    say("");
    if (!(await applyPlan(director, apply, STOP_FAILURE_HINT))) return 1;
  }
  const after = director.length ? probeVm(state.access, project.name) : probe;
  if (!after.ok) return failVm(`cannot read ${name}'s state over SSH: ${after.error}`, STOP_FAILURE_HINT);
  const plan = planStopVm(project, { ...after.value, director: false, stopAt: "", stopRunning: false });
  say(`\n${formatPlan(`In ${name}:`, plan)}\n`);
  if (!(await applyPlan(plan.actions, apply, STOP_FAILURE_HINT))) return 1;
  const left = stopLeftBehind(state, name);
  if (!left.length) {
    say("\nDone.");
    return 0;
  }
  say(`\nDone, but:\n${listLines(left)}`);
  return 1;
};

const stopWork = async (config, project, { dryRun, hostName }) => {
  const name = vmName(project.name);
  const hostPlan = planStopHost({ project, ...observeDomain(name) });
  say(formatPlan(`nbs stop ${project.name}: host ${hostName}${dryRun ? " (dry run: nothing is changed)" : ""}`, hostPlan));
  if (hostPlan.stops.length) return 1;
  if (!hostPlan.actions.length) return 0;
  const state = { access: null, notPushed: [], logsIncomplete: null };
  const apply = applyStopAction(config, project, state, hostName);
  if (!dryRun) {
    say("");
    if (!(await applyPlan(hostPlan.actions, apply, STOP_FAILURE_HINT))) return 1;
    return stopInVm(project, state, apply);
  }
  state.access = vmAccess(config, project);
  if (state.access.error) return failVm(`cannot reach ${name}: ${state.access.error}`, STOP_FAILURE_HINT);
  const probe = probeVm(state.access, project.name);
  if (!probe.ok) return failVm(`cannot read ${name}'s state over SSH: ${probe.error}`, STOP_FAILURE_HINT);
  say(`\n${formatPlan(`In ${name}:`, planStopVm(project, probe.value))}`);
  if (probe.value.director) say("\nThe branches pushed are read again once the director has stopped.");
  return 0;
};

// CMD-R11, CMD-R12: nbs director start|stop, in a running VM. The host's side first, then the VM's from its probe.
const DIRECTOR_FAILURE_HINT = "Fix the cause and run the command again.";

const applyDirectorAction = (config, project, state) => async (action) => {
  switch (action.type) {
    case "waitForSsh":
      return connectVm(config, project, state, action);
    case "startDirector":
      return startDirector(state.access, action);
    case "stopDirector":
      return stopDirector(state.access, action);
    case "disableDirector":
      return disableDirector(state.access, action);
    case "scheduleStop":
      return runVmScript(state.access, action, "the stop could not be scheduled");
    case "cancelScheduledStop":
      return runVmScript(state.access, action, "the scheduled stop could not be cancelled");
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

// CMD-R13: what nbs director does in the VM: start, stop now, schedule the stop (--at) or cancel it (--cancel).
const DIRECTOR_VM_PLANS = {
  start: (project, vm) => planDirectorStartVm(project, vm),
  stop: (project, vm) => planDirectorStopVm(project, vm),
  schedule: (project, vm, stopAt) => planDirectorStopAtVm(project, vm, stopAt),
  cancel: (project, vm) => planDirectorCancelVm(project, vm),
};
const directorKind = ({ action, stopAt, cancel }) => {
  if (stopAt) return "schedule";
  if (cancel) return "cancel";
  return action;
};
const DIRECTOR_OPTIONS = { start: "", stop: "", schedule: " --at '%s'", cancel: " --cancel" };

const directorWork = async (config, project, { action, stopAt, cancel, dryRun, hostName }) => {
  const name = vmName(project.name);
  const kind = directorKind({ action, stopAt, cancel });
  const hostPlan = planDirectorHost({ project, ...observeDomain(name) }, kind);
  const what = DIRECTOR_OPTIONS[kind].replace("%s", stopAt);
  say(formatPlan(`nbs director ${action} ${project.name}${what}: host ${hostName}${dryRun ? " (dry run: nothing is changed)" : ""}`, hostPlan));
  if (hostPlan.stops.length) return 1;
  if (!hostPlan.actions.length) return 0;
  const state = { access: null };
  const apply = applyDirectorAction(config, project, state);
  if (dryRun) {
    state.access = vmAccess(config, project);
    if (state.access.error) return failVm(`cannot reach ${name}: ${state.access.error}`, DIRECTOR_FAILURE_HINT);
  } else {
    say("");
    if (!(await applyPlan(hostPlan.actions, apply, DIRECTOR_FAILURE_HINT))) return 1;
  }
  const probe = probeVm(state.access, project.name);
  if (!probe.ok) return failVm(`cannot read ${name}'s state over SSH: ${probe.error}`, DIRECTOR_FAILURE_HINT);
  const vmPlan = DIRECTOR_VM_PLANS[kind](project, probe.value, stopAt);
  say(`\n${formatPlan(`In ${name}:`, vmPlan)}`);
  if (vmPlan.stops.length) return 1;
  if (dryRun || !vmPlan.actions.length) return 0;
  say("");
  if (!(await applyPlan(vmPlan.actions, apply, DIRECTOR_FAILURE_HINT))) return 1;
  say("\nDone.");
  return 0;
};

const failVm = (message, hint) => {
  console.error(`\n${message}\n${hint}`);
  return 1;
};

// HRLY-D12: the disk warnings, on stderr, before the plan of a run started by hand on a declared project; never an exit status.
const warnIfAsked = (config, commandLine) => {
  if (warnsAboutDisks(commandLine)) warnAboutDisks(config, { read: readDisksRecord, now: new Date(), complain });
};

const startWork = async (config, project, { dryRun, hostName }) => {
  const name = vmName(project.name);
  const hostFacts = observeHost(project);
  const hostPlan = planStartHost(hostFacts);
  say(formatPlan(`nbs start ${project.name}: host ${hostName}${dryRun ? " (dry run: nothing is changed)" : ""}`, hostPlan));
  if (hostPlan.stops.length) return 1;
  const state = { access: null };
  if (dryRun) {
    if (hostFacts.domainState !== "running") {
      say(`\n${name} is not running: what happens inside it (main, the director) is planned once it answers.`);
      return 0;
    }
    state.access = vmAccess(config, project);
    if (state.access.error) return failVm(`cannot reach ${name}: ${state.access.error}`, START_FAILURE_HINT);
  } else {
    say("");
    if (!(await applyPlan(hostPlan.actions, applyStartAction(config, project, state), START_FAILURE_HINT))) return 1;
  }
  const probe = probeVm(state.access, project.name);
  if (!probe.ok) return failVm(`cannot read ${name}'s state over SSH: ${probe.error}`, START_FAILURE_HINT);
  // CMD-R16: the factory's director files, to say when the VM's differ (unreadable here: nothing said).
  const factoryFiles = readDirectorFiles(repoDir);
  const vmPlan = planStartVm(project, probe.value, factoryFiles.error ? {} : { directorFilesHash: factoryFiles.hash });
  say(`\n${formatPlan(`In ${name}:`, vmPlan)}`);
  if (vmPlan.stops.length) return 1;
  if (dryRun) return 0;
  say("");
  if (!(await applyPlan(vmPlan.actions, applyStartAction(config, project, state), START_FAILURE_HINT))) return 1;
  say("\nDone.");
  return 0;
};

const main = async () => {
  const commandLine = parseCommandLine(process.argv.slice(2));
  // REV-S5: the old name says the new one first, before its run or its refusal.
  const note = oldNameNote(commandLine);
  if (note) console.error(note);
  if (!commandLine.ok || commandLine.help) {
    if (commandLine.ok) console.log(USAGE);
    else console.error(`${commandLine.error}\n${USAGE}`);
    return commandLine.ok ? 0 : 2;
  }
  const refusal = rootRefusal(process.getuid());
  if (refusal) {
    console.error(refusal);
    return 2;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(`${repoDir}/config/`, hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const { dryRun, host } = commandLine;
  // A command whose module (ops/lib/commands/) exports its run; the others are started below.
  const run = await findCommandRun(commandLine.command);
  if (run) return run({ config: loaded.config, commandLine, say, complain, hostName, dryRun });
  if (commandLine.command === "ui") {
    // WS-R9: a host that hasn't moved to the workspaces is told once.
    const note = oldLayoutNote(loaded.config);
    if (note) console.error(`Note: ${note}`);
    return serveUi(loaded.config, { port: commandLine.port, say, complain });
  }
  if (commandLine.command === "pr") {
    const found = declaredProject(loaded.config, commandLine.target);
    if (!found.ok) {
      console.error(`Cannot continue: "${commandLine.target}" is not ${found.stop}`);
      return 1;
    }
    if (commandLine.check) return checkWork(loaded.config, found.project.name, commandLine.branches ?? [], { json: Boolean(commandLine.json) });
    if (commandLine.sync) return syncWork(loaded.config, found.project.name, dryRun);
    if (commandLine.approve) return approveSendWork(loaded.config, found.project.name, commandLine.approve, dryRun);
    if (commandLine.retitle) return retitleWork(loaded.config, found.project.name, commandLine.branch, { prepare: Boolean(commandLine.prepare), dryRun });
    const work = commandLine.prepare ? prepareSendWork : prWork;
    return work(loaded.config, found.project.name, commandLine.ready ? null : commandLine.branches, dryRun);
  }
  // PRM-D19, PRV-R3: every declared project (the timer's --new run, or a prepare without a project).
  if (commandLine.command === "review" && commandLine.action === "prepare" && !commandLine.target) {
    warnIfAsked(loaded.config, commandLine);
    return prepareAllWork(loaded.config, dryRun, { onlyNew: commandLine.onlyNew, noCopy: commandLine.noCopy, hostName });
  }
  if (commandLine.command === "review") {
    const found = declaredProject(loaded.config, commandLine.target);
    if (!found.ok) {
      console.error(`Cannot continue: "${commandLine.target}" is not ${found.stop}`);
      return 1;
    }
    warnIfAsked(loaded.config, commandLine);
    return reviewWork(loaded.config, found.project.name, commandLine.action, dryRun, { onlyNew: commandLine.onlyNew, noCopy: commandLine.noCopy, hostName });
  }
  // REV-R6: the approval of a spec, a line in the director's folder; the director itself is neither started nor stopped.
  if (commandLine.command === "director" && commandLine.action === "approve-spec") {
    const found = declaredProject(loaded.config, commandLine.target);
    if (!found.ok) {
      console.error(`Cannot continue: "${commandLine.target}" is not ${found.stop}`);
      return 1;
    }
    return approveSpecWork(loaded.config, found.project, commandLine.branch, dryRun);
  }
  // CUT-R11: a roadmap folder into the director's folder; here too, the director is neither started nor stopped.
  if (commandLine.command === "director" && commandLine.action === "send") {
    const found = declaredProject(loaded.config, commandLine.target);
    if (!found.ok) {
      console.error(`Cannot continue: "${commandLine.target}" is not ${found.stop}`);
      return 1;
    }
    return runDirectorSend(loaded.config, found.project, commandLine.folder, { dryRun, clock: () => new Date(), say, complain });
  }
  // DIR-R16: the builders' proof asked of the director; neither started nor stopped here either.
  if (commandLine.command === "director" && commandLine.action === "prove-builders") {
    const found = declaredProject(loaded.config, commandLine.target);
    if (!found.ok) {
      console.error(`Cannot continue: "${commandLine.target}" is not ${found.stop}`);
      return 1;
    }
    return runProveBuilders(loaded.config, found.project, commandLine.builders, { dryRun, say, complain });
  }
  if (["start", "stop", "director"].includes(commandLine.command)) {
    const found = declaredProject(loaded.config, commandLine.target);
    if (!found.ok) {
      console.error(`Cannot continue: "${commandLine.target}" is not ${found.stop}`);
      return 1;
    }
    warnIfAsked(loaded.config, commandLine);
    const work = { start: startWork, stop: stopWork, director: directorWork }[commandLine.command];
    return work(loaded.config, found.project, { action: commandLine.action, stopAt: commandLine.stopAt, cancel: commandLine.cancel, dryRun, hostName, host });
  }
  // PRN-R11: a declared project only (CMD-R6's address form would plan a new one).
  if (commandLine.command === "project" && commandLine.action === "remove") {
    const found = declaredProject(loaded.config, commandLine.target);
    if (!found.ok) {
      console.error(`Cannot continue: "${commandLine.target}" is not ${found.stop}`);
      return 1;
    }
    return removeWork(loaded.config, found.project.name, { dryRun, hostName });
  }
  // What is left runs steps, factory's for want of a project: never for a new command whose module forgot its run.
  if (!["factory", "project"].includes(commandLine.command)) {
    complain(`Cannot continue: nbs ${commandLine.command} has nothing to run: its module in ops/lib/commands/ exports no run`);
    return 1;
  }
  // Each step is prepared when its turn comes: install-host may just have installed libvirt and the factory's Node.
  const prepare = (step) => () => {
    const invocation = stepInvocation(step, { repoDir, userNode: process.execPath, factoryNode: factoryNode(), host, dryRun });
    // PRM-D18: no VM before main is in the mailbox (it comes in through nbs pr --sync only).
    if (step.step === "create-vm") {
      const workspaces = usesWorkspaces(loaded.config);
      const decision = mainDecision(step.args[0], { workspaces, hasMain: observeMain(workspacePaths(loaded.config, step.args[0]).mailbox), dryRun });
      if (!decision.run) return { name: invocation.name, stop: decision.stop };
    }
    if (step.step !== "build-base-image") return invocation;
    const pool = observeBaseImage(loaded.config.libvirtPool);
    const decision = baseImageDecision(pool.noBaseImage, dryRun, pool.error);
    return decision.run ? invocation : { name: invocation.name, ...(decision.skip ? { skip: decision.skip } : { stop: decision.stop }) };
  };
  // CMD-R6: a project command first finds its project; an undeclared one stops before any step, with the JSON to add.
  const found = commandLine.command === "project" ? projectFor(loaded.config, commandLine.target) : null;
  if (found && !found.ok) {
    console.error(`Cannot continue: ${found.stop}${found.snippet ? `\n\n${found.snippet}` : ""}`);
    return 1;
  }
  const steps = found ? projectSteps(found.project) : factorySteps();
  say(`nbs ${commandLine.command} ${commandLine.action}${found ? ` ${found.project.name}` : ""}: host ${hostName}`);
  const rerun = shellLine(["node", "ops/nbs.mjs", ...process.argv.slice(2)]);
  const result = await runSteps(steps.map(prepare), { dryRun, say, rerun });
  return result.ok ? 0 : 1;
};

/**
 * PRM-D18: whether the factory's repo has main, read as the user (group factory) from its files, never by running git
 * there (ADR-0015): true, false, or null when it can't be read.
 */
const observeMain = (repo) => {
  let folder, loose;
  try {
    folder = lstatSync(repo, { throwIfNoEntry: false });
    if (!folder?.isDirectory()) return false; // missing, or not a folder: no main (PRM-S6 review)
    loose = lstatSync(`${repo}/refs/heads/main`, { throwIfNoEntry: false });
  } catch (error) {
    return error.code === "ENOTDIR" ? false : null;
  }
  if (loose) return loose.isFile();
  // A FIFO or a link planted there is never waited on or followed; a huge file can't be read (null: stop).
  const packed = readPlainFile(`${repo}/packed-refs`, 16 * 1024 * 1024);
  return packed === undefined ? null : hasMainRef(false, packed);
};

// PRM-R1: nbs pr, with ADR-0015's wrapper run through sudo (no password since ADR-0025) and factory's uid from passwd.
/** ADR-0015: factory's branches.bundle, through the wrapper (sudo asks your password only on a rule older than ADR-0025). */
const bundleAsFactory = (project, { unattended = false, timeoutMs, show = say } = {}) => () => {
  const words = bundleWords(project, { unattended });
  show(`+ ${shellLine(words)}`);
  return asFactory(words, { timeoutMs, show });
};

/** PRN-D17 (B2), LOGS-D6: the VM's logs and director files to the archive by the hourly pass; any failure stops nbs project remove. */
const pullLogsFor = (project, hostName) => {
  const failure = runHourlyNow(project, hostName);
  return failure ? { ok: false, error: `${failure}: nothing is removed until the logs are copied` } : { ok: true };
};

// PRN-R11, PRN-D17: nbs project remove: the check (the VM over SSH, the mailbox through factory's bundle), the plan, and
// a real run under the pool's lock that stops at the first failure, the check made again right before the destroy.
const removeWork = (config, project, { dryRun, hostName }) => {
  say(`nbs project remove ${project}: host ${hostName}${dryRun ? " (dry run: the VM and its files are kept; factory's bundle and your staging repo are refreshed to make the check)" : ""}`);
  const factoryUid = usesWorkspaces(config) ? readAccounts().uid(FACTORY) : null;
  if (factoryUid === undefined) {
    console.error(`Cannot continue: no ${FACTORY} account on this host: run nbs factory init first`);
    return 1;
  }
  const lock = dryRun || !usesWorkspaces(config) ? { ok: true } : lockPool(config.libvirtPool, "nbs project remove");
  if (!lock.ok) {
    console.error(`Cannot continue: ${lock.message}`);
    return 1;
  }
  const options = { bundle: bundleAsFactory(project), factoryUid };
  const observe = () => ({ ...observeRemove(config, project, options), hostFile: `config/hosts/${hostName}.json` });
  const plan = planProjectRemove(project, observe());
  console.log(formatPlan(`nbs project remove ${project}${dryRun ? " (dry run)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (dryRun) return 0;
  const apply = (action) => {
    say(`- ${describeAction(action)}`);
    if (action.type === "pullLogs") return pullLogsFor(action.project, hostName);
    if (action.type === "recheckRemove") return recheckResult(project, observe());
    return applyRemoveAction(action);
  };
  const result = runRemoveActions(plan.actions, apply);
  if (!result.ok) {
    // Review m4: a destroy that timed out may still have happened.
    const touched = result.done.includes("destroyDomain");
    const after = touched
      ? `\nDone before the failure: ${result.done.join(", ")}; the VM is stopped, so a new run would refuse: finish by hand what the plan above lists after it`
      : result.done.includes("recheckRemove")
        ? `\nThe VM may have been stopped all the same: check virsh --connect qemu:///system domstate ${vmName(project)}; nothing else was removed.`
        : "\nNothing was removed.";
    console.error(`Cannot continue: ${result.error}${after}`);
    return 1;
  }
  say(`${vmName(project)} removed; its mailbox and archive are kept.`);
  return 0;
};

// PRM-R6, R7: the review by hand (REV-S5: once nbs meeting); its reports in the user's state folder (LAY-R6: the instance
// folder's state/ with the split layout, else as before, PRM-Q5; reviews/ since PRV-S4, PRV-R9).
const reviewReportsDir = (config) => userStatePaths(config, process.env, homedir()).reviews;
// PRV-D9: the review reports still under their old name, or null.
const oldReportsReason = (config) => {
  const rename = reviewsRename(config, process.env, homedir());
  return oldReportsRefusal(rename, Boolean(rename && existsSync(rename.from)));
};
// LAY-R6: a real run writes its report there; the instance folder is install-host's (LAY-R4), never made here.
// PRV-D9: nor beside the reports' old folder. A dry run is never refused: it says why after its heading (oldReportsLine).
const reviewStateRefusal = (config, dryRun) => {
  const refusal = dryRun ? null : (oldReportsReason(config) ?? userStateRefusal(config));
  if (refusal) console.error(`Cannot continue: ${refusal}`);
  return refusal;
};
const oldReportsLine = (config, dryRun) => {
  const why = dryRun ? oldReportsReason(config) : null;
  if (why) say(`${why}: the real run would be refused`);
};
const reviewNow = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");

/**
 * PRV-R5, PRV-D6: one prepare at a time: a real run takes the lock beside the reports, or is refused at once (exit 75);
 * a dry run writes nothing, so it is never refused, and says the real run would be.
 */
const withPrepareLock = (reportsDir, dryRun, work) => {
  const path = join(reportsDir, PREPARE_LOCK);
  const firstLine = (error) => String(error.message).split("\n")[0];
  if (dryRun) {
    // Review of PRV-S2: a lock that can't be read is said, never a stack trace; the dry run goes on.
    let holder = null;
    try {
      holder = lockHeldBy(path);
    } catch (error) {
      say(`the prepare lock ${path} can't be read (${firstLine(error)}): the real run would stop there`);
    }
    if (holder) say(`${preparingMessage(holder)}: the real run would be refused (exit ${PREPARE_BUSY})`);
    return work();
  }
  let taken;
  try {
    mkdirSync(reportsDir, { recursive: true, mode: 0o700 });
    taken = takeLock(path, "nbs review prepare", new Date());
  } catch (error) {
    console.error(`Cannot continue: the prepare lock ${path} can't be taken (${firstLine(error)})`);
    return 1;
  }
  if (!taken.ok) {
    console.error(`Cannot continue: ${taken.stuck ? `${taken.stuck} was left by a run that died while replacing a stale lock: remove it once no nbs review prepare runs, then run again` : preparingMessage(taken.holder)}`);
    return taken.stuck ? 1 : PREPARE_BUSY;
  }
  try {
    return work();
  } finally {
    releaseLock(path);
  }
};

/**
 * PRV-R2, R3, R6, R8 (PRV-S1, S2): the work brought back first by one hourly pass for every project (LOGS-D6's trigger),
 * unless --no-copy or the timer's --new run (PRV-D4); a project the pass can't refresh, or a pass that failed: its
 * report from the last copy, said why (PRV-Q3). Each project in turn, one failing never stopping the others (PRM-D19).
 */
const prepareWork = (config, projects, { dryRun, now, reportsDir, onlyNew, noCopy, hostName, named }) => {
  // Review of PRV-S1: the report needs the split layout (PRM-D12); refused before the pass, so no password is asked for nothing.
  if (!usesWorkspaces(config)) {
    console.error("Cannot continue: nbs review prepare needs the split layout (ADR-0015, PRM-D12)");
    return 1;
  }
  if (projects.length === 0) {
    say("no project is declared in the host file: nothing to prepare");
    return 0;
  }
  return withPrepareLock(reportsDir, dryRun, () => {
    const engine = onlyNew || noCopy ? null : installedEngine(hostName);
    const refusals = Object.fromEntries(projects.map((project) => [project, engine ? hourlyNowRefusal(project, engine) : null]));
    const plan = copyPlan(projects, { noCopy, onlyNew, refusals });
    const interactive = Boolean(process.stdin.isTTY);
    let why = plan.why;
    if (dryRun) {
      if (plan.start) say(dryRunCopyLine({ start: true, why: null }, { interactive }));
      for (const project of projects) {
        const line = dryRunCopyLine({ start: false, why: plan.why[project] }, { interactive });
        if (line) say(`${project}: ${line}`);
      }
    } else {
      why = afterPass(plan, plan.start ? startHourlyNow() : null);
      for (const project of projects) if (why[project]) say(`${project}: the copy was not refreshed (${why[project]}): the report comes from the last copy`);
    }
    const results = projects.map((project) => {
      const notRefreshed = why[project];
      let result;
      try {
        // HRLY-D12: read after the pass, which writes the record, and against the clock as it is then: by `now`, taken
        // before a pass of several minutes, a fresh record would be dated in the future.
        const diskWarnings = projectDiskWarnings(config, project, { read: readDisksRecord, now: new Date() });
        result = prepareReview(config, project, { dryRun, now, reportsDir, say, onlyNew, notRefreshed, diskWarnings });
      } catch (error) {
        // PRM-D19: a project that throws is one failure, its whole message on one line.
        result = { ok: false, error: String(error.message).replace(/\s*\n\s*/g, " ") };
      }
      // A project named on the command line stops the run; without one, each failure names its project (PRM-D19).
      if (!result.ok) console.error(named ? `Cannot continue: ${result.error}` : `${project}: ${result.error}`);
      else if (result.report) say(summaryLine({ project, report: result.report, copyAt: result.copyAt ?? null, now, counts: result.counts, notRefreshed }));
      return result;
    });
    return prepareExitCode(results);
  });
};

const reviewWork = (config, project, action, dryRun, { onlyNew = false, noCopy = false, hostName } = {}) => {
  if (reviewStateRefusal(config, dryRun)) return 1;
  const reportsDir = reviewReportsDir(config);
  const now = reviewNow();
  say(`nbs review ${action} ${project}${onlyNew ? " --new" : ""}${noCopy ? " --no-copy" : ""}${dryRun ? " (dry run: nothing is changed)" : ""}`);
  oldReportsLine(config, dryRun);
  if (action === "prepare") return prepareWork(config, [project], { dryRun, now, reportsDir, onlyNew, noCopy, hostName, named: true });
  const factoryUid = readAccounts().uid(FACTORY);
  if (factoryUid === undefined && !dryRun) {
    console.error(`Cannot continue: no ${FACTORY} account on this host: run nbs factory init first`);
    return 1;
  }
  const result = pushReview(config, project, { dryRun, bundle: bundleAsFactory(project), factoryUid, gh: "gh", now, reportsDir, say });
  if (!result.ok) console.error(`Cannot continue: ${result.error}${result.report ? ` (report: ${result.report})` : ""}`);
  return result.ok ? 0 : 1;
};

// PRV-R3 (PRV-S2): nbs review prepare without a project, every declared one; PRM-D19: the timer's --new run the same way
// (it starts no pass, PRV-D4, and takes the lock, PRV-R5). The exit code says whether any report failed.
const prepareAllWork = (config, dryRun, { onlyNew = false, noCopy = false, hostName }) => {
  if (reviewStateRefusal(config, dryRun)) return 1;
  say(`nbs review prepare${onlyNew ? " --new" : ""}${noCopy ? " --no-copy" : ""}${dryRun ? " (dry run: nothing is changed)" : ""}`);
  oldReportsLine(config, dryRun);
  return prepareWork(config, reviewProjects(config, undefined), { dryRun, now: reviewNow(), reportsDir: reviewReportsDir(config), onlyNew, noCopy, hostName, named: false });
};

/**
 * PRM-D15: the batch shown and the one question asked on the terminal itself (/dev/tty: never a pipe, never a script);
 * only "yes" or "y" approves. No terminal: not approved.
 */
const discardTypedAhead = () => {
  let queued;
  try {
    queued = openSync("/dev/tty", constants.O_RDONLY | constants.O_NONBLOCK);
    const buffer = Buffer.alloc(4096);
    for (let i = 0; i < 256 && readSync(queued, buffer, 0, buffer.length, null) > 0; i += 1);
  } catch {
    // EAGAIN: nothing typed ahead.
  } finally {
    if (queued !== undefined) closeSync(queued);
  }
};

// noTerminal: what is said when there is no terminal to ask on.
const askOnTerminal = (lines, noTerminal = terminalRefusal(false)) => {
  let tty;
  try {
    tty = openSync("/dev/tty", "r+");
  } catch {
    console.error(noTerminal);
    return false;
  }
  try {
    // Review: what was typed before the list is shown never answers it.
    discardTypedAhead();
    writeSync(tty, `${lines.join("\n")} `);
    const buffer = Buffer.alloc(256);
    let answer = "";
    while (!/[\r\n]/.test(answer) && answer.length < 1024) {
      const read = readSync(tty, buffer, 0, buffer.length, null);
      if (read === 0) break;
      answer += buffer.toString("utf8", 0, read);
    }
    return approved(answer.split(/[\r\n]/)[0]);
  } catch {
    console.error(noTerminal);
    return false;
  } finally {
    closeSync(tty);
  }
};

// REV-R6: nbs director approve-spec. Its dry run reads the branch too, so factory's bundle and the staging repo are refreshed.
const approveSpecWork = (config, project, branch, dryRun) => {
  const factoryUid = readAccounts().uid(FACTORY);
  if (factoryUid === undefined) {
    console.error(`Cannot continue: no ${FACTORY} account on this host: run nbs factory init first`);
    return 1;
  }
  say(`nbs director approve-spec ${project.name} ${branch}${dryRun ? " (dry run: nothing is written in the VM; factory's bundle and your staging repo are refreshed to read the branch)" : ""}`);
  return runApproveSpec(config, project, branch, {
    dryRun,
    bundle: bundleAsFactory(project.name),
    factoryUid,
    confirm: (lines) => askOnTerminal(lines, NO_TERMINAL),
    say,
    complain: (line) => console.error(line),
  });
};

// SND-R2: nbs pr --check: no question, no terminal, no wait for anybody (sudo -n, a time limit).
// SND-R4: with --json, the document alone goes to standard output, every other line to standard error.
const checkWork = (config, project, branches, { json }) => {
  const show = json ? complain : say;
  const factoryUid = readAccounts().uid(FACTORY);
  if (factoryUid === undefined) {
    console.error(`Cannot continue: no ${FACTORY} account on this host: run nbs factory init first`);
    return 1;
  }
  show(`nbs pr ${[project, "--check", ...(json ? ["--json"] : []), ...branches].join(" ")} (nothing is pushed, synced nor asked; factory's bundle and your staging repo are refreshed to make the checks)`);
  const result = runCheck(config, project, branches, {
    bundle: bundleAsFactory(project, { unattended: true, timeoutMs: COMMAND_LIMIT_MS, show }),
    factoryUid,
    gh: "gh",
    say: show,
    ...(json ? { sayDocument: (document) => say(JSON.stringify(document, null, 2)) } : {}),
  });
  if (!result.ok) console.error(`Cannot continue: ${result.error}`);
  return result.ok ? 0 : 1;
};

// The forms of nbs pr that sync main, then ask their one question on the terminal. words: what follows the project on
// the command line; run(options) does the work.
const askedWork = (config, project, dryRun, words, run) => {
  const bundle = bundleAsFactory(project);
  const accounts = readAccounts();
  const factoryUid = accounts.uid(FACTORY);
  const factoryGid = accounts.gid(FACTORY);
  // SND-R1: a dry run reads the branches too: it needs factory's bundle.
  if (factoryUid === undefined || factoryGid === undefined) {
    console.error(`Cannot continue: no ${FACTORY} account on this host: run nbs factory init first`);
    return 1;
  }
  say(`nbs pr ${[project, ...words].join(" ")}${dryRun ? " (dry run: nothing is pushed, synced nor asked; factory's bundle and your staging repo are refreshed to make the checks)" : ""}`);
  // PRM-D21: every run syncs GitHub's main into the mailbox first (PRM-R3's sync, without its listing).
  const sync = (options) => syncMain(config, project, options.dryRun, factoryGid);
  const result = run({ dryRun, bundle, factoryUid, gh: "gh", confirm: askOnTerminal, sync, say });
  if (!result.ok) console.error(`Cannot continue: ${result.error}`);
  return result.ok ? 0 : 1;
};

// branches null: --ready, the ready ones of the mailbox (SND-R5).
const prWork = (config, project, branches, dryRun) =>
  askedWork(config, project, dryRun, branches ?? ["--ready"], (options) => (branches ? runBatch(config, project, branches, options) : runReady(config, project, options)));

// The forms of nbs pr that sync main but ask no question and need no terminal: no wait for anybody (sudo -n, a time
// limit). words: what follows the project on the command line; what: what a real run does; run(options) does the work.
const unwatchedSendWork = (config, project, dryRun, { words, what }, run) => {
  const accounts = readAccounts();
  const factoryUid = accounts.uid(FACTORY);
  const factoryGid = accounts.gid(FACTORY);
  if (factoryUid === undefined || factoryGid === undefined) {
    console.error(`Cannot continue: no ${FACTORY} account on this host: run nbs factory init first`);
    return 1;
  }
  say(`nbs pr ${[project, ...words].join(" ")} (${dryRun ? "dry run: nothing is pushed, synced, asked nor written; factory's bundle and your staging repo are refreshed to make the checks" : what})`);
  const unwatched = { unattended: true, timeoutMs: COMMAND_LIMIT_MS };
  const sync = (options) => syncMain(config, project, options.dryRun, factoryGid, unwatched);
  const result = run({ dryRun, bundle: bundleAsFactory(project, unwatched), factoryUid, gh: "gh", sync, say });
  if (!result.ok) console.error(`Cannot continue: ${result.error}`);
  return result.ok ? 0 : 1;
};

// SND-R6: nbs pr --prepare. branches as in prWork.
const prepareSendWork = (config, project, branches, dryRun) =>
  unwatchedSendWork(config, project, dryRun, { words: [...(branches ?? ["--ready"]), "--prepare"], what: "nothing is pushed nor asked; main is synced first" }, (options) => runPrepare(config, project, branches, options));

// SND-R10: nbs pr --retitle, asked on the terminal or prepared.
const retitleWork = (config, project, branch, { prepare, dryRun }) => {
  const words = ["--retitle", branch];
  if (!prepare) return askedWork(config, project, dryRun, words, (options) => runRetitle(config, project, branch, options));
  return unwatchedSendWork(config, project, dryRun, { words: [...words, "--prepare"], what: "nothing is pushed, edited nor asked; main is synced first" }, (options) => runPrepareRetitle(config, project, branch, options));
};

// SND-R7: nbs pr --approve.
const approveSendWork = (config, project, digest, dryRun) =>
  unwatchedSendWork(config, project, dryRun, { words: ["--approve", digest], what: "main is synced first; the plan is applied only if nothing moved since" }, (options) => runApprove(config, project, digest, options));

// A root-owned wrapper run as factory through sudo (a password prompt on the terminal only with a rule older than
// ADR-0025), its output shown printable.
const asFactory = (words, { timeoutMs, show = say } = {}) => {
  // No stdin for the wrapper: sudo asks the password on the terminal itself; nothing run as factory reads the terminal.
  const result = runLimited(words[0], words.slice(1), { stdio: ["ignore", "pipe", "pipe"], timeoutMs, killSignal: "SIGTERM" });
  const lines = `${result.stdout ?? ""}${result.stderr ?? ""}`.split("\n").filter(Boolean).map(printable);
  for (const line of lines) show(line);
  if (result.status === 0) return { ok: true };
  // Review of FLW-S1: the wrapper's last words in the error, as runSync's retry reads them ("lacks").
  const wrapper = words.find((word) => word.startsWith("/opt/"));
  return { ok: false, error: result.error ? result.error.message : `${wrapper} exited with ${result.status}${lines.length ? `: ${lines.at(-1)}` : ""}` };
};

// PRM-R3: GitHub's main into the mailbox, with ADR-0015's take-main wrapper (nbs pr --sync, and every nbs pr: PRM-D21).
// unwatched ({unattended: true, timeoutMs}): for a form that never waits (SND-R6); without it, git and sudo may ask.
const syncMain = (config, project, dryRun, factoryGid, unwatched = {}) =>
  runSync(config, project, { dryRun, take: () => asFactory(takeWords(project, unwatched), unwatched), factoryGid, say, promptless: Boolean(unwatched.unattended), timeoutMs: unwatched.timeoutMs });

// PRM-R3: nbs pr --sync.
const syncWork = (config, project, dryRun) => {
  const factoryGid = readAccounts().gid(FACTORY);
  if (factoryGid === undefined && !dryRun) {
    console.error(`Cannot continue: no ${FACTORY} account on this host: run nbs factory init first`);
    return 1;
  }
  say(`nbs pr ${project} --sync${dryRun ? " (dry run: nothing is changed)" : ""}`);
  const result = syncMain(config, project, dryRun, factoryGid);
  if (!result.ok) {
    console.error(`Cannot continue: ${result.error}`);
    return 1;
  }
  // PRM-R3, PRM-D14: main is in; the branches merged or deleted on GitHub, listed (its steps only, in a dry run).
  const listed = listBranches(config, project, { dryRun, bundle: bundleAsFactory(project), factoryUid: readAccounts().uid(FACTORY), gh: "gh", say });
  if (!listed.ok) console.error(`main is in, but the branches can't be listed: ${listed.error}`);
  return listed.ok ? 0 : 1;
};

process.exitCode = await main();
