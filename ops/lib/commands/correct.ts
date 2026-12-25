import { isTaskId } from "../correct-plan.mjs";
import type { CommandModule } from "./types.ts";

// FLW-R7: a remark (or a blocked task's answer) into the director's corrections/ folder.
export const correct: CommandModule = {
  name: "correct",
  usage: ["  correct <project> <task id> [--file <path>]  a review remark, or a blocked task's answer, for the director (the text from --file, standard input, or $VISUAL/$EDITOR)"],
  spec: { target: "a project name", taskId: "a task id", file: true },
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
