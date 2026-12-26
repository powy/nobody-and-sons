import { isTaskId } from "../correct-plan.mjs";
import type { CommandModule, CommandRun } from "./types.ts";

// FLW-R7: a remark (or a blocked task's answer) into the director's corrections/ folder.
export const correct: CommandModule = {
  name: "correct",
  usage: ["  correct <project> <task id> [--file <path>]  a review remark, or a blocked task's answer, for the director (the text from --file, standard input, or $VISUAL/$EDITOR)"],
  spec: { target: "a project name", taskId: "a task id" },
  options: { file: { type: "string" } },
  checks: {
    options: [({ values, command }) => (values.file !== undefined && command !== "correct" ? "--file is only for nbs correct" : null)],
    arguments: [
      ({ command, taskId, named }) => (command === "correct" && !taskId ? `nbs ${named} expects a task id after the project` : null),
      ({ command, taskId }) =>
        command === "correct" && taskId !== undefined && !isTaskId(taskId) ? `not a task id (lowercase letters and digits, single dashes, at most 63): ${JSON.stringify(taskId)}` : null,
    ],
  },
};

export const run: CommandRun = async ({ config, commandLine, say, complain, dryRun }) => {
  // Imported here, not at the top: see CommandRun.
  const { isatty } = await import("node:tty");
  const { declaredProject } = await import("../nbs-plan.mjs");
  const { runCorrect } = await import("../correct-io.mjs");
  const found = declaredProject(config, commandLine.target);
  if (!found.ok) {
    complain(`Cannot continue: "${commandLine.target}" is not ${found.stop}`);
    return 1;
  }
  return runCorrect(config, found.project, commandLine.taskId, commandLine.file, {
    dryRun,
    clock: () => new Date(),
    // Review FLW-F1: isatty, never process.stdin (that stream makes a pipe non-blocking: EAGAIN on a slow writer).
    stdinIsTerminal: isatty(0),
    environment: process.env,
    say,
    complain,
  });
};
