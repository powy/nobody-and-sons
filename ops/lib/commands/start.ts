import type { CommandModule } from "./types.ts";

export const start: CommandModule = {
  name: "start",
  usage: ["  start <project>                          start the work: the VM (if memory allows), main updated, the director"],
  spec: { target: "a project name" },
};
