#!/usr/bin/env node
// Run as factory by the root-owned wrapper /opt/nbs/bin/nbs-retire-merged (FLW-R15, FLW-D17), which the user's
// nbs-sync-main timer runs through sudo -n: its arguments are the host's name (written in by install-host) and one
// project; every path comes from the engine's root-owned config and layout.mjs, never from the arguments or the
// environment. Prints one line per branch retired: `retired <branch> <sha12>`.
// Usage (through the wrapper): sudo -u factory /opt/nbs/bin/nbs-retire-merged <project>
import { fileURLToPath } from "node:url";
import { formatConfigErrors, loadConfig } from "./lib/config.mjs";
import { parseWrapperArgs } from "./lib/bundle-wrappers.mjs";
import { retireMerged } from "./lib/retire-io.mjs";

const main = () => {
  const host = process.argv[2] ?? "";
  const loaded = loadConfig(fileURLToPath(new URL("../config", import.meta.url)), host);
  if (!loaded.ok) {
    console.error(`nbs-retire-merged: configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const args = parseWrapperArgs(process.argv.slice(2), loaded.config);
  if (!args.ok) {
    console.error(`nbs-retire-merged: ${args.error}`);
    return 2;
  }
  const result = retireMerged(loaded.config, args.project);
  for (const { branch, tip } of result.retired) console.log(`retired ${branch} ${tip.slice(0, 12)}`);
  if (!result.ok) {
    console.error(`nbs-retire-merged: ${result.error}`);
    return 1;
  }
  return 0;
};

process.exitCode = main();
