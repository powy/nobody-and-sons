// PRN-R12, PRM-S5: the reads and actions of nbs's user units (the timers; RMT-R1: the interface's): systemctl --user,
// the user manager's environment and unit folder, the unit files written whole. The plans are pure
// (ops/lib/prune-timer-plan.mjs, ops/lib/review-timer-plan.mjs); each step's script is a few lines on top of this.
// PRV-R9: a step may also retire an old pair (spec.oldTimer) and observe more (spec.observeMore); actions other than
// the units' go to spec.applyMore.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { dirname, isAbsolute } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./config.mjs";
import { ENGINE_LINK } from "./layout.mjs";
import { describeAction, formatPlan } from "./plan.mjs";
import { isRunning, parseManagerEnvironment, unitFolderError } from "./prune-timer-plan.mjs";

const SYSTEMCTL_TIMEOUT_MS = 30_000;

/** systemctl --user, bounded in time. */
export const systemctlUser = (...args) => spawnSync("systemctl", ["--user", ...args], { encoding: "utf8", timeout: SYSTEMCTL_TIMEOUT_MS });

/** A file's text, null when missing. */
export const readOrNull = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

/** The user's manager: null when reachable, or why not (no session bus: a sudo or cron shell, XDG_RUNTIME_DIR unset). */
export const busError = () => {
  const probe = systemctlUser("show", "--property=Version");
  if (probe.error) return probe.error.message;
  return probe.status === 0 ? null : (probe.stderr.trim().split("\n")[0] || `systemctl --user exited with ${probe.status}`);
};

// PRN-D16: the folder the user manager reads its units from is its own environment's.
const managerEnvironment = () => {
  const shown = systemctlUser("show-environment");
  return shown.status === 0 ? parseManagerEnvironment(shown.stdout) : process.env;
};

/** A timer's state as the manager says it: enabled, active; null each when the manager can't be asked. */
const timerState = (timer, unreachable) => ({
  enabled: unreachable ? null : systemctlUser("is-enabled", timer).stdout.trim() === "enabled",
  active: unreachable ? null : systemctlUser("is-active", timer).stdout.trim() === "active",
});

// What every step of the user's units reads.
const observe = (engineFile, unreachable, folderError) => ({
  ...(folderError ? { unitFolderError: folderError } : {}),
  linger: existsSync(`/var/lib/systemd/linger/${userInfo().username}`),
  uid: process.getuid(),
  engine: existsSync(`${ENGINE_LINK}/${engineFile}`),
  ...(unreachable ? { busError: unreachable } : {}),
});

