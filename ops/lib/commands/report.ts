// nbs report times: what the command line takes, and its run.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { workspacePaths } from "../layout.mjs";
import type { TaskTimes } from "../report-times.ts";
import { parseTaskTimes, timesReport, timesText } from "../report-times.ts";
import { oneLine } from "../review-report-plan.mjs";

type OptionValues = Record<string, string | boolean | undefined>;
type OptionContext = { values: OptionValues; command: string; action: string | undefined; named: string };

const isDay = (text: unknown): boolean => {
  if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  // Some engines roll 2026-02-30 over to March: the day must come back as it was typed.
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(text);
};

const isTimes = ({ command, action }: OptionContext): boolean => command === "report" && action === "times";

export const report = {
  name: "report",
  usage: ["  report times <project> [--since <date>] [--json]  the time each item took, its attempts summed, from the last hourly copy (reads only; --since: a day, YYYY-MM-DD, UTC)"],
  spec: { actions: ["times"], target: "a project name" },
  options: { since: { type: "string" }, json: { type: "boolean" } },
  checks: {
    /** Each one: why the command line is refused, or null. Run for every command. */
    options: [
      (context: OptionContext) => (context.values.since !== undefined && !isTimes(context) ? "--since is only for nbs report times" : null),
      (context: OptionContext) => (context.values.json && !isTimes(context) ? "--json is only for nbs report times" : null),
      ({ values, command, named }: OptionContext) => (values["dry-run"] && command === "report" ? `nbs ${named} has no --dry-run: it changes nothing by itself` : null),
      ({ values }: OptionContext) => (values.since !== undefined && !isDay(values.since) ? `--since expects a day (YYYY-MM-DD): ${JSON.stringify(values.since)}` : null),
    ],
  },
};

/** What nbs.mjs gives this run. Wider than it reads (hostName, dryRun): the shape meant for every command module. */
type RunContext = {
  config: { hostName: string; projects: { name: string }[]; [key: string]: unknown };
  commandLine: { target?: string; [field: string]: unknown };
  say: (line: string) => void;
  complain: (line: string) => void;
  hostName: string;
  dryRun: boolean;
};

/** Prints the report, as text or as one JSON value; returns the exit status. Reads the state copy only. */
export const run = async ({ config, commandLine, say, complain }: RunContext): Promise<number> => {
  // Imported here, not at the top: nbs-plan.mjs loads this module (a cycle), and parsing a command line needs
  // none of review-io.mjs's git and gh modules.
  const { declaredProject } = await import("../nbs-plan.mjs");
  const { readTasks } = await import("../review-io.mjs");
  const project = commandLine.target ?? "";
  const found = declaredProject(config, project);
  if (!found.ok) {
    complain(`Cannot continue: "${project}" is not ${found.stop}`);
    return 1;
  }
  const folder = join(workspacePaths(config, project).state, "tasks");
  try {
    // readTasks takes a folder it can't list for an empty one: said here instead.
    readdirSync(folder);
  } catch (error) {
    const missing = error instanceof Error && "code" in error && error.code === "ENOENT";
    complain(`Cannot continue: no task files of ${project} read at ${folder}: ${missing ? "the hourly copy hasn't brought any yet" : oneLine(error)}`);
    return 1;
  }
  const { tasks, notes }: { tasks: TaskTimes[]; notes: string[] } = readTasks(folder, parseTaskTimes);
  const since = typeof commandLine.since === "string" ? commandLine.since : null;
  const times = timesReport({ project, since, tasks, notes: notes.map((note) => oneLine(note)) });
  if (commandLine.json) say(JSON.stringify(times, null, 2));
  else timesText(times).forEach((line) => say(line));
  return 0;
};
