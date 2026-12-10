// PRM-S5 (PRM-R6, PRM-D7, PRM-D19): the hourly systemd user timer that runs the meeting job, nbs meeting prepare --new,
// as the user: its units and its plan (pure), shared with the prune timer's (ops/lib/prune-timer-plan.mjs). The reads
// and systemctl --user are in ops/lib/user-timer-io.mjs.
import { ENGINE_LINK, NODE_BIN } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { planUserTimer, unitPaths } from "./prune-timer-plan.mjs";

const UNIT = "nbs-meeting";
export const MEETING_TIMER = `${UNIT}.timer`;
const MEETING_SERVICE = `${UNIT}.service`;

/** PRM-S5: where the meeting timer's units live (the user manager's folder, as the prune timer's). */
export const meetingTimerPaths = (env, home) => unitPaths(env, home, UNIT);

/**
 * PRM-D7, PRM-D19: the units. The service runs the installed engine's nbs review prepare --new (REV-S5; the unit names keep
 * "meeting") (a report only when a
 * checks record arrived; it never pushes, never uses sudo); the timer fires every hour at 20 past, after the factory's
 * hourly copy (OnCalendar=hourly, a pass of at most 15 minutes). A missed hour is not caught up: the next one reads the
 * same copy, newer.
 */
export const meetingUnits = ({ hostName }) => ({
  service: [
    "[Unit]",
    "Description=nbs meeting prepare --new: a report when a checks record arrived (PRM-R6)",
    "",
    "[Service]",
    "Type=oneshot",
    `ExecStart=${NODE_BIN} ${ENGINE_LINK}/ops/nbs.mjs review prepare --new --host ${hostName}`,
    "Nice=10",
    "NoNewPrivileges=yes",
    // It reads files and writes a report: fifteen minutes is a hung read, not a slow one.
    "TimeoutStartSec=15min",
    "",
  ].join("\n"),
  timer: [
    "[Unit]",
    "Description=nbs meeting job, hourly after the copy (PRM-D7)",
    "",
    "[Timer]",
    "OnCalendar=*-*-* *:20:00",
    `Unit=${MEETING_SERVICE}`,
    "",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n"),
});

/**
 * PRM-S5: what puts the meeting timer in place (pure). On the old layout nbs meeting can't run (not the split layout):
 * nothing is installed, and that is said.
 * @param {{hostName: string, paths: {service: string, timer: string}, dryRun: boolean, workspaces: boolean}} want
 * @param {object} facts as planPruneTimer's; engine: the installed engine has ops/meeting-timer.mjs
 */
export const planMeetingTimer = (want, facts) =>
  want.workspaces
    ? planUserTimer({ step: "meeting-timer", engineFile: "ops/meeting-timer.mjs", timer: MEETING_TIMER, units: meetingUnits }, want, facts)
    : { ...emptyPlan(), notes: ["nbs meeting needs the split layout (ADR-0015, PRM-D12): the meeting timer is not installed on the old layout; run nbs factory update again after the move to the split layout (LAY-S5)"] };

// PRV-S4 contract (stubs until built): the review timer's names and the old pair's.
export const REVIEW_TIMER = MEETING_TIMER;
export const reviewTimerPaths = meetingTimerPaths;
export const reviewUnits = meetingUnits;
export const planReviewTimer = planMeetingTimer;
export const OLD_TIMER = MEETING_TIMER;
export const oldTimerPaths = meetingTimerPaths;
