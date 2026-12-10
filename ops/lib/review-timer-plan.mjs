// PRM-S5 (PRM-R6, PRM-D7, PRM-D19), PRV-S4 (PRV-R9): the hourly systemd user timer that runs the review job, nbs review
// prepare --new, as the user: its units and its plan (pure), shared with the prune timer's (ops/lib/prune-timer-plan.mjs).
// The plan also retires the old nbs-meeting pair and renames <state>/meetings/ to <state>/reviews/ (PRV-D9). The reads
// and systemctl --user are in ops/lib/user-timer-io.mjs.
import { ENGINE_LINK, NODE_BIN } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { planUserTimer, unitPaths } from "./prune-timer-plan.mjs";
import { planReviewsRename } from "./user-state-move.ts";

const UNIT = "nbs-review";
export const REVIEW_TIMER = `${UNIT}.timer`;
const REVIEW_SERVICE = `${UNIT}.service`;
/** PRV-R9: the pair's name before PRV-S4, removed by nbs factory update. */
const OLD_UNIT = "nbs-meeting";
export const OLD_TIMER = `${OLD_UNIT}.timer`;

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
 * PRV-R9: the old pair retired: its timer stopped and disabled when it runs, its files removed (on any layout: the
 * new pair is only for the split one).
 * @param {{service: boolean, timer: boolean, enabled: boolean|null, active: boolean|null}} old
 */
const retireOldPair = (old, paths) => [
  ...(old.enabled || old.active ? [{ type: "disableUserTimer", unit: OLD_TIMER }] : []),
  ...(old.service ? [{ type: "removeUserUnit", path: paths.service }] : []),
  ...(old.timer ? [{ type: "removeUserUnit", path: paths.timer }] : []),
];

/**
 * PRM-S5, PRV-R9: what puts the review timer in place (pure): the old pair stopped and removed, then the reports' folder
 * renamed (PRV-D9: before the new timer can write there), then the new pair written and enabled. Both folders there:
 * refused, nothing changed. On the old layout nbs review can't run (not the split layout): the new pair isn't
 * installed, and that is said.
 * @param {{hostName: string, paths: {service: string, timer: string}, oldPaths: {service: string, timer: string},
 *   reports: {what: string, from: string, to: string}|null, dryRun: boolean, workspaces: boolean}} want
 * @param {object} facts as planPruneTimer's; engine: the installed engine has ops/review-timer.mjs; old: the old pair;
 *   reports: the rename's facts (as move-user-state's), null on the old layout
 */
export const planReviewTimer = (want, facts) => {
  const old = facts.old ?? { service: false, timer: false, enabled: false, active: false };
  const retire = retireOldPair(old, want.oldPaths);
  const removed = retire.some((action) => action.type === "removeUserUnit");
  if (!want.workspaces) {
    return {
      ...emptyPlan(),
      actions: [...retire, ...(removed ? [{ type: "userDaemonReload" }] : [])],
      notes: ["nbs review needs the split layout (ADR-0015, PRM-D12): the review timer is not installed on the old layout; run nbs factory update again after the move to the split layout (LAY-S5)"],
    };
  }
  const rename = want.reports && facts.reports ? planReviewsRename(want.reports, facts.reports) : emptyPlan();
  const timer = planUserTimer({ step: "review-timer", engineFile: "ops/review-timer.mjs", timer: REVIEW_TIMER, units: reviewUnits }, want, facts);
  const stops = [...rename.stops, ...timer.stops];
  if (stops.length) return { ...emptyPlan(), stops, notes: [...rename.notes, ...timer.notes] };
  // One reload, after the writes (planUserTimer's) or for the removals alone.
  const reloads = timer.actions.some((action) => action.type === "userDaemonReload");
  const writes = timer.actions.filter((action) => action.type === "writeUserUnit");
  const after = timer.actions.filter((action) => action.type !== "writeUserUnit" && action.type !== "userDaemonReload");
  return {
    ...emptyPlan(),
    actions: [...retire, ...rename.actions, ...writes, ...(reloads || removed ? [{ type: "userDaemonReload" }] : []), ...after],
    notes: [...rename.notes, ...timer.notes],
  };
};
