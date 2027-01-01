import type { CommandModule } from "./types.ts";

// PRM-R1: a branch of the mailbox to GitHub, then its PR.
export const pr: CommandModule = {
  name: "pr",
  usage: [
    "  pr <project> <branch>...                 branches of the mailbox to GitHub, then their PRs, after one approval; main synced first (needs the split layout)",
    "  pr <project> --check [<branch>...]       the problems of these branches, or of every branch of the mailbox not in main: sends nothing, asks nothing, needs no terminal",
    "  pr <project> --sync                      GitHub's main into the checkout, then into the mailbox, and the merged branches listed",
  ],
  spec: { target: "a project name", branch: "a branch (<type>/<slug>)", branches: true, sync: true },
  options: { sync: { type: "boolean" }, check: { type: "boolean" } },
  checks: {
    options: [
      ({ syncing, command }) => (syncing && command !== "pr" ? "--sync is only for nbs pr" : null),
      ({ values, command }) => (values.check && command !== "pr" ? "--check is only for nbs pr" : null),
      ({ values, syncing }) => (values.check && syncing ? "--check and --sync can't go together" : null),
      ({ values }) => (values.check && values["dry-run"] ? "nbs pr --check has no --dry-run: it changes nothing by itself" : null),
    ],
    arguments: [
      ({ syncing, extra }) => (syncing && extra.length ? "nbs pr <project> --sync takes no branch (--sync brings main in)" : null),
      // PRM-D15: nbs pr takes one branch or a batch of them; SND-R2: --check takes none too (the whole mailbox).
      ({ syncing, command, branch, named, values }) => (command === "pr" && !syncing && !values.check && !branch ? `nbs ${named} expects a branch (<type>/<slug>) after the project` : null),
    ],
  },
};
