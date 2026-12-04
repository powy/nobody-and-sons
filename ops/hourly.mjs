// One pass of the hourly service (spec docs/specs/HRLY-hourly-service.md): writes index/to-review.md, the branches
// waiting in the projects' mailboxes. Runs as factory, by its systemd timer or by hand:
//   sudo -u factory /opt/nbs/node/bin/node ops/hourly.mjs [--host <name>] [--dry-run]
// One pass at a time (a lock in the root folder); a project that can't be read is skipped, the pass goes on.
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { hostname } from "node:os";
import { loadConfig } from "./lib/config.mjs";
import { parseHourlyArgs, userRefusal } from "./lib/hourly-plan.mjs";
import { runPass } from "./lib/hourly-pass.mjs";

const main = async () => {
  const commandLine = parseHourlyArgs(process.argv.slice(2));
  if (!commandLine.ok) {
    console.error(`hourly: ${commandLine.error}\nUsage: node ops/hourly.mjs [--host <name>] [--dry-run]`);
    return 2;
  }
  const refusal = userRefusal(userInfo().username);
  if (refusal) {
    console.error(`hourly: ${refusal}`);
    return 2;
  }
  const loaded = loadConfig(fileURLToPath(new URL("../config", import.meta.url)), commandLine.host ?? hostname());
  if (!loaded.ok) {
    console.error(`hourly: ${loaded.errors.join("\n  ")}`);
    return 2;
  }
  return runPass(loaded.config, { dryRun: commandLine.dryRun, say: (line) => console.log(line), now: new Date() });
};

process.exitCode = await main();
