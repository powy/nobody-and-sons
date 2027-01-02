// nbs-director suite <project> [<branch>] [--dry-run] (spec docs/specs/CHK-full-checks.md, CHK-D12): asks the loop for the
// project's big tests (suiteCommand) before any new item: on a branch's stack up to it, or on every stack that lacks a pass.
// Prints the stacks, as the mailbox was last fetched, then writes the request in the director's folder. --dry-run: the same,
// nothing written.
// Exit: 0, its last line `big tests asked` (or `big tests planned`, or `big tests: nothing to run`, nothing written then),
// which nbs director suite looks for; 2 when it is refused (usage, no project, settings it can't read, no suiteCommand, a
// branch that can't be asked for).
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { readIfPresent, writeWhole } from "./lib/files.mjs";
import { escapeControl } from "./lib/full-check.mjs";
import { parseSettings } from "./lib/settings.mjs";
import { readSuiteView } from "./lib/stack-read.mjs";
import { askedSuites, suiteRequestName, suiteRequestText, whyGone } from "./lib/suite-request.mjs";

const USAGE = "usage: nbs-director suite <project> [<branch>] [--dry-run]";

const refuse = (why) => {
  console.error(`nbs-director suite: ${why}`);
  return 2;
};

const parseArguments = (args) => {
  try {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { "dry-run": { type: "boolean", default: false } } });
    const [project, branch, ...rest] = positionals;
    return project === undefined || rest.length > 0 ? null : { project, branch, dryRun: values["dry-run"] };
  } catch {
    return null;
  }
};

/** A queue entry in words: its branch, its stack when it holds others, and why it waits. */
const entryText = ({ branch, covers, waits }) =>
  `${branch}${covers.length === 1 ? "" : `, for its stack (${covers.map((one) => one.branch).join(", ")})`}${waits === undefined ? "" : `: waits, ${waits}`}`;

const main = (args) => {
  const parsed = parseArguments(args);
  if (parsed === null) return refuse(USAGE);
  const { project, branch, dryRun } = parsed;
  const folder = join(homedir(), "director", project);
  if (!/^[A-Za-z0-9_-]+$/.test(project) || !existsSync(folder)) return refuse(`no director's folder: ${JSON.stringify(folder)}`);
  const path = join(folder, "settings.json");
  const read = parseSettings(readIfPresent(path));
  if (!read.ok) return refuse(`${path}: ${read.error}`);
  const { settings } = read;
  if (settings.suiteCommand === null) return refuse(`the project names no big tests: set "suiteCommand": "<the shell command that runs them>" in ${path}`);
  const view = readSuiteView({ folder, tasks: join(folder, "tasks"), checkout: join(homedir(), project) }, settings);
  const isStacked = view.stacks.flat().some((id) => view.tasks[id].branch === branch);
  const gone = branch === undefined || isStacked ? undefined : whyGone(branch, view);
  if (gone !== undefined) return refuse(gone);
  const request = { at: new Date().toISOString(), ...(branch === undefined ? {} : { branch }) };
  const [{ entries, awaited, isOver, why }] = askedSuites(view, [request]);
  if (isOver) {
    console.log(`${why}\nbig tests: nothing to run`);
    return 0;
  }
  console.log(`the big tests, ${escapeControl(settings.suiteCommand)}, on:`);
  for (const entry of entries) console.log(entryText(entry));
  for (const name of awaited) console.log(`${name}: waits, its task works on it again`);
  if (!dryRun) writeWhole(folder, join(folder, suiteRequestName(new Date(request.at), process.pid)), suiteRequestText(request));
  console.log(`big tests ${dryRun ? "planned" : "asked"}`);
  return 0;
};

process.exitCode = main(process.argv.slice(2));
