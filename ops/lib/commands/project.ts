import type { CommandModule } from "./types.ts";

export const project: CommandModule = {
  name: "project",
  usage: [
    "  project init|update <owner/repo|name>    set up or update a project (add-project, create-vm, authorize-vm, vm-log-key, provision-vm)",
    "  project remove <project>                 delete the VM and its disk files, only once the mailbox holds every branch of it (needs the split layout)",
  ],
  spec: { actions: ["init", "update", "remove"], target: "a GitHub address (owner/repo) or a project name" },
};
