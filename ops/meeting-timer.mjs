#!/usr/bin/env node
// Installs the hourly systemd user timer that runs the meeting job as you (spec docs/specs/PRM-pr-and-meetings.md,
// PRM-R6, PRM-D7, PRM-D19): ~/.config/systemd/user/nbs-meeting.service and nbs-meeting.timer, at 20 past each hour
// (after the hourly copy), running the installed engine's `nbs meeting prepare --new`: a report only when a checks
// record arrived; never a push. Nothing on the old layout (nbs meeting needs the split layout). Idempotent. The last
// step of nbs factory init|update.
// Usage: node ops/meeting-timer.mjs [--host <name>] [--dry-run]
import { usesWorkspaces } from "./lib/layout.mjs";
import { MEETING_TIMER, meetingTimerPaths, planMeetingTimer } from "./lib/meeting-timer-plan.mjs";
import { runUserTimerStep } from "./lib/user-timer-io.mjs";

process.exitCode = runUserTimerStep({
  step: "meeting-timer",
  timer: MEETING_TIMER,
  engineFile: "ops/meeting-timer.mjs",
  pathsOf: meetingTimerPaths,
  wantOf: ({ hostName, paths, dryRun, config }) => ({ hostName, paths, dryRun, workspaces: usesWorkspaces(config) }),
  plan: planMeetingTimer,
});
