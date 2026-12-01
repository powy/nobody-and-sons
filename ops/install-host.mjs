#!/usr/bin/env node
// Prepares this machine for the factory (spec docs/specs/HOST-host-install.md, HOST-S2):
// prerequisites, the factory's Node in /opt/nbs, the `factory` account, the root folder.
// Safe to run again: it plans only what is missing or wrong.
//
// Usage: node ops/install-host.mjs [--host <name>] [--dry-run]
//   First run, with your own Node:  sudo "$(mise which node)" ops/install-host.mjs
import { existsSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { applyPlan, findCommand, isRoot, observeLink, observePath, readAccounts, readFileText } from "./lib/host.mjs";
import { GIT_SHELL_COMMANDS_DIR, NODE_BASE_DESIRED, hostPaths, nodeReleasePaths, parentOf, planInstallHost, requiredCommands } from "./lib/install-host-plan.mjs";
import { FACTORY_HOME, NODE_LINK } from "./lib/layout.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { parseOsRelease, parseShells } from "./lib/system-files.mjs";

const USAGE = "Usage: node ops/install-host.mjs [--host <name>] [--dry-run]";

const parseCommandLine = (args) => {
  try {
    const { values } = parseArgs({ args, options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
    return { ok: true, host: values.host, dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const observeHost = (config) => {
  const accounts = readAccounts();
  const release = nodeReleasePaths(config, process.arch);
  const pathsToObserve = [NODE_BASE_DESIRED.path, parentOf(config.root), ...hostPaths(config.root).map((desired) => desired.path), release.bin, GIT_SHELL_COMMANDS_DIR];
  return {
    platform: process.platform,
    arch: process.arch,
    kvm: existsSync("/dev/kvm"),
    osRelease: parseOsRelease(readFileText("/etc/os-release") ?? ""),
    commands: Object.fromEntries(requiredCommands(process.arch).map(({ command }) => [command, findCommand(command)])),
    passwd: accounts.passwd,
    groups: accounts.groups,
    shells: parseShells(readFileText("/etc/shells") ?? ""),
    invokingUser: isRoot() ? (process.env.SUDO_USER ?? null) : userInfo().username,
    paths: Object.fromEntries(pathsToObserve.map((path) => [path, observePath(path, accounts)])),
    nodeLink: observeLink(NODE_LINK),
    authorizedKeys: readFileText(`${FACTORY_HOME}/.ssh/authorized_keys`),
  };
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
  const plan = planInstallHost(loaded.config, observeHost(loaded.config));
  console.log(formatPlan(`install-host: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun || !plan.actions.length) return 0;
  if (!isRoot()) {
    console.error("\nRun it with sudo to apply this plan (or add --dry-run). Nothing was changed.");
    return 1;
  }
  console.log("");
  return (await applyPlan(plan.actions)) ? 0 : 1;
};

process.exitCode = await main();
