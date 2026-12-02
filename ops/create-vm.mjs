#!/usr/bin/env node
// Creates the VM of one project from the newest base image (spec docs/specs/VM-project-vm.md, VM-R1–R3).
// Runs as you, through libvirt (group libvirt): no sudo. Never recreates an existing VM.
//
// Usage: node ops/create-vm.mjs <project> [--image <file>] [--host <name>] [--dry-run]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { REQUIRED_TOOLS, parseNetworkAddress, planCreateVm, vmPaths } from "./lib/create-vm-plan.mjs";
import { parsePoolActive, parsePoolPath, stampOf } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { applyPlan, findCommand } from "./lib/host.mjs";
import { LIBVIRT_URI, applyVmAction, tool, virsh } from "./lib/libvirt.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { userSshEntry, vmName } from "./lib/vm-content.mjs";

const USAGE = "Usage: node ops/create-vm.mjs <project> [--image <file>] [--host <name>] [--dry-run]";
const FAILURE_HINT = "The VM may exist half-made: `virsh list --all` shows it. Fix the cause, then remove what was created by hand (virsh undefine, the disk) before running again.";
const USER_KEY = join(homedir(), ".ssh", "id_ed25519.pub");
// A one-line OpenSSH public key: it is written inside single quotes in the first-boot script.
const PUBLIC_KEY_LINE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp\d+) [A-Za-z0-9+/=]+( [^'\n]*)?$/;

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { image: { type: "string" }, host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
    });
    if (!values.help && positionals.length !== 1) return { ok: false, error: "one project name expected" };
    return { ok: true, project: positionals[0], image: values.image ? resolve(values.image) : null, host: values.host, dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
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

const observePool = (pool) =>
  quietly(() => {
    const path = parsePoolPath(virsh("pool-dumpxml", pool));
    if (!path) return { error: "has no folder (only directory pools are supported)" };
    return { path, active: parsePoolActive(virsh("pool-info", pool)), writable: true };
  }, { error: "not found or not readable" });

// VM-D5: create-vm logs into the VM in batch mode: a key with a passphrase must already be in ssh-agent.
// null when it can't be told (ssh-keygen or ssh-add missing: the missing-tools stop says so).
const userKeyUsable = (commands) => {
  if (!commands["ssh-keygen"] || !commands["ssh-add"]) return null;
  const privateKey = USER_KEY.replace(/\.pub$/, "");
  if (quietly(() => (tool("ssh-keygen", ["-y", "-P", "", "-f", privateKey], { quiet: true }), true), false)) return true;
  const fingerprint = quietly(() => tool("ssh-keygen", ["-lf", USER_KEY], { quiet: true }).split(" ")[1], null);
  const loaded = quietly(() => tool("ssh-add", ["-l"], { quiet: true }), "");
  return Boolean(fingerprint) && loaded.includes(fingerprint);
};

const readUserKey = () => {
  const text = quietly(() => readFileSync(USER_KEY, "utf8").trim(), null);
  return text && PUBLIC_KEY_LINE.test(text) ? text : null;
};

const observe = (config, commandLine) => {
  const pool = observePool(config.libvirtPool);
  const commands = Object.fromEntries(REQUIRED_TOOLS.map((name) => [name, findCommand(name)]));
  const paths = pool.path ? vmPaths(pool.path, commandLine.project) : null;
  return {
    projectName: commandLine.project,
    commands,
    pool,
    poolFiles: pool.path ? readdirSync(pool.path) : [],
    image: commandLine.image,
    imageError: commandLine.image && !existsSync(commandLine.image) ? `--image ${commandLine.image}: no such file` : null,
    domainExists: quietly(() => (tool("virsh", ["--connect", LIBVIRT_URI, "dominfo", vmName(commandLine.project)], { quiet: true }), true), false),
    diskExists: paths ? existsSync(paths.disk) : false,
    userPublicKey: readUserKey(),
    userPublicKeyPath: USER_KEY,
    userKeyUsable: userKeyUsable(commands),
    hostAddress: quietly(() => parseNetworkAddress(virsh("net-dumpxml", "default")), null),
  };
};

const nextSteps = (project, poolPath) => {
  const paths = vmPaths(poolPath, project);
  const address = quietly(() => virsh("domifaddr", paths.name, "--source", "lease").match(/ipv4\s+([0-9.]+)\//)?.[1], "<address>");
  return [
    "",
    `${paths.name} is running. To log in as agent, add this to ~/.ssh/config, then run: ssh ${paths.name}`,
    "",
    userSshEntry(project, address, paths.knownHosts),
    "",
    `Its push key (public half) is in ${paths.pushKey}; authorizing it on the host is the next step (VM-R4).`,
  ].join("\n");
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
  const facts = observe(loaded.config, commandLine);
  const plan = planCreateVm(loaded.config, facts, stampOf(new Date()));
  console.log(formatPlan(`create-vm ${commandLine.project}: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun || plan.actions.length === 0) return 0;
  console.log("");
  const done = await applyPlan(plan.actions, applyVmAction, FAILURE_HINT);
  if (done) console.log(nextSteps(commandLine.project, facts.pool.path));
  return done ? 0 : 1;
};

process.exitCode = await main();
