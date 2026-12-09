#!/usr/bin/env node
// Run as factory by the root-owned wrapper /opt/nbs/bin/nbs-take-main (ADR-0015, PRM-S0, PRM-D11), which the user runs
// through sudo: its arguments are the host's name (written in by install-host) and one project; every path comes from
// the engine's root-owned config and layout.mjs, never from the arguments or the environment.
// Usage (through the wrapper): sudo -u factory /opt/nbs/bin/nbs-take-main <project>
import { fileURLToPath } from "node:url";
import { formatConfigErrors, loadConfig } from "./lib/config.mjs";
import { parseWrapperArgs } from "./lib/bundle-wrappers.mjs";
import { takeMain } from "./lib/bundle-wrappers-io.mjs";

const main = () => {
  const host = process.argv[2] ?? "";
  const loaded = loadConfig(fileURLToPath(new URL("../config", import.meta.url)), host);
  if (!loaded.ok) {
    console.error(`nbs-take-main: configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const args = parseWrapperArgs(process.argv.slice(2), loaded.config);
  if (!args.ok) {
    console.error(`nbs-take-main: ${args.error}`);
    return 2;
  }
  const result = takeMain(loaded.config, args.project);
  if (!result.ok) {
    console.error(`nbs-take-main: ${result.error}`);
    return 1;
  }
  return 0;
};

process.exitCode = main();
