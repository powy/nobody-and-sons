#!/usr/bin/env node
// Lets one project's VM push to and fetch from its bare repo on the host (spec docs/specs/VM-project-vm.md, VM-R4):
// adds the VM's push key, saved by create-vm, to factory's authorized_keys, restricted to the gate for that
// project (HOST-D6). Safe to run again: a key already there plans nothing.
//
// Usage: node ops/authorize-vm.mjs <project> [--host <name>] [--dry-run]
//   Real run (authorized_keys belongs to factory):  sudo "$(mise which node)" ops/authorize-vm.mjs <project>
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parsePoolPath } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { vmPaths } from "./lib/create-vm-plan.mjs";
import { applyPlan, isRoot, observePath, readAccounts, readFileText } from "./lib/host.mjs";
import { AUTHORIZED_KEYS, FACTORY_HOME, oldLayoutNote, usesWorkspaces, vmFolderOf } from "./lib/layout.mjs";
import { virsh } from "./lib/libvirt.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { GIT_SHELL_COMMANDS_DIR, planAuthorizeVm } from "./lib/vm-access-plan.mjs";

const USAGE = "Usage: node ops/authorize-vm.mjs <project> [--host <name>] [--dry-run]";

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

const observePoolPath = (pool) => {
  try {
    const path = parsePoolPath(virsh("pool-dumpxml", pool));
    return path ? { path, error: null } : { path: null, error: "has no folder (only directory pools are supported)" };
  } catch {
    return { path: null, error: "not found or not readable" };
  }
};

const observe = (config, project) => {
  // WS-R3: with workspaces.root the push key is in the VM folder of its workspace.
  const pool = usesWorkspaces(config) ? { path: vmFolderOf(config, project, null), error: null } : observePoolPath(config.libvirtPool);
  const pushKeyFile = pool.path ? vmPaths(pool.path, project).pushKey : null;
  return {
    projectName: project,
    poolError: pool.error,
    pushKeyFile,
    pushKeyText: pushKeyFile ? readFileText(pushKeyFile) : null,
    sshDir: observePath(`${FACTORY_HOME}/.ssh`, readAccounts()),
    authorizedKeys: readFileText(AUTHORIZED_KEYS),
    gateInstalled: existsSync(`${GIT_SHELL_COMMANDS_DIR}/git-gate`),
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
  const note = oldLayoutNote(loaded.config);
  if (note) console.error(`Note: ${note}`);
  const plan = planAuthorizeVm(loaded.config, observe(loaded.config, commandLine.project));
  console.log(formatPlan(`authorize-vm ${commandLine.project}: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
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
