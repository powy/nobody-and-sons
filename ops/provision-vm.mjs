#!/usr/bin/env node
// Checks out a project in its VM and gets it ready for its agents (spec docs/specs/VM-project-vm.md, VM-R7, VM-R9):
// the clone from the project's bare repo, its runtimes (mise), the project kit, and proof that Claude works.
// Runs as you, over SSH to agent@<vm>: no sudo on the host. Each step already done is skipped, so a run resumes after a failure.
// With projects.<name>.testHost, it first makes the VM a test host (DEV-R4): packages, group libvirt, the inner
// network, an SSH drop-in and the marker, as root in the VM with sudo -n (passwordless there, IMG-Q4).
// The VM's state is read with one read-only SSH call, also with --dry-run (VM-D13). The output is kept in a log file.
// Everything the VM prints is made printable before it reaches your terminal or the log (VM-D16).
//
// Usage: node ops/provision-vm.mjs <project> [--host <name>] [--dry-run]
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parsePoolPath } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { parseNetworkAddress, vmPaths } from "./lib/create-vm-plan.mjs";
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
  agentKitHash,
  copyAgentKitArgs,
  copyKitArgs,
  loginShell,
  parseProbe,
  planProvisionVm,
  probeScript,
  provisionLogPath,
  reachChecks,
} from "./lib/provision-vm-plan.mjs";
import { printable, vmName, vmSshOptions } from "./lib/vm-content.mjs";
import { logKeyPaths } from "./lib/vm-log-key-plan.mjs";

const USAGE = "Usage: node ops/provision-vm.mjs <project> [--host <name>] [--dry-run]";
const FAILURE_HINT = "Nothing is undone. Fix the cause and run again: the steps already done are skipped.";
const USER_KEY = join(homedir(), ".ssh", "id_ed25519.pub");
const KIT_DIR = fileURLToPath(new URL("../kit/project-kit", import.meta.url));
const REPO_DIR = fileURLToPath(new URL("..", import.meta.url));

/** AGC-R8: the agent kit's regular files (what rsync copies), relative paths. */
const agentKitFiles = (root) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return { path: path.slice(root.length + 1), content: readFileSync(path) };
    });

const gitIn = (args, options = {}) => spawnSync("git", args, { cwd: REPO_DIR, maxBuffer: 64 * 1024 * 1024, ...options });

/**
 * AGC-R8: the kit tree as committed (git archive HEAD:kit/agent-setup, as the base image takes it), unpacked in a
 * temporary folder removed at exit: never the folder's local changes, nor its ignored files. An error is a plan stop.
 */
const observeAgentKit = () => {
  const archive = gitIn(["archive", "--format=tar", "HEAD:kit/agent-setup"]);
  if (archive.status !== 0) return { agentKitError: `kit/agent-setup: git archive failed: ${String(archive.stderr).trim().split("\n")[0]}` };
  const dir = mkdtempSync(join(tmpdir(), "nbs-agent-kit-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  const unpacked = spawnSync("tar", ["-x", "-C", dir], { input: archive.stdout });
  if (unpacked.status !== 0) return { agentKitError: `kit/agent-setup: tar failed: ${String(unpacked.stderr).trim().split("\n")[0]}` };
  try {
    const status = gitIn(["status", "--porcelain", "--", "kit/agent-setup"], { encoding: "utf8" });
    return { agentKitDir: dir, agentKitHash: agentKitHash(agentKitFiles(dir)), agentKitDirty: status.stdout.trim() !== "", agentKitError: null };
  } catch (error) {
    return { agentKitError: `kit/agent-setup: ${error.message}` };
  }
};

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
    kitDir: KIT_DIR,
    ...observeAgentKit(),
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
    case "copyKit": {
      const { status } = await streamed("rsync", copyKitArgs(action), action, logFile);
      if (status !== 0) throw new Error(`rsync failed (exit ${status})`);
      return "done";
    }
    case "copyAgentKit": {
      const { status } = await streamed("rsync", copyAgentKitArgs(action), action, logFile);
      if (status !== 0) throw new Error(`rsync failed (exit ${status})`);
      return "done";
    }
    case "bringAgentKit": {
      const { status } = await inVm(action, logFile);
      if (status === DIRECTOR_RUNNING_EXIT) {
        throw new Error(`the director runs in ${action.name} (tmux session ${action.session}): no agent file changed; what would change is listed above. End the session (in the VM: tmux kill-session -t ${action.session}), then run provision-vm again (AGC-R8)`);
      }
      if (status !== 0) throw new Error(`bringAgentKit failed in ${action.name} (exit ${status})`);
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
    case "cloneRepo":
    case "installRuntimes":
    case "installKit":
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
  const facts = observe(loaded.config, commandLine);
  const plan = planProvisionVm(loaded.config, facts);
  const dryRunNote = commandLine.dryRun ? ` (dry run: nothing is changed${facts.probe ? "; the VM's state was only read" : ""})` : "";
  const text = formatPlan(`provision-vm ${commandLine.project}: host ${hostName}${dryRunNote}`, plan);
  console.log(text);
  if (plan.stops.length) return 1;
  if (commandLine.dryRun) return 0;

  const stateHome = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  const logFile = provisionLogPath(stateHome, commandLine.project, runStamp(new Date()));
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
