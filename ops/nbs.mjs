#!/usr/bin/env node
// nbs: the user's commands (spec docs/specs/CMD-user-commands.md, ADR-0011). Each command runs the scripts of ops/
// in order, as they are, printing each one; the steps that need root go through sudo. Safe to run again: the scripts
// skip what is done, so a run after a stop goes on from there.
//
// Usage: node ops/nbs.mjs <command> [--host <name>] [--dry-run]   (node ops/nbs.mjs --help)
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parsePoolPath } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { newestBaseImage } from "./lib/create-vm-plan.mjs";
import { NODE_BIN } from "./lib/layout.mjs";
import { LIBVIRT_URI, tool } from "./lib/libvirt.mjs";
import { USAGE, baseImageDecision, declaredProject, factorySteps, parseCommandLine, projectFor, projectSteps, rootRefusal } from "./lib/nbs-plan.mjs";
import { runSteps } from "./lib/nbs-run.mjs";
import { formatCommand, shellLine, stepInvocation } from "./lib/nbs-steps.mjs";
import { observeDomain, observeHost, probeVm, runInVm, shutDownVm, startVm, vmAccess, waitForSsh } from "./lib/nbs-vm.mjs";
import { planStartHost, planStartVm, planStopHost, planStopVm, shutdownTimeoutStop } from "./lib/nbs-vm-plan.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { applyPlan } from "./lib/host.mjs";
import { vmName } from "./lib/vm-content.mjs";

const repoDir = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const say = (line) => console.log(line);

const firstLine = (error) => (error.stderr?.toString() || error.message).trim().split("\n")[0];

// CMD-R5: whether the pool holds no published base image; null with the reason when it can't be read (no virsh, no pool).
const observeNoBaseImage = (pool) => {
  try {
    const path = parsePoolPath(tool("virsh", ["--connect", LIBVIRT_URI, "pool-dumpxml", pool], { quiet: true }));
    return path ? { noBaseImage: newestBaseImage(readdirSync(path)) === null } : { noBaseImage: null, error: `pool ${pool} has no folder` };
  } catch (error) {
    return { noBaseImage: null, error: firstLine(error) };
  }
};

// CMD-R3: the factory's Node once install-host has put it in place, read when each step is prepared.
const factoryNode = () => (existsSync(NODE_BIN) ? NODE_BIN : null);

// CMD-R7, CMD-R10: nbs start. The host's side is planned first; the VM's side once it answers over SSH.
const START_FAILURE_HINT = "Nothing is undone. Fix the cause and run nbs start again: what is done is skipped.";

const showVmOutput = ({ stdout, stderr }) => {
  for (const text of [stdout, stderr]) if (text.trim()) say(text.trimEnd().replace(/^/gm, "    "));
};

