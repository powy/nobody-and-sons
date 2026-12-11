#!/usr/bin/env node
// Installs the daily systemd user timer that runs prune as you (spec docs/specs/PRN-pruning.md, PRN-R12, PRN-D16):
// ~/.config/systemd/user/nbs-prune.service and nbs-prune.timer, then systemctl --user daemon-reload and
// enable --now. Idempotent: a second run plans nothing. A step of nbs factory init|update; install-host enables
// linger, so the timer runs while you are logged out.
// Usage: node ops/prune-timer.mjs [--host <name>] [--dry-run]
import { PRUNE_TIMER, planPruneTimer, stateHomeOf, userUnitPaths } from "./lib/prune-timer-plan.mjs";
import { runUserTimerStep } from "./lib/user-timer-io.mjs";

process.exitCode = await runUserTimerStep({
  step: "prune-timer",
  timer: PRUNE_TIMER,
  engineFile: "ops/prune.mjs",
  pathsOf: userUnitPaths,
  // PRN-D15: the installing session's state folder, which the page reads too.
  wantOf: ({ hostName, paths, dryRun }) => ({ hostName, stateHome: stateHomeOf(process.env), paths, dryRun }),
  plan: planPruneTimer,
});
