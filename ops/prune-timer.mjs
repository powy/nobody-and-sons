#!/usr/bin/env node
// Installs the daily systemd user timer that runs prune as you (spec docs/specs/PRN-pruning.md, PRN-R12, PRN-D16):
// ~/.config/systemd/user/nbs-prune.service and nbs-prune.timer, then systemctl --user daemon-reload and
// enable --now. Idempotent: a second run plans nothing. The last step of nbs factory init|update; install-host
// enables linger, so the timer runs while you are logged out.
// Usage: node ops/prune-timer.mjs [--host <name>] [--dry-run]
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { dirname, isAbsolute } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { ENGINE_LINK } from "./lib/layout.mjs";
import { describeAction, formatPlan } from "./lib/plan.mjs";
import { PRUNE_TIMER, parseManagerEnvironment, planPruneTimer, stateHomeOf, unitFolderError, userUnitPaths } from "./lib/prune-timer-plan.mjs";

const USAGE = "Usage: node ops/prune-timer.mjs [--host <name>] [--dry-run]";
const SYSTEMCTL_TIMEOUT_MS = 30_000;

const systemctlUser = (...args) => spawnSync("systemctl", ["--user", ...args], { encoding: "utf8", timeout: SYSTEMCTL_TIMEOUT_MS });

const readOrNull = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

// The user's manager: reachable or why not (no session bus: a sudo or cron shell, XDG_RUNTIME_DIR unset).
const busError = () => {
  const probe = systemctlUser("show", "--property=Version");
  if (probe.error) return probe.error.message;
  return probe.status === 0 ? null : (probe.stderr.trim().split("\n")[0] || `systemctl --user exited with ${probe.status}`);
};

// PRN-D16: the folder the user manager reads its units from is its own environment's.
const managerEnvironment = () => {
  const shown = systemctlUser("show-environment");
  return shown.status === 0 ? parseManagerEnvironment(shown.stdout) : process.env;
};
const pathsOf = (env) => userUnitPaths(env, env.HOME && isAbsolute(env.HOME) ? env.HOME : homedir());

const observe = (paths, unreachable, folderError) => {
  return {
    ...(folderError ? { unitFolderError: folderError } : {}),
    service: readOrNull(paths.service),
    timer: readOrNull(paths.timer),
    enabled: unreachable ? null : systemctlUser("is-enabled", PRUNE_TIMER).stdout.trim() === "enabled",
    active: unreachable ? null : systemctlUser("is-active", PRUNE_TIMER).stdout.trim() === "active",
    linger: existsSync(`/var/lib/systemd/linger/${userInfo().username}`),
    uid: process.getuid(),
    engine: existsSync(`${ENGINE_LINK}/ops/prune.mjs`),
    ...(unreachable ? { busError: unreachable } : {}),
  };
};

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

const apply = (action) => {
  switch (action.type) {
    case "writeUserUnit":
      return writeWhole(action.path, action.content);
    case "userDaemonReload":
      return ran(systemctlUser("daemon-reload"), "systemctl --user daemon-reload");
    case "enableUserTimer":
      return ran(systemctlUser("enable", "--now", action.unit), `systemctl --user enable --now ${action.unit}`);
    case "restartUserTimer":
      return ran(systemctlUser("restart", action.unit), `systemctl --user restart ${action.unit}`);
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

const main = () => {
  let values;
  try {
    ({ values } = parseArgs({ args: process.argv.slice(2), options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } }));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    console.error(USAGE);
    return 0;
  }
  const hostName = hostNameFrom(values.host, hostname());
  const loaded = loadConfig(fileURLToPath(new URL("../config/", import.meta.url)), hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const dryRun = Boolean(values["dry-run"]);
  const unreachable = busError();
  const env = unreachable ? process.env : managerEnvironment();
  const paths = pathsOf(env);
  const plan = planPruneTimer({ hostName, stateHome: stateHomeOf(process.env), paths, dryRun }, observe(paths, unreachable, unreachable ? null : unitFolderError(env)));
  console.log(formatPlan(`prune-timer: host ${hostName}${dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (dryRun) return 0;
  for (const action of plan.actions) {
    console.log(`- ${describeAction(action)}`);
    apply(action);
  }
  return 0;
};

process.exitCode = main();
