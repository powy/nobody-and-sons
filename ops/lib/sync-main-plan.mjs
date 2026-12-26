// FLW-S1 (FLW-R1, FLW-R2, FLW-D9): GitHub's main brought into every mailbox by a user timer, through PRM-R3's sync and
// ADR-0025's password-free wrapper: the projects a run covers, the run's log, and the timer's units and plan. Pure;
// the run is ops/sync-main.mjs, the timer's step ops/sync-main-timer.mjs. The sync's own pieces (the mailbox's main,
// git's unattended environment) are PRM-R3's, in ops/lib/pr-sync-plan.mjs.
import { ENGINE_LINK, NODE_BIN, usesWorkspaces } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { movedWords } from "./pr-sync-plan.mjs";
import { planUserTimer, unitPaths } from "./prune-timer-plan.mjs";

export { mailboxMainSha, unattendedGitEnv } from "./pr-sync-plan.mjs";

const UNIT = "nbs-sync-main";
export const SYNC_MAIN_TIMER = `${UNIT}.timer`;
const SYNC_MAIN_SERVICE = `${UNIT}.service`;

/**
 * FLW-R1: the projects a run covers: every declared one with a checkout (main is fetched there); one without is said.
 * The old layout has no mailboxes' bundles (ADR-0015): none.
 * @param {Object<string, boolean>} checkouts project name → its checkout exists
 */
export const syncTargets = (config, checkouts) => {
  if (!usesWorkspaces(config)) return { projects: [], notes: ["the sync of main needs the split layout: the bundles live in exchange/<project>/ (ADR-0015)"] };
  const names = config.projects.map((project) => project.name);
  return {
    projects: names.filter((name) => checkouts[name]),
    notes: names.filter((name) => !checkouts[name]).map((name) => `${name}: no checkout, skipped (clone the project there first)`),
  };
};

/**
 * FLW-R1: the run's log, one line per project that changed or failed (an unchanged main says nothing); any failure
 * fails the run, so the unit shows as failed.
 * @param {{project: string, ok: boolean, moved?: boolean, sha?: string|null, mailbox?: string|null, error?: string}[]} results
 */
export const syncReport = (results) => ({
  lines: results.flatMap((result) => {
    if (!result.ok) return [`${result.project}: ${result.error}`];
    return result.moved ? [`${result.project}: ${movedWords(result.sha, result.mailbox)}`] : [];
  }),
  exitCode: results.every((result) => result.ok) ? 0 : 1,
});

/**
 * FLW-D23: whether to say now that main can't be brought, and what to remember: once per pair of commits (GitHub's
 * main, null when not reached, and the mailbox's), whatever the words, which may change at each run. A failure before
 * either is known is always said; a sync that goes through forgets.
 * @param {{github: string|null, mailbox: string|null}|null} previous what was remembered
 * @param {{ok: boolean, github?: string|null, mailbox?: string|null}} result the sync's
 */
export const mainHeld = (previous, result) => {
  if (result.ok) return { say: false, remember: null };
  const { github = null, mailbox = null } = result;
  if (github === null && mailbox === null) return { say: true, remember: null };
  return { say: previous?.github !== github || previous.mailbox !== mailbox, remember: { github, mailbox } };
};

/**
 * FLW-R1: the dry run's line for one project: the main it would bring, or that there is nothing to bring.
 * @param {string} project
 * @param {{github?: string|null, mailbox?: string|null}} mains
 */
export const wouldBringLine = (project, { github, mailbox }) =>
  mailbox === github
    ? `(dry run) ${project}: the mailbox's main is already GitHub's main, ${github}`
    : `(dry run) ${project}: would bring GitHub's main ${github} to the mailbox (its main is ${mailbox ?? "missing or unreadable"})`;

/** FLW-R1: where the timer's units live (the user manager's folder, as the other timers'). */
export const syncMainTimerPaths = (env, home) => unitPaths(env, home, UNIT);

/**
 * FLW-R1, FLW-D9: the units. The service runs the installed engine's sync of every project; it calls sudo -n for the
 * take, so it has no NoNewPrivileges. The timer: every 15 minutes, a missed run not caught up (the next one fetches
 * the same main, newer).
 */
export const syncMainUnits = ({ hostName }) => ({
  service: [
    "[Unit]",
    "Description=nbs sync-main: GitHub's main into each mailbox (FLW-R1)",
    "",
    "[Service]",
    "Type=oneshot",
    `ExecStart=${NODE_BIN} ${ENGINE_LINK}/ops/sync-main.mjs --host ${hostName}`,
    "Nice=10",
    // A fetch per project: ten minutes is a hung network, not a slow one.
    "TimeoutStartSec=10min",
    "",
  ].join("\n"),
  timer: [
    "[Unit]",
    "Description=nbs sync of main, every 15 minutes (FLW-R1)",
    "",
    "[Timer]",
    "OnCalendar=*:0/15",
    `Unit=${SYNC_MAIN_SERVICE}`,
    "",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n"),
});

/**
 * FLW-R1: what puts the timer in place (pure), as the other user timers; on the old layout nothing, and that is said.
 * @param {{hostName: string, paths: {service: string, timer: string}, dryRun: boolean, workspaces: boolean}} want
 */
export const planSyncMainTimer = (want, facts) => {
  if (!want.workspaces) return { ...emptyPlan(), notes: ["the sync of main needs the split layout (ADR-0015): its timer is not installed on the old layout"] };
  return planUserTimer({ step: "sync-main-timer", engineFile: "ops/sync-main.mjs", timer: SYNC_MAIN_TIMER, units: syncMainUnits }, want, facts);
};
