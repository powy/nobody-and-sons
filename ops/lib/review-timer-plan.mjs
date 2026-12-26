// PRM-S5 (PRM-R6, PRM-D7, PRM-D19), PRV-S4 (PRV-R9): the hourly systemd user timer that runs the review job, nbs review
// prepare --new, as the user: its units and its plan (pure), shared with the prune timer's (ops/lib/prune-timer-plan.mjs).
// The plan also retires the old nbs-meeting pair and renames <state>/meetings/ to <state>/reviews/ (PRV-D9). The reads
// and systemctl --user are in ops/lib/user-timer-io.mjs.
import { ENGINE_LINK, NODE_BIN } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { PREPARE_BUSY } from "./prepare-review.ts";
import { planUserTimer, unitPaths, userUnitStops } from "./prune-timer-plan.mjs";
import { planReviewsRename } from "./user-state-move.ts";

const UNIT = "nbs-review";
export const REVIEW_TIMER = `${UNIT}.timer`;
const REVIEW_SERVICE = `${UNIT}.service`;
/** PRV-R9: the pair's name before PRV-S4, removed by nbs factory update. */
const OLD_UNIT = "nbs-meeting";
export const OLD_TIMER = `${OLD_UNIT}.timer`;
export const OLD_SERVICE = `${OLD_UNIT}.service`;

/** PRM-S5: where the review timer's units live (the user manager's folder, as the prune timer's). */
export const reviewTimerPaths = (env, home) => unitPaths(env, home, UNIT);
/** PRV-R9: where the old pair was written, the same folder. */
export const oldTimerPaths = (env, home) => unitPaths(env, home, OLD_UNIT);

/**
 * PRM-D7, PRM-D19: the units. The service runs the installed engine's nbs review prepare --new (a report only when a
 * checks record arrived; it never pushes, never uses sudo); the timer fires every hour at 20 past, after the factory's
 * hourly copy (OnCalendar=hourly, a pass of at most 15 minutes). A missed hour is not caught up: the next one reads the
 * same copy, newer.
 */
