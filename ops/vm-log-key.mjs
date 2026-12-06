#!/usr/bin/env node
// One SSH key per project VM, for factory to copy the VM's logs (spec docs/specs/HRLY-hourly-service.md, HRLY-R8).
// Default: makes the key when missing, fixes owners and modes, copies the VM's pinned host key, publishes the public
// half for provision-vm (HRLY-D5). --rotate: a new key in two runs around provision-vm (HRLY-D6). --remove: a removed
// project's key. --check: read-only. Run as root (sudo); install-host runs the default for every project.
//
// Usage: node ops/vm-log-key.mjs <project> [--host <name>] [--rotate | --remove | --check] [--dry-run]
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { PROJECT_NAME, formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { applyPlan, isRoot, readAccounts } from "./lib/host.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { observeVmLogKey } from "./lib/vm-log-key.mjs";
import { planVmLogKey } from "./lib/vm-log-key-plan.mjs";

const USAGE = "Usage: node ops/vm-log-key.mjs <project> [--host <name>] [--rotate | --remove | --check] [--dry-run]";
const MODES = ["rotate", "remove", "check"];

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        host: { type: "string" },
        rotate: { type: "boolean" },
        remove: { type: "boolean" },
        check: { type: "boolean" },
        "dry-run": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (values.help) return { ok: true, help: true };
    if (positionals.length !== 1) return { ok: false, error: "one project name expected" };
    const modes = MODES.filter((mode) => values[mode]);
    if (modes.length > 1) return { ok: false, error: `--${modes.join(" and --")} can't be used together` };
    // HRLY-R8: checked before anything is read, so root never looks outside the key folders.
    if (!PROJECT_NAME.test(positionals[0])) return { ok: false, error: `${JSON.stringify(positionals[0])} is not a project name (lowercase letters, digits, dashes, starting with a letter)` };
    return { ok: true, project: positionals[0], host: values.host, mode: modes[0] ?? "ensure", dryRun: Boolean(values["dry-run"]), help: false };
  } catch (error) {
    return { ok: false, error: error.message };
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
  const facts = observeVmLogKey(loaded.config, commandLine.project, { accounts: readAccounts(), withVm: commandLine.mode === "rotate" });
  const plan = planVmLogKey(loaded.config, facts, commandLine.mode);
  const flag = commandLine.mode === "ensure" ? "" : ` --${commandLine.mode}`;
  const note = commandLine.mode === "check" ? " (check: nothing is changed)" : commandLine.dryRun ? " (dry run: nothing is changed)" : "";
  console.log(formatPlan(`vm-log-key ${commandLine.project}${flag}: host ${hostName}${note}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.mode === "check" || commandLine.dryRun || !plan.actions.length) return 0;
  if (!isRoot()) {
    console.error("\nRun it with sudo to apply this plan (or add --dry-run). Nothing was changed.");
    return 1;
  }
  console.log("");
  return (await applyPlan(plan.actions)) ? 0 : 1;
};

process.exitCode = await main();
