#!/usr/bin/env node
// One pass of the hourly service (spec docs/specs/HRLY-hourly-service.md): writes index/to-review.md, the branches
// waiting in the projects' mailboxes. Runs as factory, by its systemd timer or by hand, from a checkout factory can
// read, with the factory's Node (ADR-0004). One pass at a time (a lock in the root folder, or with workspaces.root in /var/lib/factory/state); a project or branch that
// can't be read is reported, the pass goes on.
//
// Usage: sudo -u factory /opt/nbs/node/bin/node ops/hourly.mjs [--host <name>] [--dry-run]
import { hostname, userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { parseHourlyArgs, userRefusal } from "./lib/hourly-plan.mjs";
import { runPass } from "./lib/hourly-pass.mjs";

const main = async () => {
  const commandLine = parseHourlyArgs(process.argv.slice(2));
  if (!commandLine.ok) {
    console.error(`hourly: ${commandLine.error}\nUsage: node ops/hourly.mjs [--host <name>] [--dry-run]`);
    return 2;
  }
  const refusal = userRefusal(userInfo().username, fileURLToPath(import.meta.url));
  if (refusal) {
    console.error(`hourly: ${refusal}`);
    return 2;
  }
  const loaded = loadConfig(fileURLToPath(new URL("../config", import.meta.url)), hostNameFrom(commandLine.host, hostname()));
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  return runPass(loaded.config, { dryRun: commandLine.dryRun, say: (line) => console.log(line), now: new Date() });
};

process.exitCode = await main();
