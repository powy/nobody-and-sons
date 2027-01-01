// nbs-director prove-builders <project> <n> [--dry-run] (spec docs/specs/DIR-director.md, DIR-R16): asks the loop for the
// proof that n full checks of the project pass at once in this VM: the request in its director's folder, which the loop
// takes with no session running. Prints what will run. --dry-run: the same, nothing written. Changes no setting.
// Exit: 0, its last line `builders proof asked: <n>` (or `planned`), which nbs director prove-builders looks for; 2 when
// nothing was asked (usage, no project, settings it can't read, no full check set).
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseRequest, PROOF_NUMBERS, PROOF_REQUEST } from "./lib/builders-proof.mjs";
import { writeWhole } from "./lib/files.mjs";
import { checksHold, escapeControl } from "./lib/full-check.mjs";
import { parseSettings } from "./lib/settings.mjs";

const USAGE = "usage: nbs-director prove-builders <project> <n> [--dry-run]";

const refuse = (why) => {
  console.error(`nbs-director prove-builders: ${why}`);
  return 2;
};

const main = ([project, number, option, ...rest]) => {
  if (project === undefined || number === undefined || rest.length > 0 || (option !== undefined && option !== "--dry-run")) return refuse(USAGE);
  const builders = parseRequest(number);
  if (builders === null) return refuse(`the number of builders is ${PROOF_NUMBERS}: ${JSON.stringify(number)}`);
  const folder = join(homedir(), "director", project);
  if (!/^[A-Za-z0-9_-]+$/.test(project) || !existsSync(folder)) return refuse(`no director's folder: ${JSON.stringify(folder)}`);
  const path = join(folder, "settings.json");
  const parsed = parseSettings(existsSync(path) ? readFileSync(path, "utf8") : undefined);
  if (!parsed.ok) return refuse(`${path}: ${parsed.error}`);
  const { settings } = parsed;
  const hold = checksHold(settings);
  if (hold !== null) return refuse(hold.reason);
  console.log(`the full check, once alone, then ${builders} times at the same moment, each in a clean copy of main: ${escapeControl(settings.fullCheckCommand)}`);
  if (settings.suiteCommand) console.log(`the big tests, once beside those ${builders}: ${escapeControl(settings.suiteCommand)}`);
  console.log(`no setting is changed: maxConcurrentTasks stays ${settings.maxConcurrentTasks}, for its owner to set once the proof passed`);
  if (option === undefined) writeWhole(folder, join(folder, PROOF_REQUEST), `${builders}\n`);
  console.log(`builders proof ${option === undefined ? "asked" : "planned"}: ${builders}`);
  return 0;
};

process.exitCode = main(process.argv.slice(2));
