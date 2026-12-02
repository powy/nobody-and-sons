#!/usr/bin/env node
// Checks out a project in its VM and gets it ready for its agents (spec docs/specs/VM-project-vm.md, VM-R7, VM-R9):
// the clone from the project's bare repo, its runtimes (mise), the project kit, and proof that Claude works.
// Runs as you, over SSH to agent@<vm>: no sudo. Each step already done is skipped, so a run resumes after a failure.
// The VM's state is read with one read-only SSH call, also with --dry-run. The output is kept in a log file.
//
// Usage: node ops/provision-vm.mjs <project> [--host <name>] [--dry-run]
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parsePoolPath } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { parseNetworkAddress, vmPaths } from "./lib/create-vm-plan.mjs";
import { applyPlan, findCommand } from "./lib/host.mjs";
import { LIBVIRT_URI, domainAddress, tool, toolEnvironment, userKeyUsable, virsh } from "./lib/libvirt.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { runStamp } from "./lib/pull-logs-plan.mjs";
import {
  HOST_KEY_FILE,
  REQUIRED_TOOLS,
  copyKitArgs,
  loginShell,
  parseProbe,
  planProvisionVm,
  probeScript,
  provisionLogPath,
  sshCommand,
} from "./lib/provision-vm-plan.mjs";
import { vmName } from "./lib/vm-content.mjs";

const USAGE = "Usage: node ops/provision-vm.mjs <project> [--host <name>] [--dry-run]";
const FAILURE_HINT = "Nothing is undone. Fix the cause and run again: the steps already done are skipped.";
const USER_KEY = join(homedir(), ".ssh", "id_ed25519.pub");
const KIT_DIR = fileURLToPath(new URL("../kit/project-kit", import.meta.url));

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

const quietly = (read, fallback) => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

const lastLine = (text) => String(text ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "";

// One read-only SSH call: the VM's state as key=value lines (parseProbe).
const readVmState = ({ project, address, knownHostsFile, hostAddress }) => {
  try {
    const output = tool("ssh", [...sshCommand(knownHostsFile).slice(1), `agent@${address}`, loginShell(probeScript({ project, hostAddress }))], { quiet: true });
    const parsed = parseProbe(output);
    return parsed.ok ? { probe: parsed.value, probeError: null } : { probe: null, probeError: parsed.error };
  } catch (error) {
    return { probe: null, probeError: lastLine(error.stderr) || error.message };
  }
};

const observe = (config, commandLine) => {
  const name = vmName(commandLine.project);
  const commands = Object.fromEntries(REQUIRED_TOOLS.map((command) => [command, findCommand(command)]));
  const poolPath = quietly(() => parsePoolPath(virsh("pool-dumpxml", config.libvirtPool)), null);
  const knownHostsFile = poolPath ? vmPaths(poolPath, commandLine.project).knownHosts : null;
  const domainRunning = quietly(() => tool("virsh", ["--connect", LIBVIRT_URI, "domstate", name], { quiet: true }).trim() === "running", false);
  const address = domainRunning ? domainAddress(name) : null;
  const hostAddress = quietly(() => parseNetworkAddress(virsh("net-dumpxml", "default")), null);
  const facts = {
    projectName: commandLine.project,
    commands,
    domainRunning,
    address,
    knownHostsFile,
    knownHostsExists: Boolean(knownHostsFile) && existsSync(knownHostsFile),
    poolError: poolPath ? null : "not found, not readable, or not a directory pool",
    userKeyUsable: userKeyUsable(USER_KEY, commands),
    hostAddress,
    hostKey: quietly(() => readFileSync(HOST_KEY_FILE, "utf8"), null),
    kitDir: KIT_DIR,
  };
  const reachable = commands.ssh && address && facts.knownHostsExists && facts.userKeyUsable !== false && hostAddress;
  return { ...facts, ...(reachable ? readVmState({ project: commandLine.project, address, knownHostsFile, hostAddress }) : { probe: null, probeError: null }) };
};

// Runs a command, showing its output and keeping it in the log file; resolves with its exit status and stdout.
const runLogged = (command, args, logFile) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: toolEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
    const chunks = [];
    const keep = (stream) => (chunk) => {
      stream.write(chunk);
      appendFileSync(logFile, chunk);
    };
    child.stdout.on("data", (chunk) => {
      chunks.push(chunk);
      keep(process.stdout)(chunk);
    });
    child.stderr.on("data", keep(process.stderr));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout: Buffer.concat(chunks).toString("utf8") }));
  });

const inVm = (action, logFile) => runLogged("ssh", [...sshCommand(action.knownHostsFile).slice(1), `agent@${action.address}`, loginShell(action.script)], logFile);

// VM-R9: before the login, the check reports the login as the remaining manual step instead of failing.
const checkClaude = async (action, logFile) => {
  const { status, stdout } = await inVm(action, logFile);
  if (status === 0 && stdout.includes(action.expect)) return "ready";
  console.log(`  Claude can't answer in ${action.name} yet. Log in once by hand: ssh ${action.name}, then claude and /login (VM-R9); then run provision-vm again.`);
  return "login";
};

const applyAction = (logFile) => async (action) => {
  appendFileSync(logFile, `\n== ${action.type} ${action.name}\n`);
  switch (action.type) {
    case "copyKit": {
      const { status } = await runLogged("rsync", copyKitArgs(action), logFile);
      if (status !== 0) throw new Error(`rsync failed (exit ${status})`);
      return "done";
    }
    case "checkClaude":
      return checkClaude(action, logFile);
    case "trustHost":
    case "cloneRepo":
    case "installRuntimes":
    case "installKit": {
      const { status } = await inVm(action, logFile);
      if (status !== 0) throw new Error(`${action.type} failed in ${action.name} (exit ${status})`);
      return "done";
    }
    default:
      throw new Error(`unknown action type: ${action.type}`);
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
  const plan = planProvisionVm(loaded.config, observe(loaded.config, commandLine));
  const text = formatPlan(`provision-vm ${commandLine.project}: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed; the VM's state was only read)" : ""}`, plan);
  console.log(text);
  if (plan.stops.length) return 1;
  if (commandLine.dryRun) return 0;

  const stateHome = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  const logFile = provisionLogPath(stateHome, commandLine.project, runStamp(new Date()));
  mkdirSync(dirname(logFile), { recursive: true, mode: 0o700 });
  appendFileSync(logFile, `${text}\n`, { mode: 0o600 });
  console.log(`\nLog: ${logFile}\n`);
  const results = [];
  const done = await applyPlan(plan.actions, async (action) => results.push(await applyAction(logFile)(action)), FAILURE_HINT);
  appendFileSync(logFile, `\n== ${done ? "finished" : "failed"}\n`);
  if (done && results.includes("login")) console.log("\nProvisioned, except the Claude login: see above.");
  return done ? 0 : 1;
};

process.exitCode = await main();