export const reviewUnits = ({ hostName }) => ({
  service: [
    "[Unit]",
    "Description=nbs review prepare --new: a report when a checks record arrived (PRM-R6)",
    "",
    "[Service]",
    "Type=oneshot",
    `ExecStart=${NODE_BIN} ${ENGINE_LINK}/ops/nbs.mjs review prepare --new --host ${hostName}`,
    "Nice=10",
    "NoNewPrivileges=yes",
    // It reads files and writes a report: fifteen minutes is a hung read, not a slow one.
    "TimeoutStartSec=15min",
    // PRV-D6: refused because another prepare holds the lock: not a failure of the unit.
    `SuccessExitStatus=${PREPARE_BUSY}`,
    "",
  ].join("\n"),
  timer: [
    "[Unit]",
    "Description=nbs review job, hourly after the copy (PRM-D7)",
    "",
    "[Timer]",
    "OnCalendar=*-*-* *:20:00",
    `Unit=${REVIEW_SERVICE}`,
    "",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n"),
});

/**
 * PRV-R9: the old pair retired: its timer stopped and disabled when it runs, its files removed (on any layout: the new
 * pair is only for the split one), and its service's failed mark cleared whenever anything is retired (a run refused
 * while the update ran fails it, even after the step looked: review of PRV-S4; clearing a mark that isn't there does
 * nothing).
 * @param {{service: boolean, timer: boolean, enabled: boolean|null, active: boolean|null}} old
 */
const retireOldPair = (old, paths) => {
  const disable = old.enabled || old.active ? [{ type: "disableUserTimer", unit: OLD_TIMER }] : [];
  const removals = [
    ...(old.service ? [{ type: "removeUserUnit", path: paths.service }] : []),
    ...(old.timer ? [{ type: "removeUserUnit", path: paths.timer }] : []),
  ];
  if (!disable.length && !removals.length) return [];
  return [...disable, { type: "resetFailedUserUnit", unit: OLD_SERVICE }, ...removals];
};

/**
 * PRV-D9: what must end before <state>/meetings is renamed: the old service's run (a prepare of the old engine, which
 * would make the folder again) and any prepare holding the folder's lock.
 */
const busyStops = (old, reports) => [
  ...(old.serviceActive ? [`${OLD_SERVICE} is running (a prepare of the old engine, which writes into ${reports.from}): wait for it to end (systemctl --user status ${OLD_SERVICE}), then run again`] : []),
  ...(reports.lock?.holder ? [`${reports.lock.holder}; it writes into ${reports.from}`] : []),
  ...(reports.lock?.unreadable ? [`the prepare lock in ${reports.from} can't be read (${reports.lock.unreadable}): check it (a prepare may be running), then run again`] : []),
];

/**
 * PRM-S5, PRV-R9: what puts the review timer in place (pure): the old pair stopped and removed, then the reports' folder
 * renamed (PRV-D9: before the new timer can write there), then the new pair written and enabled, one reload. Both
 * folders there, or a prepare still running into the old one: refused, nothing changed. On the old layout nbs review
 * can't run (not the split layout): the new pair isn't installed, and that is said.
 * @param {{hostName: string, paths: {service: string, timer: string}, oldPaths: {service: string, timer: string},
 *   reports: {what: string, from: string, to: string}|null, dryRun: boolean, workspaces: boolean}} want
 * @param {object} facts as planPruneTimer's; engine: the installed engine has ops/review-timer.mjs; old: the old pair
 *   (serviceActive: its service running); reports: the rename's facts (as move-user-state's) and lock (the old
 *   folder's prepare lock: {holder} described when live, {unreadable} with why, or null), null on the old layout
 */
export const planReviewTimer = (want, facts) => {
  const old = facts.old ?? { service: false, timer: false, enabled: false, active: false };
  const retire = retireOldPair(old, want.oldPaths);
  if (!want.workspaces) {
    const notes = ["nbs review needs the split layout (ADR-0015, PRM-D12): the review timer is not installed on the old layout; run nbs factory update again after the move to the split layout (LAY-S5)"];
    const guards = retire.length ? userUnitStops("review-timer", facts) : [];
    if (guards.length) return { ...emptyPlan(), stops: guards, notes };
    const removed = retire.some((action) => action.type === "removeUserUnit");
    return { ...emptyPlan(), actions: [...retire, ...(removed ? [{ type: "userDaemonReload" }] : [])], notes };
  }
  const rename = want.reports && facts.reports ? planReviewsRename(want.reports, facts.reports) : emptyPlan();
  const busy = rename.actions.length ? busyStops(old, { from: want.reports.from, lock: facts.reports.lock }) : [];
  const timer = planUserTimer({ step: "review-timer", engineFile: "ops/review-timer.mjs", timer: REVIEW_TIMER, units: reviewUnits }, want, facts, [...retire, ...rename.actions]);
  const stops = [...rename.stops, ...busy, ...timer.stops];
  // Review of PRV-S4 (risk 5): an interface started before reads the old folder until restarted.
  const renamed = rename.actions.length ? [`${want.reports.from} is renamed ${want.reports.to}: restart nbs ui if it is running (it reads the reports' folder when it starts)`] : [];
  // Review of PRV-S4 (risk, round 3): nothing to rename, the old job left to end; if it fails, its mark stays listed.
  const stillRunning = old.serviceActive && retire.length ? [`${OLD_SERVICE} is still running and ends on its own; if systemctl --user --failed lists it afterwards: systemctl --user reset-failed ${OLD_SERVICE}`] : [];
  if (stops.length) return { ...emptyPlan(), stops, notes: [...rename.notes, ...timer.notes] };
  return { ...timer, notes: [...rename.notes, ...renamed, ...stillRunning, ...timer.notes] };
};
