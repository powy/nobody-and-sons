#!/usr/bin/env node
// Moves the VM files and base images from the old pool, given by --from-pool, into vms/, the instance pool's folder
// (spec docs/specs/LAY-layout.md, LAY-R8, LAY-Q6, LAY-S5b; from WS-S5c): each file renamed (LAY-D11: one filesystem
// only), each VM disk's backing path rewritten (qemu-img rebase -u), each VM's definition pointed at its files' new
// paths; the old pool left defined, with what isn't the factory's. Holds the pools' locks for the whole run; stops
// before any change while a VM runs. Safe to run again. migrate-layout runs it through sudo.
// With --drop-pool-key, run as you: once every VM file has moved, removes libvirt.pool from the host file (LAY-Q6,
// LAY-D12; the old file kept as <file>.before-lay-s5b): migrate-layout's own step, before install-host.
//
// Usage: node ops/move-vm-files.mjs --from-pool <pool> [--drop-pool-key] [--host <name>] [--dry-run]
//   With sudo: sudo /opt/nbs/node/bin/node ops/move-vm-files.mjs --from-pool <pool>
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { isRoot } from "./lib/host.mjs";
import { applyHostFileAction, describeVmFilesAction, moveVmFiles, observeDropPoolKey } from "./lib/vm-files-move-io.ts";
import { fromPoolStops, planDropPoolKey } from "./lib/vm-files-move.ts";

const USAGE = "Usage: node ops/move-vm-files.mjs --from-pool <pool> [--drop-pool-key] [--host <name>] [--dry-run]";
const configDir = fileURLToPath(new URL("../config/", import.meta.url));

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { "from-pool": { type: "string" }, "drop-pool-key": { type: "boolean" }, host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
    if (values.help) return { ok: true, help: true };
    if (positionals.length) return { ok: false, error: "no positional argument expected" };
    return { ok: true, fromPool: values["from-pool"], dropPoolKey: Boolean(values["drop-pool-key"]), host: values.host, dryRun: Boolean(values["dry-run"]), help: false };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

/** The plan in words: stops, numbered actions (or "Nothing to do."), notes. */
const formatVmFilesPlan = (title, plan, { done = false } = {}) => {
  const stops = plan.stops.length ? ["Cannot continue:", ...plan.stops.map((stop) => `  - ${stop}`), ""] : [];
  const actions = plan.actions.length ? [done ? "Done:" : "Plan:", ...plan.actions.map((action, index) => `  ${index + 1}. ${describeVmFilesAction(action)}`)] : plan.stops.length ? [] : ["Nothing to do."];
  const notes = plan.notes.length ? ["", "Notes:", ...plan.notes.map((note) => `  - ${note}`)] : [];
  return [title, "", ...stops, ...actions, ...notes].join("\n");
};

/** LAY-D12: libvirt.pool removed from the host file, as the user. */
const dropPoolKey = async (config, commandLine, title) => {
  if (isRoot()) {
    console.log(`${title}\n\nCannot continue:\n  - --drop-pool-key runs as you, not as root: the host file is yours`);
    return 1;
  }
  const path = `${configDir}hosts/${config.hostName}.json`;
  const plan = planDropPoolKey(config, observeDropPoolKey(config, commandLine.fromPool, path), { dryRun: commandLine.dryRun });
  console.log(formatVmFilesPlan(title, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun) return 0;
  for (const action of plan.actions) await applyHostFileAction(action);
  return 0;
};

const main = async () => {
  const commandLine = parseCommandLine(process.argv.slice(2));
  if (!commandLine.ok || commandLine.help) {
    (commandLine.ok ? console.log : console.error)(commandLine.ok ? USAGE : `${commandLine.error}\n${USAGE}`);
    return commandLine.ok ? 0 : 2;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(configDir, hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const { config } = loaded;
  const title = `move-vm-files${commandLine.dropPoolKey ? " --drop-pool-key" : ""}: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`;
  // --from-pool checked before anything is observed (as root).
  const early = fromPoolStops(commandLine.dropPoolKey ? { ...config, libvirtPool: "nbs" } : config, commandLine.fromPool);
  if (early.length) {
    console.log(formatVmFilesPlan(title, { stops: early, actions: [], notes: [] }));
    return 1;
  }
  if (commandLine.dropPoolKey) return dropPoolKey(config, commandLine, title);
  if (!commandLine.dryRun && !isRoot()) {
    console.log(`${title}\n\nCannot continue:\n  - the move needs root: run it through sudo (migrate-layout does), or with --dry-run`);
    return 1;
  }
  const result = await moveVmFiles(config, commandLine.fromPool, { dryRun: commandLine.dryRun, now: new Date(), say: (line) => console.log(line) });
  if (result.plan) console.log(formatVmFilesPlan(title, result.plan, { done: result.ok && !commandLine.dryRun }));
  if (!result.ok && !result.plan?.stops.length) console.log(`\nStopped: ${result.error}`);
  return result.ok ? 0 : 1;
};

process.exitCode = await main();
