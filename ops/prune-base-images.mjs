#!/usr/bin/env node
// Prunes the base images of the libvirt pool by the keep rule (IMG-R17, spec docs/specs/IMG-base-image.md): the newest
// published image, every image a VM disk uses as a backing file, and a build in progress stay; nothing but
// nbs-base-<stamp>.* files is ever removed. Runs as you, through libvirt (group libvirt), like build-base-image.
//
// Usage: node ops/prune-base-images.mjs [--host <name>] [--dry-run]
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parsePoolPath } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { applyPlan } from "./lib/host.mjs";
import { applyPoolAction, observePrune } from "./lib/image-pool.mjs";
import { virsh } from "./lib/libvirt.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { planPrune } from "./lib/prune-images-plan.mjs";

const USAGE = "Usage: node ops/prune-base-images.mjs [--host <name>] [--dry-run]";
const FAILURE_HINT = "What was removed before the failure stays removed; run again: the plan is computed afresh.";

const parseCommandLine = (args) => {
  try {
    const { values } = parseArgs({ args, options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
    return { ok: true, host: values.host, dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const poolPathOf = (pool) => {
  try {
    return { path: parsePoolPath(virsh("pool-dumpxml", pool)) };
  } catch (error) {
    return { error: error.message.split("\n").find((line) => line.startsWith("error:")) ?? "virsh failed" };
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
  const pool = loaded.config.libvirtPool;
  const { path, error } = poolPathOf(pool);
  if (!path) {
    console.error(`libvirt pool ${pool}: ${error ?? "has no folder (only directory pools are supported)"}`);
    return 1;
  }
  let facts;
  try {
    facts = observePrune(pool, path);
  } catch (error) {
    console.error(`cannot read the pool folder ${path}: ${error.message.split("\n")[0]}`);
    return 1;
  }
  const plan = planPrune(facts);
  console.log(formatPlan(`prune-base-images: pool ${pool} (${path})${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun || plan.actions.length === 0) return 0;
  console.log("");
  return (await applyPlan(plan.actions, applyPoolAction, FAILURE_HINT)) ? 0 : 1;
};

process.exitCode = await main();
