import type { CommandModule } from "./types.ts";

export const factory: CommandModule = {
  name: "factory",
  usage: ["  factory init|update                      set up or update the factory on this machine (install-host, vm-firewall, base image)"],
  spec: { actions: ["init", "update"] },
};
