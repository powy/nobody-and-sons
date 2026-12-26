import type { CommandModule } from "./types.ts";

export const stop: CommandModule = {
  name: "stop",
  usage: ["  stop <project>                           stop the work: the director (asked to wrap up first), its branches pushed to the host, logs pulled, VM shut down"],
  spec: { target: "a project name" },
};