const writeWhole = (path, content) => {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  rmSync(temporary, { force: true });
  try {
    writeFileSync(temporary, content, { flag: "wx", mode: 0o644 });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
};

const ran = (result, what) => {
  if (result.error || result.status !== 0) throw new Error(`${what} failed: ${result.error?.message ?? result.stderr.trim()}`);
};

const apply = async (action, applyMore) => {
  switch (action.type) {
    case "writeUserUnit":
      return writeWhole(action.path, action.content);
    case "userDaemonReload":
      return ran(systemctlUser("daemon-reload"), "systemctl --user daemon-reload");
    case "enableUserTimer":
      return ran(systemctlUser("enable", "--now", action.unit), `systemctl --user enable --now ${action.unit}`);
    case "restartUserTimer":
      return ran(systemctlUser("restart", action.unit), `systemctl --user restart ${action.unit}`);
    case "enableUserUnits":
      return ran(systemctlUser("enable", "--now", ...action.units), `systemctl --user enable --now ${action.units.join(" ")}`);
    case "restartUserUnits":
      // RMT-R1: a command started meanwhile may hold the restart longer than this waits.
      return ran(systemctlUser("restart", "--no-block", ...action.units), `systemctl --user restart --no-block ${action.units.join(" ")}`);
    case "disableUserTimer":
      return ran(systemctlUser("disable", "--now", action.unit), `systemctl --user disable --now ${action.unit}`);
    case "resetFailedUserUnit":
      // Only a mark in the manager's list: its result changes nothing.
      return systemctlUser("reset-failed", action.unit);
    case "removeUserUnit":
      return rmSync(action.path, { force: true });
    default:
      if (applyMore) return applyMore(action);
      throw new Error(`unknown action type: ${action.type}`);
  }
};

const observeTimer = (paths, timer, unreachable) => ({ service: readOrNull(paths.service), timer: readOrNull(paths.timer), ...timerState(timer, unreachable) });

/**
 * PRV-R9: an old pair's facts: its files there, its timer enabled or running, its service running (null when
 * the manager can't be asked).
 */
const observeOld = ({ paths, timer, service }, unreachable) => ({
  service: existsSync(paths.service),
  timer: existsSync(paths.timer),
  ...timerState(timer, unreachable),
  // Review of PRV-S4: a oneshot service runs as "activating" (isRunning).
  serviceActive: unreachable ? null : isRunning(systemctlUser("is-active", service).stdout),
});

/**
 * The step of a user timer, or of other units of the user's (no `timer`: observeMore reads them), whole: its options,
 * the host's config, the manager's environment, the plan shown, then applied; an action that fails ends the step (exit 1), nothing after it done.
 * @param {{step: string, timer?: string, engineFile: string, pathsOf: (env: object, home: string) => {service: string, timer: string},
 *   wantOf: (base: {hostName: string, paths: object, oldPaths: object|null, dryRun: boolean, config: object}) => object,
 *   plan: (want: object, facts: object) => object,
 *   oldTimer?: {timer: string, service: string, pathsOf: (env: object, home: string) => {service: string, timer: string}},
 *   observeMore?: (want: object, base: {config: object, busError: string|null}) => object | Promise<object>, applyMore?: (action: object) => unknown}} spec oldTimer: a pair retired by
 *   this step (PRV-R9), observed as facts.old; observeMore: more facts; applyMore: the actions not about units
 * @returns {Promise<number>} the exit code
 */
export const runUserTimerStep = async (spec) => {
  const usage = `Usage: node ops/${spec.step}.mjs [--host <name>] [--dry-run]`;
  let values;
  try {
    ({ values } = parseArgs({ args: process.argv.slice(2), options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } }));
  } catch (error) {
    console.error(`${error.message}\n${usage}`);
    return 2;
  }
  if (values.help) {
    console.error(usage);
    return 0;
  }
  const hostName = hostNameFrom(values.host, hostname());
  const loaded = loadConfig(fileURLToPath(new URL("../../config/", import.meta.url)), hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const dryRun = Boolean(values["dry-run"]);
  const unreachable = busError();
  const env = unreachable ? process.env : managerEnvironment();
  const home = env.HOME && isAbsolute(env.HOME) ? env.HOME : homedir();
  const paths = spec.pathsOf(env, home);
  const oldPaths = spec.oldTimer ? spec.oldTimer.pathsOf(env, home) : null;
  const want = spec.wantOf({ hostName, paths, oldPaths, dryRun, config: loaded.config });
  const facts = {
    ...observe(spec.engineFile, unreachable, unreachable ? null : unitFolderError(env)),
    ...(spec.timer ? observeTimer(paths, spec.timer, unreachable) : {}),
    ...(oldPaths ? { old: observeOld({ paths: oldPaths, timer: spec.oldTimer.timer, service: spec.oldTimer.service }, unreachable) } : {}),
    ...(spec.observeMore ? await spec.observeMore(want, { config: loaded.config, busError: unreachable }) : {}),
  };
  const plan = spec.plan(want, facts);
  console.log(formatPlan(`${spec.step}: host ${hostName}${dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (dryRun) return 0;
  for (const action of plan.actions) {
    console.log(`- ${describeAction(action)}`);
    try {
      await apply(action, spec.applyMore);
    } catch (error) {
      // Review of PRV-S4: said as move-user-state says it, never a stack trace.
      console.error(`  failed: ${error.message}\nNothing after this step was done; fix the cause, then run again.`);
      return 1;
    }
  }
  return 0;
};
