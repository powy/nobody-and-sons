#!/usr/bin/env node
// Moves one project's mailbox and archive from the old layout, under the old root given by --from, into its
// exchange/<project>/ (spec docs/specs/WS-workspaces.md, WS-R10, WS-S5a; spec docs/specs/LAY-layout.md, LAY-R8,
// LAY-S5a): a rename on one filesystem; across filesystems a copy, its check, then a rename, the old copy left for the
// user. Stops before any change while the project's VM runs or the hourly pass does. Safe to run again; a target the
// move's record lists as moved is done (LAY-D9). migrate-layout runs it through sudo for each project.
//
// Usage: node ops/move-workspace.mjs <project> --from <old root> [--host <name>] [--dry-run]
//   With sudo: sudo /opt/nbs/node/bin/node ops/move-workspace.mjs <project> --from <old root>
import { spawnSync } from "node:child_process";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { findProject, workspaceFolders } from "./lib/add-project-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { movedFromRecord, usesWorkspaces } from "./lib/layout.mjs";
import { applyPlan, isRoot, observePath, readAccounts, run, SECURE_PATH } from "./lib/host.mjs";
import { HOURLY_SERVICE, HOURLY_TIMER } from "./lib/hourly-units.mjs";
import { readInstanceRecord } from "./lib/instance-record-io.mjs";
import { domainState } from "./lib/libvirt.mjs";
import { readRecordText } from "./lib/moved-record-io.ts";
import { applyMoveAction, observeMoves } from "./lib/move-workspace-io.mjs";
import { planMoveProject, stagingFolder, stagingLock, stagingLockStops } from "./lib/move-workspace-plan.mjs";
import { fromStops } from "./lib/moved-record.ts";
import { emptyPlan, formatPlan } from "./lib/plan.mjs";
import { releaseLock, takeLock } from "./lib/pool-lock.mjs";
import { vmName } from "./lib/vm-content.mjs";

const USAGE = "Usage: node ops/move-workspace.mjs <project> --from <old root> [--host <name>] [--dry-run]";

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { from: { type: "string" }, host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
    if (values.help) return { ok: true, help: true };
    if (positionals.length !== 1) return { ok: false, error: "expected exactly one project name" };
    return { ok: true, project: positionals[0], from: values.from, host: values.host, dryRun: Boolean(values["dry-run"]), help: false };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

/** The VM's state; null without such a VM; "unknown" when libvirt can't tell (fails closed). */
const vmState = (project) => domainState(vmName(project));

// A oneshot service is "activating" while it runs: every state but inactive and failed counts as running.
const IDLE_STATES = ["inactive", "failed"];

/** Whether the hourly pass runs: true, false, or null when systemd can't tell (fails closed). */
const hourlyActive = () => {
  const result = spawnSync("systemctl", ["show", "-p", "ActiveState", "--value", HOURLY_SERVICE], { encoding: "utf8", env: { PATH: SECURE_PATH, LANG: "C.UTF-8" } });
  const state = result.status === 0 ? result.stdout.trim() : "";
  return state === "" ? null : !IDLE_STATES.includes(state);
};

/** Whether the hourly timer is active (so the run holds it and starts it again at the end). */
const timerActive = () => spawnSync("systemctl", ["is-active", "--quiet", HOURLY_TIMER], { env: { PATH: SECURE_PATH } }).status === 0;

const observe = (config, project, from) => {
  const accounts = readAccounts();
  return {
    from,
    record: readRecordText(movedFromRecord(config)),
    passwd: accounts.passwd,
    // LAY-D10: and root's staging folder for the copies.
    paths: Object.fromEntries([...workspaceFolders(config, project), stagingFolder(config)].map((path) => [path, observePath(path, accounts)])),
    instanceRecord: readInstanceRecord(accounts),
    vmState: vmState(project),
    hourlyActive: hourlyActive(),
    moves: observeMoves(config, project, { from }),
  };
};

const main = async () => {
  const commandLine = parseCommandLine(process.argv.slice(2));
  if (!commandLine.ok || commandLine.help) {
    console.error(commandLine.ok ? USAGE : `${commandLine.error}\n${USAGE}`);
    return commandLine.ok ? 0 : 2;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(fileURLToPath(new URL("../config/", import.meta.url)), hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const found = findProject(loaded.config, commandLine.project);
  if (!found.ok) {
    console.log(formatPlan(`move-workspace ${commandLine.project}: host ${hostName}`, found.plan));
    return 1;
  }
  // Review of LAY-S5a (risk-5): --from checked before anything is observed as root.
  const wrongFrom = usesWorkspaces(loaded.config) ? fromStops(loaded.config, commandLine.from) : [];
  if (wrongFrom.length) {
    console.log(formatPlan(`move-workspace ${commandLine.project}: host ${hostName}`, { ...emptyPlan(), stops: wrongFrom }));
    return 1;
  }
  // Re-review of LAY-S5a (2): a real run holds root's lock from before it observes until it ends: two moves at once
  // would share .nbs-move/. The pool lock's scheme (written whole, linked to its name, stale once its process is gone).
  const locking = !commandLine.dryRun && isRoot();
  if (locking) {
    const lockPath = stagingLock(loaded.config);
    let taken;
    try {
      taken = takeLock(stagingLock(loaded.config), `move-workspace ${found.project.name}`, new Date(), lockPath);
    } catch (error) {
      taken = { ok: false, error: error.message };
    }
    const lockStops = taken.error ? [`cannot take ${lockPath}: ${taken.error}`] : stagingLockStops(taken, lockPath);
    if (lockStops.length) {
      console.log(formatPlan(`move-workspace ${commandLine.project}: host ${hostName}`, { ...emptyPlan(), stops: lockStops }));
      return 1;
    }
  }
  // A real run holds the hourly timer (no pass starts mid-move), then plans from what it sees with the timer held.
  const holdTimer = !commandLine.dryRun && isRoot() && timerActive();
  const release = () => {
    if (!holdTimer) return;
    try {
      run("systemctl", ["start", HOURLY_TIMER]);
    } catch (error) {
      console.error(`\nThe hourly timer could not be started again (${error.message}): run sudo systemctl start ${HOURLY_TIMER}`);
    }
  };
  if (holdTimer) {
    run("systemctl", ["stop", HOURLY_TIMER]);
    console.error(`The hourly timer is held during the move (if this run is killed: sudo systemctl start ${HOURLY_TIMER}).`);
    // Ctrl-C or a stop: the timer is started again before leaving (a copy in progress is left as .nbs-new: the next run says so).
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
      process.once(signal, () => {
        release();
        process.exit(130);
      });
    }
  }
  try {
    // Only a declared project is observed: its name was checked when the config was parsed.
    const plan = planMoveProject(loaded.config, found.project.name, observe(loaded.config, found.project.name, commandLine.from));
    console.log(formatPlan(`move-workspace ${commandLine.project}: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
    if (plan.stops.length) return 1;
    if (commandLine.dryRun || !plan.actions.length) return 0;
    if (!isRoot()) {
      console.error("\nRun it with sudo to apply this plan (or add --dry-run). Nothing was changed.");
      return 1;
    }
    console.log("");
    return (await applyPlan(plan.actions, (action) => applyMoveAction(action))) ? 0 : 1;
  } finally {
    release();
    if (locking) releaseLock(stagingLock(loaded.config));
  }
};

process.exitCode = await main();
