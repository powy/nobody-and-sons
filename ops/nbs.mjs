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
import { NODE_BIN } from "./lib/layout.mjs";
import { LIBVIRT_URI, tool } from "./lib/libvirt.mjs";
import { USAGE, baseImageDecision, factorySteps, parseCommandLine, projectFor, projectSteps, rootRefusal } from "./lib/nbs-plan.mjs";
import { runSteps } from "./lib/nbs-run.mjs";
import { shellLine, stepInvocation } from "./lib/nbs-steps.mjs";

const repoDir = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const say = (line) => console.log(line);

const firstLine = (error) => (error.stderr?.toString() || error.message).trim().split("\n")[0];

// CMD-R5: whether the pool holds no published base image; null with the reason when it can't be read (no virsh, no pool).
const observeNoBaseImage = (pool) => {
  try {
    const path = parsePoolPath(tool("virsh", ["--connect", LIBVIRT_URI, "pool-dumpxml", pool], { quiet: true }));
    return path ? { noBaseImage: newestBaseImage(readdirSync(path)) === null } : { noBaseImage: null, error: `pool ${pool} has no folder` };
  } catch (error) {
    return { noBaseImage: null, error: firstLine(error) };
  }
};

// CMD-R3: the factory's Node once install-host has put it in place, read when each step is prepared.
const factoryNode = () => (existsSync(NODE_BIN) ? NODE_BIN : null);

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
  const { dryRun, host } = commandLine;
  // Each step is prepared when its turn comes: install-host may just have installed libvirt and the factory's Node.
  const prepare = (step) => () => {
    const invocation = stepInvocation(step, { repoDir, userNode: process.execPath, factoryNode: factoryNode(), host, dryRun });
    if (step.step !== "build-base-image") return invocation;
    const pool = observeNoBaseImage(loaded.config.libvirtPool);
    const decision = baseImageDecision(pool.noBaseImage, dryRun, pool.error);
    return decision.run ? invocation : { name: invocation.name, ...(decision.skip ? { skip: decision.skip } : { stop: decision.stop }) };
  };
  // CMD-R6: a project command first finds its project; an undeclared one stops before any step, with the JSON to add.
  const found = commandLine.command === "project" ? projectFor(loaded.config, commandLine.target) : null;
  if (found && !found.ok) {
    console.error(`Cannot continue: ${found.stop}${found.snippet ? `\n\n${found.snippet}` : ""}`);
    return 1;
  }
  const steps = found ? projectSteps(found.project) : factorySteps();
  say(`nbs ${commandLine.command} ${commandLine.action}${found ? ` ${found.project.name}` : ""}: host ${hostName}`);
  const rerun = shellLine(["node", "ops/nbs.mjs", ...process.argv.slice(2)]);
  const result = await runSteps(steps.map(prepare), { dryRun, say, rerun });
  return result.ok ? 0 : 1;
};

process.exitCode = await main();
