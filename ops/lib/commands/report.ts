// nbs report times: what the command line takes, and its run.
import { join } from "node:path";
import { workspacePaths } from "../layout.mjs";
import type { TaskTimes } from "../report-times.ts";
import { parseTaskTimes, timesReport, timesText } from "../report-times.ts";
import { oneLine } from "../review-report-plan.mjs";
import type { CheckContext, CommandModule, CommandRun } from "./types.ts";

const isDay = (text: unknown): boolean => {
  if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  // Some engines roll 2026-02-30 over to March: the day must come back as it was typed.
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(text);
};

const isTimes = ({ command, action }: CheckContext): boolean => command === "report" && action === "times";

export const report: CommandModule = {
  name: "report",
  usage: ["  report times <project> [--since <date>] [--json]  the time each item took, its attempts summed, from the last hourly copy (reads only; --since: a day, YYYY-MM-DD, UTC)"],
  spec: { actions: ["times"], target: "a project name" },
  options: { since: { type: "string" }, json: { type: "boolean" } },
  checks: {
    options: [
      (context) => (context.values.since !== undefined && !isTimes(context) ? "--since is only for nbs report times" : null),
      // SND-R4: nbs pr --check takes it too.
      (context) => (context.values.json && !isTimes(context) && !(context.command === "pr" && context.values.check) ? "--json is only for nbs report times and nbs pr --check" : null),
      ({ values, command, named }) => (values["dry-run"] && command === "report" ? `nbs ${named} has no --dry-run: it changes nothing by itself` : null),
      ({ values }) => (values.since !== undefined && !isDay(values.since) ? `--since expects a day (YYYY-MM-DD): ${JSON.stringify(values.since)}` : null),
    ],
  },
};

/** Prints the report, as text or as one JSON value; returns the exit status. Reads the state copy only. */
export const run: CommandRun = async ({ config, commandLine, say, complain }) => {
  // Imported here, not at the top: see CommandRun.
  const { readdirSync } = await import("node:fs");
  const { declaredProject } = await import("../nbs-plan.mjs");
  const { readTasks } = await import("../review-io.mjs");
  const project = commandLine.target ?? "";
  const found = declaredProject(config, project);
  if (!found.ok) {
    complain(`Cannot continue: "${project}" is not ${found.stop}`);
    return 1;
  }
  const { state } = workspacePaths(config, project);
  const folder = join(state, "tasks");
  try {
    // readTasks takes a folder it can't list for an empty one: said here instead.
    readdirSync(folder);
  } catch (error) {
    const missing = error instanceof Error && "code" in error && error.code === "ENOENT";
    complain(`Cannot continue: no task files of ${project} read at ${folder}: ${missing ? "the hourly copy hasn't brought any yet" : oneLine(error)}`);
    return 1;
  }
  const { tasks, notes }: { tasks: TaskTimes[]; notes: string[] } = readTasks(state, parseTaskTimes);
  const since = typeof commandLine.since === "string" ? commandLine.since : null;
  const times = timesReport({ project, since, tasks, notes: notes.map((note) => oneLine(note)) });
  if (commandLine.json) say(JSON.stringify(times, null, 2));
  else timesText(times).forEach((line) => say(line));
  return 0;
};