// Applies one action of nbs start (CMD-R7). `state.access` is how to reach the VM, set once it answers.
const applyStartAction = (config, project, state) => async (action) => {
  switch (action.type) {
    case "startVm":
      return startVm(action.name);
    case "waitForSsh": {
      const access = await waitForSsh(config, project, action.timeoutMinutes);
      if (access.error) throw new Error(access.error);
      state.access = access;
      return undefined;
    }
    case "updateMain": {
      const result = runInVm(state.access, action.script);
      showVmOutput(result);
      // CMD-D12: a main that can't be fast-forwarded leaves the director on the main it has; the start goes on.
      if (!result.ok) say(`  ! main was not updated in ${action.name}: ${result.error}; the director starts on the main it has`);
      return undefined;
    }
    case "startDirector": {
      const result = runInVm(state.access, action.script);
      showVmOutput(result);
      if (!result.ok) throw new Error(`the director did not start in ${action.name}: ${result.error}`);
      return undefined;
    }
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

// CMD-R8, CMD-R10: nbs stop. Each step needs the one before: the director stops before its branches are pushed,
// and the VM shuts down only once its work and logs are on the host.
const STOP_FAILURE_HINT = "The VM was not shut down. Fix the cause and run nbs stop again: what is done is skipped.";

const applyStopAction = (config, project, state, host) => async (action) => {
  switch (action.type) {
    case "waitForSsh": {
      const access = await waitForSsh(config, project, action.timeoutMinutes);
      if (access.error) throw new Error(access.error);
      state.access = access;
      return undefined;
    }
    case "stopDirector": {
      const result = runInVm(state.access, action.script);
      showVmOutput(result);
      if (!result.ok) throw new Error(`the director could not be stopped in ${action.name}: ${result.error}`);
      return undefined;
    }
    case "pushBranches": {
      // CMD-D6: a branch the hook refuses is reported (in the output) and the stop goes on; only an unreachable
      // checkout fails the step.
      const result = runInVm(state.access, action.script);
      showVmOutput(result);
      if (!result.ok) throw new Error(`the branches could not be pushed from ${action.name}: ${result.error}`);
      return undefined;
    }
    case "pullLogs": {
      const invocation = stepInvocation({ step: "pull-vm-logs", args: [action.project] }, { repoDir, userNode: process.execPath, factoryNode: null, host, dryRun: false });
      say(formatCommand(invocation));
      const result = spawnSync(invocation.command, invocation.args, { stdio: "inherit" });
      if (result.status !== 0) throw new Error(`pull-vm-logs stopped (exit ${result.status ?? result.error?.message})`);
      return undefined;
    }
    case "shutdownVm":
      if (!(await shutDownVm(action.name, action.timeoutMinutes))) throw new Error(shutdownTimeoutStop(action.name, action.timeoutMinutes));
      return undefined;
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

const stopWork = async (config, project, { dryRun, hostName, host }) => {
  const name = vmName(project.name);
  const hostFacts = observeDomain(name);
  const hostPlan = planStopHost({ project, ...hostFacts });
  say(formatPlan(`nbs stop ${project.name}: host ${hostName}${dryRun ? " (dry run: nothing is changed)" : ""}`, hostPlan));
  if (hostPlan.stops.length) return 1;
  if (!hostPlan.actions.length) return 0;
  const state = { access: null };
  const apply = applyStopAction(config, project, state, host);
  if (dryRun) {
    state.access = vmAccess(config, project);
    if (state.access.error) return failVm(`cannot reach ${name}: ${state.access.error}`);
  } else {
    say("");
    if (!(await applyPlan(hostPlan.actions, apply, STOP_FAILURE_HINT))) return 1;
  }
  const probe = probeVm(state.access, project.name);
  if (!probe.ok) return failVm(`cannot read ${name}'s state over SSH: ${probe.error}`);
  const vmPlan = planStopVm(project, probe.value);
  say(`\n${formatPlan(`In ${name}:`, vmPlan)}`);
  if (dryRun) return 0;
  say("");
  if (!(await applyPlan(vmPlan.actions, apply, STOP_FAILURE_HINT))) return 1;
  say("\nDone.");
  return 0;
};

const failVm = (message) => {
  console.error(`\n${message}\nNothing was changed by this step. Fix the cause and run the same nbs command again.`);
  return 1;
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
    if (state.access.error) return failVm(`cannot reach ${name}: ${state.access.error}`);
  } else {
    say("");
    if (!(await applyPlan(hostPlan.actions, applyStartAction(config, project, state), START_FAILURE_HINT))) return 1;
  }
  const probe = probeVm(state.access, project.name);
  if (!probe.ok) return failVm(`cannot read ${name}'s state over SSH: ${probe.error}`);
  const vmPlan = planStartVm(project, probe.value);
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
  if (commandLine.command === "start" || commandLine.command === "stop") {
    const found = declaredProject(loaded.config, commandLine.target);
    if (!found.ok) {
      console.error(`Cannot continue: "${commandLine.target}" is not ${found.stop}`);
      return 1;
    }
    const work = commandLine.command === "start" ? startWork : stopWork;
    return work(loaded.config, found.project, { dryRun, hostName, host });
  }
  // Each step is prepared when its turn comes: install-host may just have installed libvirt and the factory's Node.
  const prepare = (step) => () => {
    const invocation = stepInvocation(step, { repoDir, userNode: process.execPath, factoryNode: factoryNode(), host, dryRun });
    if (step.step !== "build-base-image") return invocation;
    const pool = observeNoBaseImage(loaded.config.libvirtPool);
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

process.exitCode = await main();
