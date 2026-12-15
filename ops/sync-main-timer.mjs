#!/usr/bin/env node
// Installs the systemd user timer that brings GitHub's main into every mailbox as you (spec
// docs/specs/FLW-follow-main-and-corrections.md, FLW-R1, FLW-D9): ~/.config/systemd/user/nbs-sync-main.service and
// nbs-sync-main.timer, every 15 minutes, running the installed engine's ops/sync-main.mjs. Nothing installed on the old
// layout (no mailboxes' bundles). Idempotent. The last step of nbs factory init|update.
// Usage: node ops/sync-main-timer.mjs [--host <name>] [--dry-run]
import { usesWorkspaces } from "./lib/layout.mjs";
import { SYNC_MAIN_TIMER, planSyncMainTimer, syncMainTimerPaths } from "./lib/sync-main-plan.mjs";
import { runUserTimerStep } from "./lib/user-timer-io.mjs";

process.exitCode = await runUserTimerStep({
  step: "sync-main-timer",
  timer: SYNC_MAIN_TIMER,
  engineFile: "ops/sync-main.mjs",
  pathsOf: syncMainTimerPaths,
  wantOf: ({ hostName, paths, dryRun, config }) => ({ hostName, paths, dryRun, workspaces: usesWorkspaces(config) }),
  plan: planSyncMainTimer,
});
