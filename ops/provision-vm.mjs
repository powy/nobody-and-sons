#!/usr/bin/env node
// Checks out a project in its VM and gets it ready for its agents (spec docs/specs/VM-project-vm.md, VM-R7, VM-R9):
// the clone from the project's bare repo, its runtimes (mise), the agent kit (AGC-R8), the director's files (VM-R18),
// and proof that Claude works. The project kit is never copied into the checkout (VM-R19).
// Runs as you, over SSH to agent@<vm>: no sudo on the host. Each step already done is skipped, so a run resumes after a failure.
// With projects.<name>.testHost, it first makes the VM a test host (DEV-R4): packages, group libvirt, the inner
// network, an SSH drop-in and the marker, as root in the VM with sudo -n (passwordless there, IMG-Q4).
// The VM's state is read with one read-only SSH call, also with --dry-run (VM-D13). The output is kept in a log file.
// Everything the VM prints is made printable before it reaches your terminal or the log (VM-D16).
//
// Usage: node ops/provision-vm.mjs <project> [--host <name>] [--dry-run]
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { readAgentKitTree } from "./lib/agent-kit-tree.mjs";
import { stageDirectorFiles } from "./lib/director-files-tree.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parsePoolPath } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { parseNetworkAddress, vmPaths } from "./lib/create-vm-plan.mjs";
import { movedFromRecord, oldLayoutNote, userStatePaths } from "./lib/layout.mjs";
import { readRecordText } from "./lib/moved-record-io.ts";
import { movedFromFact } from "./lib/user-state-move.ts";
import { userStateRefusal } from "./lib/user-state.mjs";
import { applyPlan, findCommand, quietly } from "./lib/host.mjs";
import { LIBVIRT_URI, domainAddress, tool, toolStreamed, userKeyUsable, virsh } from "./lib/libvirt.mjs";
import { describeAction, formatPlan, runStamp } from "./lib/plan.mjs";
import {
  HOST_KEY_FILE,
  PROBE_TIMEOUT_MS,
  REQUIRED_TOOLS,
  claudeAnswered,
  claudeNeedsLogin,
  DIRECTOR_RUNNING_EXIT,
  copyAgentKitArgs,
  copyDirectorFilesArgs,
  loginShell,
  parseProbe,
  planProvisionVm,
  probeScript,
  reachChecks,
} from "./lib/provision-vm-plan.mjs";
import { printable, vmName, vmSshOptions } from "./lib/vm-content.mjs";
import { logKeyPaths } from "./lib/vm-log-key-plan.mjs";

