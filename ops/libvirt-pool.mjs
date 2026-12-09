#!/usr/bin/env node
// Defines, starts and autostarts a libvirt pool when it is missing (spec docs/specs/HOST-host-install.md, HOST-R14,
// HOST-D8): the config's pool, or another one given with --pool. install-host runs the same step for the config's pool.
// An existing pool is never redefined.
//
// Usage: sudo node ops/libvirt-pool.mjs [--host <name>] [--pool <name>] [--dry-run]
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { applyPlan, isRoot, readAccounts } from "./lib/host.mjs";
import { observeLibvirtPool } from "./lib/libvirt-pool-io.mjs";
import { parsePoolArgs, planLibvirtPool, poolScriptRefusal } from "./lib/libvirt-pool-plan.mjs";
import { formatPlan } from "./lib/plan.mjs";

const USAGE = "Usage: sudo node ops/libvirt-pool.mjs [--host <name>] [--pool <name>] [--dry-run]";

const main = async () => {
  const commandLine = parsePoolArgs(process.argv.slice(2));
  if (!commandLine.ok || commandLine.help) {
    (commandLine.ok ? console.log : console.error)(`${commandLine.ok ? "" : `libvirt-pool: ${commandLine.error}\n`}${USAGE}`);
    return commandLine.ok ? 0 : 2;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(fileURLToPath(new URL("../config/", import.meta.url)), hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const refusal = poolScriptRefusal(loaded.config);
  if (refusal) {
    console.error(`libvirt-pool: ${refusal}`);
    return 1;
  }
  const name = commandLine.pool ?? loaded.config.libvirtPool;
  const facts = observeLibvirtPool(name, readAccounts(), { dryRun: commandLine.dryRun });
  const plan = planLibvirtPool(name, facts);
  console.log(formatPlan(`libvirt-pool: pool ${name} on host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  // Run alone, nothing checked is a failure: without libvirt, the pool isn't there.
  if (plan.stops.length || !facts.virsh) return 1;
  if (commandLine.dryRun || !plan.actions.length) return 0;
  if (!isRoot()) {
    console.error("\nRun it with sudo to apply this plan (or add --dry-run). Nothing was changed.");
    return 1;
  }
  console.log("");
  return (await applyPlan(plan.actions)) ? 0 : 1;
};

process.exitCode = await main();
