#!/usr/bin/env node
// Prunes the factory's disks by the keep rules of the config's `prune` section (spec docs/specs/PRN-pruning.md).
// Targets: base-images (IMG-R17 with prune.baseImages.keepNewest), ui-runs (the interface's run logs, PRN-R5),
// removed-vms (PRN-R6, reported only). A
// target that can't be read safely is not pruned and fails the run; the others go on (PRN-D6). Runs as you, through
// libvirt (group libvirt), like build-base-image. A real run that prunes base images holds the pool's lock (PRN-R3,
// PRN-D12); a dry run changes nothing and takes no lock (PRN-D4). Each run writes its report to
// <state>/nbs/prune/last.json (PRN-R7).
//
// Usage: node ops/prune.mjs [--host <name>] [--dry-run] [--only <target>]
import { realpathSync, statfsSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { applyPoolAction, lockPool, observePrune, observeRemovedVms } from "./lib/image-pool.mjs";
import { describeAction, formatPlan } from "./lib/plan.mjs";
import { TARGETS, composePrune, forbiddenFolders, isRemoval, needsPoolLock, oldRootGuard, parsePruneArgs, pruneReport, refusedReport } from "./lib/prune-plan.mjs";
import { movedFromRecord, userStatePaths } from "./lib/layout.mjs";
import { readRecordText } from "./lib/moved-record-io.ts";
import { userStateRefusal } from "./lib/user-state.mjs";
import { planRunLogs } from "./lib/prune-runs-plan.mjs";
import { applyRunLogsAction, observeRunLogs } from "./lib/run-logs.mjs";
import { planPrune } from "./lib/prune-images-plan.mjs";
import { planRemovedVms } from "./lib/prune-removed-plan.mjs";
import { writeReportIn } from "./lib/prune-state.mjs";
import { parsePoolPath } from "./lib/base-image-plan.mjs";
import { LIBVIRT_URI, tool } from "./lib/libvirt.mjs";

// PRN-S3 review: every libvirt read of prune is timed: a stuck libvirtd stops its target, never the run or the lock.
const virshRead = (...args) => tool("virsh", ["--connect", LIBVIRT_URI, ...args], { timeoutMs: 120_000 });

const USAGE = `Usage: node ops/prune.mjs [--host <name>] [--dry-run] [--only ${TARGETS.join("|")}]`;

const firstLine = (error) => (error.stderr?.toString().trim() || error.message).split("\n")[0];

// The guard (PRN-R10) compares path text: every folder is given as its real path.
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

const notReadable = (reason) => ({ stops: [reason], actions: [], notes: [], freedBytes: 0 });

/** The base-images target: its plan, from the pool's folder and libvirt's VMs (IMG-R17, PRN-R1). */
const baseImages = (config, forbiddenDirs) => {
  let poolPath;
  try {
    poolPath = parsePoolPath(virshRead("pool-dumpxml", config.libvirtPool));
  } catch (error) {
    return { target: "base-images", plan: notReadable(`libvirt pool ${config.libvirtPool}: ${firstLine(error)}`), allowedDirs: [], forbiddenDirs };
  }
  if (!poolPath) return { target: "base-images", plan: notReadable(`libvirt pool ${config.libvirtPool} has no folder`), allowedDirs: [], forbiddenDirs };
  const folder = real(poolPath);
  try {
    const plan = planPrune(observePrune(config.libvirtPool, folder), { keepNewest: config.prune.baseImages.keepNewest });
    return { target: "base-images", plan, allowedDirs: [folder], forbiddenDirs };
  } catch (error) {
    return { target: "base-images", plan: notReadable(`cannot read the pool folder ${folder}: ${firstLine(error)}`), allowedDirs: [folder], forbiddenDirs };
  }
};

/** The ui-runs target: the interface's run logs, by prune.uiRuns (PRN-R5). */
const uiRuns = (config, forbiddenDirs) => {
  const folder = real(userStatePaths(config, process.env, homedir()).uiRuns);
  try {
    const plan = planRunLogs(observeRunLogs(folder), config.prune.uiRuns, Date.now());
    return { target: "ui-runs", plan, allowedDirs: [folder], forbiddenDirs };
  } catch (error) {
    return { target: "ui-runs", plan: notReadable(`cannot read the run logs' folder ${folder}: ${firstLine(error)}`), allowedDirs: [folder], forbiddenDirs };
  }
};

/** The removed-vms target: the VM files of projects gone from the host config, reported only (PRN-R6, PRN-R11). */
const removedVms = (config, forbiddenDirs) => {
  let poolPath;
  try {
    poolPath = parsePoolPath(virshRead("pool-dumpxml", config.libvirtPool));
  } catch (error) {
    return { target: "removed-vms", plan: notReadable(`libvirt pool ${config.libvirtPool}: ${firstLine(error)}`), allowedDirs: [], forbiddenDirs };
  }
  if (!poolPath) return { target: "removed-vms", plan: notReadable(`libvirt pool ${config.libvirtPool} has no folder`), allowedDirs: [], forbiddenDirs };
  const folder = real(poolPath);
  try {
    const plan = planRemovedVms(observeRemovedVms(folder), { projects: config.projects.map((project) => project.name), now: new Date() });
    // Nothing to remove: no folder is allowed (PRN-R10), so any removal would be refused; the pool is only observed.
    return { target: "removed-vms", plan, allowedDirs: [], observedDirs: [folder], forbiddenDirs };
  } catch (error) {
    return { target: "removed-vms", plan: notReadable(`cannot read the pool folder ${folder}: ${firstLine(error)}`), allowedDirs: [], observedDirs: [folder], forbiddenDirs };
  }
};

/** Each target's observer: its plan and the folders it may remove in (PRN-R10). One per name of TARGETS. */
const OBSERVERS = { "base-images": baseImages, "ui-runs": uiRuns, "removed-vms": removedVms };

/** How each kind of action is applied. */
const apply = (action) => (action.type === "removeRunLogs" ? applyRunLogsAction(action) : applyPoolAction(action));

/** Each filesystem's use, as df counts it: used = (blocks − bfree) × bsize, free = what an unprivileged user may use. */
const diskUse = (path) => {
  try {
    const stats = statfsSync(path);
    return [{ path, totalBytes: stats.blocks * stats.bsize, usedBytes: (stats.blocks - stats.bfree) * stats.bsize, freeBytes: stats.bavail * stats.bsize }];
  } catch {
    return [];
  }
};

/** Applies the actions in order; stops at the first failure. Returns the removals that went and the error, if any. */
const applyTracked = async (actions) => {
  const done = [];
  for (const [index, action] of actions.entries()) {
    console.log(`[${index + 1}/${actions.length}] ${describeAction(action)}`);
    try {
      await apply(action);
      if (isRemoval(action)) done.push(action);
    } catch (error) {
      console.error(`\nFailed: ${firstLine(error)}\nWhat was removed before stays removed; run again: the plan is computed afresh.`);
      return { done, applyError: firstLine(error) };
    }
  }
  return { done, applyError: null };
};

/** Writes the run's report (PRN-R7); returns 1 when it can't, undefined otherwise. */
const saveReport = (config, report) => {
  try {
    // LAY-R6: the report in the user's state folder (the instance folder's state/ with the split layout).
    const refusal = userStateRefusal(config);
    if (refusal) throw new Error(refusal);
    writeReportIn(userStatePaths(config, process.env, homedir()).prune, report);
    return undefined;
  } catch (error) {
    console.error(`cannot write the report: ${firstLine(error)}`);
    return 1;
  }
};

const applyUnlessDry = async (dryRun, actions) => {
  if (dryRun || actions.length === 0) return { done: [], applyError: null };
  console.log("");
  return applyTracked(actions);
};

const main = async () => {
  const commandLine = parsePruneArgs(process.argv.slice(2));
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
  const config = loaded.config;
  // LAY-D8: the old root of the move, never pruned in; a record that can't be read stops here.
  const guard = oldRootGuard(readRecordText(movedFromRecord(config)));
  if (!guard.ok) {
    console.error(guard.reason);
    return saveReport(config, refusedReport({ at: new Date(), dryRun: commandLine.dryRun, reason: guard.reason })) ?? 1;
  }
  // PRN-R3, PRN-D4: observed under the lock, so the plan can't go stale before it is applied.
  const lock = commandLine.dryRun || !needsPoolLock(commandLine.only) ? { ok: true } : lockPool(config.libvirtPool, "prune");
  if (!lock.ok) {
    console.error(lock.message);
    return saveReport(config, refusedReport({ at: new Date(), dryRun: false, reason: lock.message })) ?? 1;
  }
  const forbiddenDirs = forbiddenFolders(config, homedir(), guard.from).map(real);
  const results = commandLine.only.map((target) => OBSERVERS[target](config, forbiddenDirs));
  const plan = composePrune(results);
  console.log(formatPlan(`prune: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  const { done, applyError } = await applyUnlessDry(commandLine.dryRun, plan.actions);
  // PRN-R7: each folder a target touched, once (removed-vms only observes the pool).
  const disks = [...new Set(results.flatMap((result) => [...result.allowedDirs, ...(result.observedDirs ?? [])]))].flatMap(diskUse);
  const report = pruneReport({ at: new Date(), dryRun: commandLine.dryRun, results, done, applyError, disks });
  return saveReport(config, report) ?? (report.failed ? 1 : 0);
};

process.exitCode = await main();