const USAGE = "Usage: node ops/provision-vm.mjs <project> [--host <name>] [--dry-run]";
const FAILURE_HINT = "Nothing is undone. Fix the cause and run again: the steps already done are skipped.";
const USER_KEY = join(homedir(), ".ssh", "id_ed25519.pub");
const REPO_DIR = fileURLToPath(new URL("..", import.meta.url));
const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
    });
    if (!values.help && positionals.length !== 1) return { ok: false, error: "one project name expected" };
    return { ok: true, project: positionals[0], host: values.host, dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const lastLine = (text) => String(text ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "";

// HRLY-D5: the log key's public halves, published by vm-log-key (root-owned, readable by all): the current one, and
// the next one during a rotation (HRLY-D6). Only a missing file is absent: any other error is {error}, a stop.
const publishedLogKeys = (project) => {
  const { published, publishedNext } = logKeyPaths(project);
  const texts = [];
  for (const path of [published, publishedNext]) {
    try {
      texts.push(readFileSync(path, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") return { error: `${path}: ${error.code ?? error.message}` };
    }
  }
  return texts;
};

// One read-only SSH call: the VM's state as key=value lines (parseProbe).
const readVmState = ({ project, address, knownHostsFile, hostAddress, testHost }) => {
  try {
    const output = tool("ssh", [...vmSshOptions(knownHostsFile), `agent@${address}`, loginShell(probeScript({ project, hostAddress, testHost }))], { quiet: true, timeoutMs: PROBE_TIMEOUT_MS });
    const parsed = parseProbe(output);
    return parsed.ok ? { probe: parsed.value, probeError: null } : { probe: null, probeError: parsed.error };
  } catch (error) {
    return { probe: null, probeError: printable(lastLine(error.stderr) || error.message) };
  }
};

// The host's side first; the VM is contacted only when nothing stops the script before (reachChecks).
const observe = (config, commandLine) => {
  const name = vmName(commandLine.project);
  const commands = Object.fromEntries(REQUIRED_TOOLS.map((command) => [command, findCommand(command)]));
  const poolPath = quietly(() => parsePoolPath(virsh("pool-dumpxml", config.libvirtPool)), null);
  const knownHostsFile = poolPath ? vmPaths(poolPath, commandLine.project).knownHosts : null;
  const domainRunning = quietly(() => tool("virsh", ["--connect", LIBVIRT_URI, "domstate", name], { quiet: true }).trim() === "running", false);
  const facts = {
    projectName: commandLine.project,
    commands,
    domainRunning,
    address: domainRunning ? domainAddress(name) : null,
    knownHostsFile,
    knownHostsExists: Boolean(knownHostsFile) && existsSync(knownHostsFile),
    poolError: poolPath ? null : "not found, not readable, or not a directory pool",
    userKeyUsable: userKeyUsable(USER_KEY, commands),
    hostAddress: quietly(() => parseNetworkAddress(virsh("net-dumpxml", "default")), null),
    hostKey: quietly(() => readFileSync(HOST_KEY_FILE, "utf8"), null),
    ...readAgentKitTree(REPO_DIR),
    ...stageDirectorFiles(REPO_DIR),
    publishedLogKeys: publishedLogKeys(commandLine.project),
  };
  if (reachChecks(config, facts).length) return { ...facts, probe: null, probeError: null };
  const testHost = config.projects.find((project) => project.name === commandLine.project)?.testHost ?? false;
  return { ...facts, ...readVmState({ project: commandLine.project, address: facts.address, knownHostsFile, hostAddress: facts.hostAddress, testHost }) };
};

const say = (logFile, text) => {
  console.log(text);
  appendFileSync(logFile, `${text}\n`);
};

const streamed = async (command, args, action, logFile) => {
  const result = await toolStreamed(command, args, { logFile, timeoutMs: action.timeoutMinutes * 60 * 1000, clean: printable });
  if (result.stopped) throw new Error(`${action.type} in ${action.name} stopped: ${result.stopped}; it may still be running in the VM: check there before running again`);
  return result;
};

const inVm = (action, logFile) => streamed("ssh", [...vmSshOptions(action.knownHostsFile), `agent@${action.address}`, loginShell(action.script)], action, logFile);

// VM-R9: before the login, the check reports the login as the remaining manual step; any other failure is an error.
const checkClaude = async (action, logFile) => {
  const { status, stdout, stderr } = await inVm(action, logFile);
  if (status === 0 && claudeAnswered(stdout)) {
    say(logFile, `  Claude answers in ${action.name}.`);
    return "ready";
  }
  if (claudeNeedsLogin(`${stdout}\n${stderr}`)) {
    say(logFile, `  Claude isn't logged in yet in ${action.name}. Log in once by hand: ssh ${action.name}, then claude and /login (VM-R9); then run provision-vm again.`);
    return "login";
  }
  throw new Error(`Claude didn't answer in ${action.name} (exit ${status}): see its output above`);
};

const applyAction = async (action, logFile) => {
  switch (action.type) {
    case "copyAgentKit": {
      const { status } = await streamed("rsync", copyAgentKitArgs(action), action, logFile);
      if (status !== 0) throw new Error(`rsync failed (exit ${status})`);
      return "done";
    }
    case "copyDirectorFiles": {
      const { status } = await streamed("rsync", copyDirectorFilesArgs(action), action, logFile);
      if (status !== 0) throw new Error(`rsync failed (exit ${status})`);
      return "done";
    }
    case "bringAgentKit":
    case "installDirectorFiles": {
      const { status } = await inVm(action, logFile);
      const what = action.type === "bringAgentKit" ? "no agent file changed (AGC-R8)" : "no director file changed (VM-R18)";
      if (status === DIRECTOR_RUNNING_EXIT) {
        throw new Error(`the director runs in ${action.name}: ${what}; what would change is listed above. Stop it (nbs director stop ${action.project}), then run provision-vm again`);
      }
      if (status !== 0) throw new Error(`${action.type} failed in ${action.name} (exit ${status})`);
      return "done";
    }
    case "testHostManager": {
      const { status } = await inVm(action, logFile);
      if (status === DIRECTOR_RUNNING_EXIT) {
        throw new Error(`the director runs or its unit is enabled in ${action.name}: its user manager was not restarted, so it lacks group ${action.group}; stop it (nbs director stop ${action.project}), then run provision-vm again`);
      }
      if (status !== 0) throw new Error(`testHostManager failed in ${action.name} (exit ${status})`);
      return "done";
    }
    case "checkClaude":
      return checkClaude(action, logFile);
    case "testHostPackages":
    case "testHostGroup":
    case "testHostNetwork":
    case "testHostSshd":
    case "testHostMarker":
    case "trustHost":
    case "setOrigin":
    case "cloneRepo":
    case "installRuntimes":
    case "installLogServe":
    case "authorizeLogKeys":
    case "writeManagedSettings":
    case "trustFolders":
    case "writeDefaultGoals":
    case "initDirectorRepo": {
      const { status } = await inVm(action, logFile);
      if (status !== 0) throw new Error(`${action.type} failed in ${action.name} (exit ${status})`);
      return "done";
    }
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

// Each step's description and any failure go to the log too (applyPlan prints them only to the console).
const loggedApply = (logFile, results) => async (action) => {
  appendFileSync(logFile, `\n== ${describeAction(action)}\n`);
  try {
    results.push(await applyAction(action, logFile));
  } catch (error) {
    appendFileSync(logFile, `Failed: ${printable(error.message)}\n`);
    throw error;
  }
};

const main = async () => {
  const commandLine = parseCommandLine(process.argv.slice(2));
  if (!commandLine.ok || commandLine.help) {
    console.error(commandLine.ok ? USAGE : `${commandLine.error}\n${USAGE}`);
    return commandLine.ok ? 0 : 2;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(fileURLToPath(new URL("../config/", import.meta.url)), hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  // A name that isn't a declared project never reaches libvirt or a VM.
  if (!loaded.config.projects.some((project) => project.name === commandLine.project)) {
    console.error(`provision-vm: unknown project ${commandLine.project}: declare it in the host file (projects.<name>.github)`);
    return 1;
  }
  const note = oldLayoutNote(loaded.config);
  if (note) console.error(`Note: ${note}`);
  // LAY-R8, D8: the old root of the move, for the origin exception (WS-D5).
  const facts = { ...observe(loaded.config, commandLine), movedFrom: movedFromFact(readRecordText(movedFromRecord(loaded.config))) };
  const plan = planProvisionVm(loaded.config, facts);
  const dryRunNote = commandLine.dryRun ? ` (dry run: nothing is changed${facts.probe ? "; the VM's state was only read" : ""})` : "";
  const text = formatPlan(`provision-vm ${commandLine.project}: host ${hostName}${dryRunNote}`, plan);
  console.log(text);
  if (plan.stops.length) return 1;
  if (commandLine.dryRun) return 0;

  // LAY-R6: the log in the user's state folder (the instance folder's state/ with the split layout).
  const refusal = userStateRefusal(loaded.config);
  if (refusal) {
    console.error(`Cannot continue: ${refusal}`);
    return 1;
  }
  const logFile = join(userStatePaths(loaded.config, process.env, homedir()).provisionLogs, `${commandLine.project}-${runStamp(new Date())}.log`);
  mkdirSync(dirname(logFile), { recursive: true, mode: 0o700 });
  appendFileSync(logFile, `${text}\n`, { mode: 0o600 });
  console.log(`\nLog: ${logFile}\n`);
  const results = [];
  const done = await applyPlan(plan.actions, loggedApply(logFile, results), FAILURE_HINT);
  appendFileSync(logFile, `\n== ${done ? "finished" : "failed"}\n`);
  if (done && results.includes("login")) console.log("\nProvisioned, except the Claude login: see above.");
  return done ? 0 : 1;
};

process.exitCode = await main();
