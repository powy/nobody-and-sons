#!/usr/bin/env node
// Copies a project VM's logs and director files into the host archive (spec docs/specs/VM-project-vm.md, VM-R10).
// Runs as you, by hand, until the hourly service exists (design.md, step 6). Copies only: deletes nothing,
// on the VM or in the archive, and never changes the VM.
//
// Usage: node ops/pull-vm-logs.mjs <project> [--dest <folder>] [--host <name>] [--dry-run]
import { accessSync, constants, existsSync, mkdirSync, statSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { stampOf, parsePoolPath } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { vmPaths } from "./lib/create-vm-plan.mjs";
import { applyPlan, findCommand } from "./lib/host.mjs";
import { LIBVIRT_URI, domainAddress, tool, userKeyUsable, virsh } from "./lib/libvirt.mjs";
import { REQUIRED_TOOLS, defaultDest, planPullLogs, pullSources } from "./lib/pull-logs-plan.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { vmName } from "./lib/vm-content.mjs";

const USAGE = "Usage: node ops/pull-vm-logs.mjs <project> [--dest <folder>] [--host <name>] [--dry-run]";
const FAILURE_HINT = "Nothing was deleted. Fix the cause and run again: files already copied are skipped.";
const USER_KEY = join(homedir(), ".ssh", "id_ed25519.pub");

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { dest: { type: "string" }, host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
    });
    if (!values.help && positionals.length !== 1) return { ok: false, error: "one project name expected" };
    return { ok: true, project: positionals[0], dest: values.dest ? resolve(values.dest) : null, host: values.host, dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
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

const observeDest = (path, explicit) => ({
  path,
  explicit,
  exists: quietly(() => statSync(path).isDirectory(), false),
  writable: quietly(() => (accessSync(path, constants.W_OK), true), false),
});

const observe = (config, commandLine) => {
  const name = vmName(commandLine.project);
  const commands = Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, findCommand(tool)]));
  const poolPath = quietly(() => parsePoolPath(virsh("pool-dumpxml", config.libvirtPool)), null);
  const knownHostsFile = poolPath ? vmPaths(poolPath, commandLine.project).knownHosts : "(libvirt pool not readable)";
  const destPath = commandLine.dest ?? defaultDest(config.root, commandLine.project);
  const domainRunning = quietly(() => tool("virsh", ["--connect", LIBVIRT_URI, "domstate", name], { quiet: true }).trim() === "running", false);
  return {
    projectName: commandLine.project,
    commands,
    domainRunning,
    address: domainRunning ? domainAddress(name) : null,
    knownHostsFile,
    knownHostsExists: poolPath ? existsSync(knownHostsFile) : false,
    userKeyUsable: userKeyUsable(USER_KEY, commands),
    dest: observeDest(destPath, Boolean(commandLine.dest)),
    existingDirs: pullSources(commandLine.project)
      .map((source) => `${destPath}/${source.to}`)
      .filter((dir) => existsSync(dir)),
  };
};

const applyPullAction = async (action) => {
  switch (action.type) {
    case "makeDir":
      return mkdirSync(action.path, { recursive: true, mode: 0o750 });
    case "pullFromVm":
      return tool("rsync", action.args, { capture: false });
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
  const plan = planPullLogs(loaded.config, observe(loaded.config, commandLine), stampOf(new Date()));
  console.log(formatPlan(`pull-vm-logs ${commandLine.project}: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is copied, the VM is not contacted)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun) return 0;
  console.log("");
  return (await applyPlan(plan.actions, applyPullAction, FAILURE_HINT)) ? 0 : 1;
};

process.exitCode = await main();
