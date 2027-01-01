// PRN-R12 (PRN-D8, PRN-D16): the daily systemd user timer that runs prune as the user: its units and the plan that
// puts them in place (pure); the plan is shared by the review timer (PRM-S5, ops/lib/review-timer-plan.mjs). The
// reads and systemctl --user are in ops/lib/user-timer-io.mjs.
import { isAbsolute, join } from "node:path";
import { ENGINE_LINK, NODE_BIN } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";

const UNIT = "nbs-prune";
export const PRUNE_TIMER = `${UNIT}.timer`;
const PRUNE_SERVICE = `${UNIT}.service`;

/** PRN-D16: the user manager's environment, from systemctl --user show-environment (KEY=VALUE lines). */
export const parseManagerEnvironment = (text) =>
  Object.fromEntries(
    String(text)
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );

/**
 * PRN-S7 review: why the manager's unit folder can't be known, or null: systemd shell-quotes a value with special
 * characters ($'…' or "…"), and a guess would put the units where the manager never reads.
 */
export const unitFolderError = (env) => {
  const quoted = ["XDG_CONFIG_HOME", "HOME"].find((key) => /^(\$'|")/.test(env[key] ?? ""));
  return quoted ? `your user manager's ${quoted} has special characters (${env[quoted]}): its unit folder can't be known for sure; set a plain path, then run again` : null;
};

/** PRN-D16: the state folder the unit carries: the session's XDG_STATE_HOME when absolute (PRN-D15), else none. */
export const stateHomeOf = (env) => (env.XDG_STATE_HOME && isAbsolute(env.XDG_STATE_HOME) ? env.XDG_STATE_HOME : null);

/**
 * PRN-R12: where the user's units live, from the user manager's environment (PRN-D16: the folder it reads, not the
 * installing shell's): $XDG_CONFIG_HOME when absolute, else ~/.config (systemd's own rule).
 */
export const userUnitPaths = (env, home) => unitPaths(env, home, UNIT);

/** PRM-S5: the same folder, for any of nbs's user timers (<unit>.service and <unit>.timer). */
export const unitPaths = (env, home, unit) => {
  const config = env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home, ".config");
  const folder = join(config, "systemd", "user");
  return { service: join(folder, `${unit}.service`), timer: join(folder, `${unit}.timer`) };
};

/** A value systemd reads as is in Environment= or ExecStart= (no quoting, no specifier, no space). */
export const PLAIN_PATH = /^\/[A-Za-z0-9._/-]*$/;

/**
 * PRN-R12, PRN-D16: the units. The service runs the installed engine's prune (what was merged and installed, never a
 * working checkout) with the factory's Node, for real, at low priority; with the installing session's state folder
 * when it has one (PRN-D15: the page reads the same). The timer: daily, a missed day caught up at the next start.
 */
export const pruneUnits = ({ hostName, stateHome }) => ({
  service: [
    "[Unit]",
    "Description=nbs prune: removes what the keep rules allow (PRN-R12)",
    "",
    "[Service]",
    "Type=oneshot",
    `ExecStart=${NODE_BIN} ${ENGINE_LINK}/ops/prune.mjs --host ${hostName}`,
    // PRN-D15: the page's state folder, never one the user manager has of its own.
    ...(stateHome ? [`Environment=XDG_STATE_HOME=${stateHome}`] : ["UnsetEnvironment=XDG_STATE_HOME"]),
    "Nice=10",
    "IOSchedulingClass=idle",
    "NoNewPrivileges=yes",
    // A real prune waits for no one (a held pool lock refuses it): two hours is a hung tool, not a slow one.
    "TimeoutStartSec=2h",
    "",
  ].join("\n"),
  timer: [
    "[Unit]",
    "Description=nbs prune, daily (PRN-R12)",
    "",
    "[Timer]",
    "OnCalendar=*-*-* 04:30:00",
    "RandomizedDelaySec=30min",
    "Persistent=true",
    `Unit=${PRUNE_SERVICE}`,
    "",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n"),
});

/** PRN-R12: what the user should know when `what` (a unit of theirs) may stop at their logout; linger null: can't be told. */
export const lingerNotes = (linger, what = "the timer") => {
  if (linger === true) return [];
  if (linger === false) return [`linger is off for you: ${what} runs only while you are logged in, until nbs factory update (install-host) enables it`];
  return [`whether linger is on for you can't be told: without it ${what} runs only while you are logged in (nbs factory update enables it)`];
};

/**
 * PRN-R12: what puts the timer in place (pure): each unit written when it differs, the manager reloaded, the timer
 * enabled and started, or restarted when it changed while running; nothing when all is in place.
 * @param {{hostName: string, stateHome: string|null, paths: {service: string, timer: string}, dryRun: boolean}} want
 * @param {{service: string|null, timer: string|null, enabled: boolean|null, active: boolean|null, linger: boolean|null,
 *   uid: number, engine: boolean, busError?: string}} facts engine: the installed engine has ops/prune.mjs
 */
export const planPruneTimer = (want, facts) => {
  if (facts.uid !== 0 && want.stateHome && !PLAIN_PATH.test(want.stateHome))
    return { ...emptyPlan(), stops: [`XDG_STATE_HOME (${JSON.stringify(want.stateHome)}) has characters systemd would need quoted: set a plain absolute path, or unset it, then run again`] };
  return planUserTimer({ step: "prune-timer", engineFile: "ops/prune.mjs", timer: PRUNE_TIMER, units: pruneUnits }, want, facts);
};

/**
 * PRV-R9 (review of PRV-S4): whether a unit runs, from `systemctl is-active`'s word: a oneshot service runs as
 * "activating", never "active"; stopping and reloading are running too.
 */
export const isRunning = (word) => ["active", "activating", "deactivating", "reloading", "refreshing"].includes(String(word).trim());

/**
 * PRN-R12, PRV-R9: what any change to the user's units needs: not root, the unit folder known, the user manager
 * reachable. The stops, or none.
 */
export const userUnitStops = (step, facts) => {
  if (facts.uid === 0) return [`${step} installs units of your own user manager: run it as you, not as root (CMD-R3)`];
  if (facts.unitFolderError) return [facts.unitFolderError];
  if (facts.busError) return [`systemctl --user can't reach your user manager (${facts.busError}): run this from your own login session (XDG_RUNTIME_DIR set), then again`];
  return [];
};

/**
 * PRN-R12, PRM-S5: the plan of any of nbs's user timers (pure).
 * @param {{step: string, engineFile: string, timer: string, units: (want: object) => {service: string, timer: string}}} spec
 * @param {object[]} [prior] PRV-R9: actions before the units are written (an old pair's retirement); a unit file they
 *   remove makes the manager reload, once, with the writes
 */
export const planUserTimer = (spec, want, facts, prior = []) => {
  const guards = userUnitStops(spec.step, facts);
  if (guards.length) return { ...emptyPlan(), stops: guards };
  // PRN-D16: the timer runs the installed engine: missing (none yet, or older than this code), it would fail each time.
  const engineMissing = facts.engine ? null : `the installed engine has no ${spec.engineFile} (none yet, or older than this code)`;
  if (engineMissing && !want.dryRun) return { ...emptyPlan(), stops: [`${engineMissing}: run nbs factory update (install-host installs the engine), then again`] };
  const units = spec.units(want);
  const writes = [
    ...(facts.service === units.service ? [] : [{ type: "writeUserUnit", path: want.paths.service, content: units.service }]),
    ...(facts.timer === units.timer ? [] : [{ type: "writeUserUnit", path: want.paths.timer, content: units.timer }]),
  ];
  const timerChanged = facts.timer !== units.timer;
  const running = facts.enabled === true && facts.active === true;
  const start = running ? (timerChanged && facts.timer !== null ? [{ type: "restartUserTimer", unit: spec.timer }] : []) : [{ type: "enableUserTimer", unit: spec.timer }];
  const reload = writes.length || prior.some((action) => action.type === "removeUserUnit");
  return {
    ...emptyPlan(),
    actions: [...prior, ...writes, ...(reload ? [{ type: "userDaemonReload" }] : []), ...start],
    notes: [...(engineMissing ? [`${engineMissing}: install-host, which runs first in nbs factory init|update, installs it`] : []), ...lingerNotes(facts.linger)],
  };
};
