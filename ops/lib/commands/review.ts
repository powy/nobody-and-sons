import type { CommandModule } from "./types.ts";

// PRM-R6: the review, by hand: prepare (the report) and push (the user's pushes to the backup repo).
// PRM-D19: --new, the timer's run: every project (or the one named), a report only when a checks record arrived.
// REV-S5: once nbs meeting (the old name, kept by nbs-plan).
// PRV-R2: --no-copy, a prepare without the hourly pass first. PRV-R3: no project, every declared one.
export const review: CommandModule = {
  name: "review",
  usage: [
    "  review prepare [<project>] [--no-copy]   the review report of every project (or one): the work brought back first (the hourly pass), then the report (pushes nothing)",
    "  review prepare [<project>] --new         the same, for every project (or one), only when a checks record arrived (the hourly timer's run)",
    "  review push <project>                    the backup push and draft PRs on the backup repo for ready branches",
    "  meeting ...                              the old name of review: still works, says so",
  ],
  spec: { actions: ["prepare", "push"], target: "a project name", onlyNew: "prepare", noCopy: "prepare", anyTarget: "prepare" },
  options: { new: { type: "boolean" }, "no-copy": { type: "boolean" } },
  checks: {
    options: [
      ({ values, command, action }) => (values.new && !(command === "review" && action === "prepare") ? "--new is only for nbs review prepare" : null),
      ({ values, command, action }) => (values["no-copy"] && !(command === "review" && action === "prepare") ? "--no-copy is only for nbs review prepare" : null),
      // PRV-D4: the timer's run never starts the pass.
      ({ values }) => (values["no-copy"] && values.new ? "--no-copy goes without --new: the --new run never refreshes the copy" : null),
    ],
  },
};
