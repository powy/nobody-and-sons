#!/usr/bin/env node
// nbs: the user's commands (spec docs/specs/CMD-user-commands.md, ADR-0011). Each command runs the scripts of ops/
// in order, as they are, printing each one; the steps that need root go through sudo. Safe to run again: the scripts
// skip what is done, so a run after a stop goes on from there.
//
// Usage: node ops/nbs.mjs <command> [--host <name>] [--dry-run]   (node ops/nbs.mjs --help)
import { existsSync, readdirSync } from "node:fs";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parsePoolPath } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { newestBaseImage } from "./lib/create-vm-plan.mjs";
import { quietly } from "./lib/host.mjs";
import { NODE_BIN } from "./lib/layout.mjs";
import { LIBVIRT_URI, tool } from "./lib/libvirt.mjs";
import { USAGE, factorySteps, parseCommandLine, rootRefusal, shouldRunStep } from "./lib/nbs-plan.mjs";
import { runSteps } from "./lib/nbs-run.mjs";
import { stepInvocation } from "./lib/nbs-steps.mjs";

const repoDir = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const say = (line) => console.log(line);

// CMD-R5: true when the pool has no published base image, null when the pool can't be read (virsh missing, no pool yet).
const observeNoBaseImage = (pool) =>
  quietly(() => {
    const path = parsePoolPath(tool("virsh", ["--connect", LIBVIRT_URI, "pool-dumpxml", pool], { quiet: true }));
    return path ? newestBaseImage(readdirSync(path)) === null : null;
  }, null);

const main = async () => {
  const commandLine = parseCommandLine(process.argv.slice(2));
  if (!commandLine.ok || commandLine.help) {
    if (commandLine.ok) console.log(USAGE);
    else console.error(`${commandLine.error}\n${USAGE}`);
    return commandLine.ok ? 0 : 2;
  }
  const refusal = rootRefusal(process.getuid());
  if (refusal) {
    console.error(refusal);
    return 2;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(`${repoDir}/config/`, hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  // The base image doesn't depend on the steps before it, so it is observed once, before any step runs.
  const conditions = { noBaseImage: observeNoBaseImage(loaded.config.libvirtPool) };
  const context = { repoDir, userNode: process.execPath, factoryNode: existsSync(NODE_BIN) ? NODE_BIN : null, host: commandLine.host, dryRun: commandLine.dryRun };
  const steps = factorySteps(commandLine.action).map((step) => {
    const decision = shouldRunStep(step, conditions);
    return { ...stepInvocation(step, context), ...(decision.run ? {} : { skip: decision.reason }) };
  });
  say(`nbs ${commandLine.command} ${commandLine.action}: host ${hostName}`);
  const rerun = `node ops/nbs.mjs ${process.argv.slice(2).join(" ")}`;
  const result = await runSteps(steps, { dryRun: commandLine.dryRun, say, rerun });
  return result.ok ? 0 : 1;
};

process.exitCode = await main();
