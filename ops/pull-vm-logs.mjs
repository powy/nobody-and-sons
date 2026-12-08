#!/usr/bin/env node
// Copies a project VM's logs and director files into the host archive (spec docs/specs/VM-project-vm.md, VM-R10).
// Runs as you, by hand, until the hourly service exists (design.md, step 6). Copies only: deletes nothing,
// on the VM or in the archive, and never changes the VM.
//
// Usage: node ops/pull-vm-logs.mjs <project> [--dest <folder>] [--host <name>] [--dry-run]
import { accessSync, constants, existsSync, lstatSync, mkdirSync, statSync, statfsSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { LEFTOVER_GIT_FILES } from "./lib/copy-filters.mjs";
import { parsePoolPath } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { vmPaths } from "./lib/create-vm-plan.mjs";
import { applyPlan, findCommand, quietly } from "./lib/host.mjs";
import { oldLayoutNote, usesWorkspaces } from "./lib/layout.mjs";
import { LIBVIRT_URI, domainAddress, tool, userKeyUsable, virsh } from "./lib/libvirt.mjs";
import { REQUIRED_TOOLS, archiveOf, historyDir, planPullLogs, pullSources, runStamp } from "./lib/pull-logs-plan.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { vmName } from "./lib/vm-content.mjs";

/** A path there, a link included (lstat: never followed). */
const pathExists = (path) => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

const USAGE = "Usage: node ops/pull-vm-logs.mjs <project> [--dest <folder>] [--host <name>] [--dry-run]";
const FAILURE_HINT = "Nothing was deleted. Fix the cause and run again: files already copied are skipped.";
// rsync exit codes that leave the other files copied: 23 partial transfer (a file unreadable), 24 files vanished.
const PARTIAL = { 23: "some files could not be read on the VM (see above)", 24: "some files vanished while copying (normal for live logs)" };
const USER_KEY = join(homedir(), ".ssh", "id_ed25519.pub");

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { dest: { type: "string" }, host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
    });
    if (!values.help && positionals.length !== 1) return { ok: false, error: "one project name expected" };
    return { ok: true, project: positionals[0], dest: values.dest ? resolve(values.dest) : null, host: values.host, dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const observeDest = (path, explicit) => ({
  path,
  explicit,
  exists: quietly(() => statSync(path).isDirectory(), false),
  writable: quietly(() => (accessSync(path, constants.W_OK), true), false),
});

// Free bytes in the filesystem that will hold path (its nearest existing parent), or null when unknown.
// The nearest folder that exists, from `path` up (the destination may not exist yet).
const existing = (candidate) => (existsSync(candidate) || candidate === dirname(candidate) ? candidate : existing(dirname(candidate)));

const freeBytes = (path) =>
  quietly(() => {
    const stats = statfsSync(existing(path));
    return stats.bavail * stats.bsize;
  }, null);

/** VM-D9: free inodes where the copy lands, or null (unread, or btrfs: no fixed count). */
const freeInodes = (path) =>
  quietly(() => {
    const stats = statfsSync(existing(path));
    return stats.files > 0 ? { free: stats.ffree, total: stats.files } : null;
  }, null);

const observe = (config, commandLine, stamp) => {
  const name = vmName(commandLine.project);
  const commands = Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, findCommand(tool)]));
  const poolPath = quietly(() => parsePoolPath(virsh("pool-dumpxml", config.libvirtPool)), null);
  const knownHostsFile = poolPath ? vmPaths(poolPath, commandLine.project).knownHosts : null;
  const destPath = commandLine.dest ?? archiveOf(config, commandLine.project);
  const domainRunning = quietly(() => tool("virsh", ["--connect", LIBVIRT_URI, "domstate", name], { quiet: true }).trim() === "running", false);
  return {
    projectName: commandLine.project,
    commands,
    domainRunning,
    address: domainRunning ? domainAddress(name) : null,
    knownHostsFile,
    knownHostsExists: poolPath ? existsSync(knownHostsFile) : false,
    poolError: poolPath ? null : "not found, not readable, or not a directory pool",
    userKeyUsable: userKeyUsable(USER_KEY, commands),
    dest: { ...observeDest(destPath, Boolean(commandLine.dest)), workspace: usesWorkspaces(config) },
    freeBytes: freeBytes(destPath),
    freeInodes: freeInodes(destPath),
    historyPath: historyDir(destPath, stamp),
    historyExists: existsSync(historyDir(destPath, stamp)),
    existingDirs: pullSources(commandLine.project)
      .map((source) => `${destPath}/${source.to}`)
      .filter((dir) => existsSync(dir)),
    // VM-Q8: any of git's command files left by an older copy; a link counts too (lstat, never followed).
    gitConfigCopied: LEFTOVER_GIT_FILES.some((name) => pathExists(join(destPath, "state", ".git", name))),
  };
};

const applyPullAction = async (action) => {
  switch (action.type) {
    case "makeDir":
      return mkdirSync(action.path, { recursive: true, mode: 0o750 });
    case "pullFromVm":
      try {
        return tool("rsync", action.args, { capture: false });
      } catch (error) {
        if (!PARTIAL[error.status]) throw new Error(`rsync failed (exit ${error.status ?? "unknown"})`);
        console.log(`  warning: ${PARTIAL[error.status]}`);
        return error.status === 23 ? "partial" : undefined;
      }
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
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
  // WS-R9: a host that hasn't moved to the workspaces is told once.
  const note = oldLayoutNote(loaded.config);
  if (note) console.error(`Note: ${note}`);
  const stamp = runStamp(new Date());
  const plan = planPullLogs(loaded.config, observe(loaded.config, commandLine, stamp), stamp);
  console.log(formatPlan(`pull-vm-logs ${commandLine.project}: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is copied, the VM is not contacted)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun) return 0;
  console.log("");
  // A partial copy (rsync 23) doesn't stop the other sources, but the run ends with exit 1.
  const results = [];
  const done = await applyPlan(plan.actions, async (action) => results.push(await applyPullAction(action)), FAILURE_HINT);
  if (done && results.includes("partial")) console.log("\nDone, but some files were not copied: see the warnings above.");
  return done && !results.includes("partial") ? 0 : 1;
};

process.exitCode = await main();
