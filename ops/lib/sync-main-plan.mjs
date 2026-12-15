// FLW-S1 (FLW-R1, FLW-R2, FLW-D9): GitHub's main brought into every mailbox by a user timer, through PRM-R3's sync and
// ADR-0025's password-free wrapper: the mailbox's main read from its files, the projects a run covers, the run's log,
// and the timer's units and plan. Pure; the run is ops/sync-main.mjs, the timer's step ops/sync-main-timer.mjs.
import { ENGINE_LINK, NODE_BIN, usesWorkspaces } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { planUserTimer, unitPaths } from "./prune-timer-plan.mjs";

const UNIT = "nbs-sync-main";
export const SYNC_MAIN_TIMER = `${UNIT}.timer`;
const SYNC_MAIN_SERVICE = `${UNIT}.service`;
const SHA = /^[0-9a-f]{40}$/;

/**
 * FLW-R1: the mailbox's main from its files, as the user (group factory) reads them, never by running git there
 * (ADR-0015): the loose ref when there is one (newer than packed-refs), else packed-refs' exact line; null otherwise.
 * @param {string|null} loose refs/heads/main's text, or null when missing
 * @param {string|null} packed packed-refs' text, or null when missing
 */
export const mailboxMainSha = (loose, packed) => {
  if (loose !== null) {
    const value = loose.trim();
    return SHA.test(value) ? value : null;
  }
  const line = (packed ?? "").split("\n").find((entry) => entry.split(" ")[1] === "refs/heads/main");
  const value = line?.split(" ")[0];
  return value && SHA.test(value) ? value : null;
};

/**
 * FLW-R1: git's environment for a run nobody watches: no terminal prompt, and ssh in batch mode unless the user set
 * their own command (a key of theirs). A missing credential then fails at once, said in the log.
 */
export const unattendedGitEnv = (env) => ({
  ...env,
  GIT_TERMINAL_PROMPT: "0",
  ...(env.GIT_SSH_COMMAND ? {} : { GIT_SSH_COMMAND: "ssh -o BatchMode=yes" }),
});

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
 * @param {{project: string, ok: boolean, moved?: boolean, sha?: string, error?: string}[]} results
 */
export const syncReport = (results) => ({
  lines: results.flatMap((result) => {
    if (!result.ok) return [`${result.project}: ${result.error}`];
    return result.moved ? [`${result.project}: the mailbox's main is now GitHub's main, ${result.sha}`] : [];
  }),
  exitCode: results.every((result) => result.ok) ? 0 : 1,
});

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
