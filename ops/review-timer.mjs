#!/usr/bin/env node
// Installs the hourly systemd user timer that runs the review job as you (spec docs/specs/PRM-pr-and-meetings.md,
// PRM-R6, PRM-D7, PRM-D19; docs/specs/PRV-prepare-review.md, PRV-R9): ~/.config/systemd/user/nbs-review.service and
// nbs-review.timer, at 20 past each hour (after the hourly copy), running the installed engine's `nbs review prepare
// --new`: a report only when a checks record arrived; never a push. Before that, it retires the old pair
// (nbs-meeting.{service,timer}: stopped, disabled, removed) and renames <state>/meetings/ to <state>/reviews/ (PRV-D9:
// refused while both exist, or while a prepare still writes into the old one). Nothing installed on the old layout
// (nbs review needs the split layout). Idempotent. The last step of nbs factory init|update.
// Usage: node ops/review-timer.mjs [--host <name>] [--dry-run]
import { homedir } from "node:os";
import { join } from "node:path";
import { usesWorkspaces } from "./lib/layout.mjs";
import { lockHeldBy } from "./lib/pool-lock.mjs";
import { PREPARE_LOCK, preparingMessage } from "./lib/prepare-review.ts";
import { OLD_SERVICE, OLD_TIMER, oldTimerPaths, planReviewTimer, REVIEW_TIMER, reviewTimerPaths } from "./lib/review-timer-plan.mjs";
import { applyUserStateAction, observeUserMove } from "./lib/user-state-move-io.ts";
import { reviewsRename } from "./lib/user-state-move.ts";
import { runUserTimerStep } from "./lib/user-timer-io.mjs";

/** PRV-D9: a live prepare's lock in the old folder, described; an unreadable one is said (and stops, as held). */
const lockHolderIn = (folder) => {
  const path = join(folder, PREPARE_LOCK);
  try {
    const holder = lockHeldBy(path);
    return holder ? preparingMessage(holder) : null;
  } catch (error) {
    return `its lock ${path} can't be read (${String(error.message).split("\n")[0]})`;
  }
};

process.exitCode = await runUserTimerStep({
  step: "review-timer",
  timer: REVIEW_TIMER,
  engineFile: "ops/review-timer.mjs",
  pathsOf: reviewTimerPaths,
  oldTimer: { timer: OLD_TIMER, service: OLD_SERVICE, pathsOf: oldTimerPaths },
  // PRV-D9: the reports' folder under its old name, renamed as move-user-state renames it (the state folder's paths
  // don't depend on HOME with the split layout; null on the old layout).
  wantOf: ({ hostName, paths, oldPaths, dryRun, config }) => ({ hostName, paths, oldPaths, dryRun, workspaces: usesWorkspaces(config), reports: reviewsRename(config, process.env, homedir()) }),
  observeMore: (want) => ({ reports: want.reports ? { ...observeUserMove(want.reports), lockHolder: lockHolderIn(want.reports.from) } : null }),
  applyMore: applyUserStateAction,
  plan: planReviewTimer,
});
