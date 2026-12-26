import type { CommandModule } from "./types.ts";

// PRM-R1: a branch of the mailbox to GitHub, then its PR.
export const pr: CommandModule = {
  name: "pr",
  usage: [
    "  pr <project> <branch>...                 branches of the mailbox to GitHub, then their PRs, after one approval; main synced first (needs the split layout)",
    "  pr <project> --sync                      GitHub's main into the checkout, then into the mailbox, and the merged branches listed",
  ],
  spec: { target: "a project name", branch: "a branch (<type>/<slug>)", branches: true, sync: true },
  options: { sync: { type: "boolean" } },
  checks: {
    options: [({ syncing, command }) => (syncing && command !== "pr" ? "--sync is only for nbs pr" : null)],
    arguments: [
      ({ syncing, extra }) => (syncing && extra.length ? "nbs pr <project> --sync takes no branch (--sync brings main in)" : null),
      // PRM-D15: nbs pr takes one branch or a batch of them.
      ({ syncing, command, branch, named }) => (command === "pr" && !syncing && !branch ? `nbs ${named} expects a branch (<type>/<slug>) after the project` : null),
    ],
  },
};
