#!/usr/bin/env node
// Moves the user's run logs and state (the interface's runs, provision-vm's logs, prune's report, the review reports) from
// where the old layout put them into the instance folder's state/, and keeps the move's record there (moved-from.json):
// the old root (--from) and each finished move (spec docs/specs/LAY-layout.md, LAY-R6, LAY-R8, LAY-S5a, LAY-D8, D9). Run
// as you, by migrate-layout: --record-only first (the record before any move), then the move, then --record-moved
// <project> after each project's move-workspace. Safe to run again.
// --record-only and --record-moved are migrate-layout's own steps: --record-moved records only the moves it sees done
// (the target there, its source gone or matching it), never every target of the project.
//
// Usage: node ops/move-user-state.mjs --from <old root> [--record-only | --record-moved <project>] [--host <name>] [--dry-run]
import { homedir, hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { findProject } from "./lib/add-project-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { movedFromRecord, usesWorkspaces } from "./lib/layout.mjs";
import { readRecordText } from "./lib/moved-record-io.ts";
import { observeMove } from "./lib/move-workspace-io.mjs";
import { NOT_SPLIT, projectMoves } from "./lib/move-workspace-plan.mjs";
import { describeAction, formatPlan } from "./lib/plan.mjs";
import { applyUserStateAction, observeUserState } from "./lib/user-state-move-io.ts";
import { planRecordMoved, planUserStateMoves, provenTargets } from "./lib/user-state-move.ts";

const USAGE = [
  "Usage: node ops/move-user-state.mjs --from <old root> [--record-only | --record-moved <project>] [--host <name>] [--dry-run]",
  "  --record-only and --record-moved are migrate-layout's own steps (--record-moved records only the moves seen done).",
].join("\n");

const parseCommandLine = (args) => {
  try {
    const options = { from: { type: "string" }, "record-only": { type: "boolean" }, "record-moved": { type: "string" }, host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } };
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options });
    if (values.help) return { ok: true, help: true };
    if (positionals.length) return { ok: false, error: "no positional argument expected" };
    if (values["record-only"] && values["record-moved"] !== undefined) return { ok: false, error: "--record-only and --record-moved go alone" };
    return { ok: true, from: values.from, recordOnly: Boolean(values["record-only"]), recordMoved: values["record-moved"], host: values.host, dryRun: Boolean(values["dry-run"]), help: false };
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
  // The record and the run logs are the user's: never written by root.
  if (process.getuid() === 0) {
    console.error("move-user-state runs as you, not as root: run it without sudo");
    return 1;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(fileURLToPath(new URL("../config/", import.meta.url)), hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const { config } = loaded;
  // Review of LAY-S5a (m1): nothing to observe on the old layout.
  if (!usesWorkspaces(config)) {
    console.error(NOT_SPLIT);
    return 1;
  }
  const title = `move-user-state${commandLine.recordMoved ? ` --record-moved ${commandLine.recordMoved}` : commandLine.recordOnly ? " --record-only" : ""}: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`;
  let plan;
  if (commandLine.recordMoved !== undefined) {
    const found = findProject(config, commandLine.recordMoved);
    if (!found.ok) {
      console.log(formatPlan(title, found.plan));
      return 1;
    }
    // Review of LAY-S5a (C-B1): only the moves seen done, as you see them (the trees compared; git fsck is
    // move-workspace's, as factory, at the copy's check).
    const moves = commandLine.from ? projectMoves(config, found.project.name, commandLine.from) : [];
    const observed = Object.fromEntries(moves.map((move) => [move.what, observeMove(move, { fsck: () => undefined })]));
    plan = planRecordMoved(config, commandLine.from, readRecordText(movedFromRecord(config)), provenTargets(moves, observed));
  } else {
    plan = planUserStateMoves(config, process.env, homedir(), observeUserState(config, process.env, homedir(), commandLine.from), { recordOnly: commandLine.recordOnly });
  }
  console.log(formatPlan(title, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun || !plan.actions.length) return 0;
  console.log("");
  for (const [index, action] of plan.actions.entries()) {
    console.log(`[${index + 1}/${plan.actions.length}] ${describeAction(action)}`);
    try {
      await applyUserStateAction(action);
    } catch (error) {
      console.error(`  failed: ${error.message}\nNothing after this step was done; fix the cause, then run again.`);
      return 1;
    }
  }
  return 0;
};

process.exitCode = await main();
