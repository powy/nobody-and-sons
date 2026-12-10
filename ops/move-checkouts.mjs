#!/usr/bin/env node
// Moves the user's checkouts from where they were into their workspaces under projects/ (checkoutPath; spec
// docs/specs/LAY-layout.md, LAY-R8, LAY-Q5, LAY-S5c, LAY-D17…D20): a rename on one filesystem, else a copy, its check
// and a rename (the old copy left as it was); each move recorded in the move's record (movedFromRecord) right after;
// then the worktrees' links: a worktree inside the checkout relinked to its new place, the others repaired (git
// worktree repair). Stops before any change on a worktree the repair can't reach or rewrite. Run as you, by
// migrate-layout (or by hand); safe to run again.
//
// Usage: node ops/move-checkouts.mjs --from <old root> --checkout <project>=<path> [--checkout …] [--host <name>] [--dry-run]
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { applyCheckoutAction, observeCheckouts } from "./lib/checkout-move-io.ts";
import { checkoutArgStops, parseCheckoutArgs, planCheckoutMoves } from "./lib/checkout-move.ts";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { usesWorkspaces } from "./lib/layout.mjs";
import { NOT_SPLIT } from "./lib/move-workspace-plan.mjs";
import { describeAction, formatPlan } from "./lib/plan.mjs";

const USAGE = "Usage: node ops/move-checkouts.mjs --from <old root> --checkout <project>=<path> [--checkout …] [--host <name>] [--dry-run]";

const parseCommandLine = (args) => {
  try {
    const options = { from: { type: "string" }, checkout: { type: "string", multiple: true }, host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } };
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options });
    if (values.help) return { ok: true, help: true };
    if (positionals.length) return { ok: false, error: "no positional argument expected" };
    return { ok: true, from: values.from, checkouts: values.checkout ?? [], host: values.host, dryRun: Boolean(values["dry-run"]), help: false };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const main = async () => {
  const commandLine = parseCommandLine(process.argv.slice(2));
  if (!commandLine.ok || commandLine.help) {
    (commandLine.ok ? console.log : console.error)(commandLine.ok ? USAGE : `${commandLine.error}\n${USAGE}`);
    return commandLine.ok ? 0 : 2;
  }
  // The checkouts are the user's (LAY-D18): never moved by root.
  if (process.getuid() === 0) {
    console.error("move-checkouts runs as you, not as root: run it without sudo");
    return 1;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(fileURLToPath(new URL("../config/", import.meta.url)), hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const { config } = loaded;
  if (!usesWorkspaces(config)) {
    console.error(NOT_SPLIT);
    return 1;
  }
  const argStops = checkoutArgStops(config, commandLine.checkouts);
  const title = `move-checkouts: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`;
  const planned = argStops.length ? { stops: argStops, actions: [], notes: [] } : planCheckoutMoves(config, observeCheckouts(config, commandLine.from, parseCheckoutArgs(commandLine.checkouts)));
  // The copy's git fsck runs as you here (move-workspace's, as factory).
  const plan = { ...planned, actions: planned.actions.map((action) => (action.type === "checkCopy" ? { ...action, fsckAs: "you" } : action)) };
  console.log(formatPlan(title, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun || !plan.actions.length) return 0;
  console.log("");
  for (const [index, action] of plan.actions.entries()) {
    console.log(`[${index + 1}/${plan.actions.length}] ${describeAction(action)}`);
    try {
      await applyCheckoutAction(action);
    } catch (error) {
      console.error(`  failed: ${error.message}\nNothing after this step was done; fix the cause, then run again.`);
      return 1;
    }
  }
  return 0;
};

process.exitCode = await main();
