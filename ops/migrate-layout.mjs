#!/usr/bin/env node
// Moves this host from the old layout, under the old root given by --from, to the split layout under paths.root (spec
// docs/specs/LAY-layout.md, LAY-R8, LAY-S5a, LAY-D9; from WS-R10, WS-S5b, WS-D14): checks, as you, that nothing runs
// (the VMs, the hourly pass, the pool's users), then runs each step, those needing root through sudo, printed first:
// every move checked, the old root recorded, your run logs moved, each project's data moved and recorded, install-host,
// the forced commands; the hourly timer held until install-host starts it again. Safe to run again: each step plans
// only what is left, and a move the record lists is done. With --from-pool, the VM files and base images move from that
// pool into vms/, then libvirt.pool is removed from the host file (LAY-S5b, LAY-Q6, LAY-D12); without, they stay in the
// pool the host file names. With --checkout <project>=<path> (repeated), your checkouts move into their
// workspaces under projects/, their worktrees repaired (LAY-S5c, LAY-Q5, LAY-D17).
//
// Usage: node ops/migrate-layout.mjs --from <old root> [--checkout <project>=<path> …] [--from-pool <pool>] [--host <name>] [--dry-run]
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parsePoolPath } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { SECURE_PATH } from "./lib/host.mjs";
import { HOURLY_SERVICE, HOURLY_TIMER } from "./lib/hourly-units.mjs";
import { LIBVIRT_URI, NODE_BIN, movedFromRecord, usesWorkspaces } from "./lib/layout.mjs";
import { domainState } from "./lib/libvirt.mjs";
import { migrationReport, migrationSteps, migrationStops, oldCopies } from "./lib/migrate-plan.mjs";
import { readRecordText } from "./lib/moved-record-io.ts";
import { shellLine } from "./lib/nbs-steps.mjs";
import { runSteps } from "./lib/nbs-run.mjs";
import { lockHolder, POOL_LOCK } from "./lib/pool-lock.mjs";
import { bootId, startTimeOf } from "./lib/proc.mjs";
import { vmName } from "./lib/vm-content.mjs";

const USAGE = "Usage: node ops/migrate-layout.mjs --from <old root> [--checkout <project>=<path> …] [--from-pool <pool>] [--host <name>] [--dry-run]";
const repoDir = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const ENV = { PATH: SECURE_PATH, LANG: "C.UTF-8" };

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { from: { type: "string" }, checkout: { type: "string", multiple: true }, "from-pool": { type: "string" }, host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
    if (values.help) return { ok: true, help: true };
    if (positionals.length) return { ok: false, error: "no positional argument expected" };
    return { ok: true, from: values.from, checkouts: values.checkout ?? [], fromPool: values["from-pool"], host: values.host, dryRun: Boolean(values["dry-run"]), help: false };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

/** A VM's state; null without such a VM; "unknown" when libvirt can't tell (fails closed). */
const vmState = (project) => domainState(vmName(project));

/** The hourly pass: running in every state but inactive and failed (a oneshot is "activating"); null when unread. */
const hourlyActive = () => {
  const result = spawnSync("systemctl", ["show", "-p", "ActiveState", "--value", HOURLY_SERVICE], { encoding: "utf8", env: ENV });
  const state = result.status === 0 ? result.stdout.trim() : "";
  return state === "" ? null : !["inactive", "failed"].includes(state);
};

/** The pool's lock's live holder (PRN-R3), null when free or the pool doesn't exist yet, "unknown" when unread. */
const poolLock = (pool) => {
  const xml = spawnSync("virsh", ["--connect", LIBVIRT_URI, "pool-dumpxml", pool], { encoding: "utf8", env: ENV });
  if (xml.status !== 0) return /no storage pool|Storage pool not found/i.test(xml.stderr ?? "") ? null : "unknown";
  const folder = parsePoolPath(xml.stdout);
  if (!folder) return "unknown";
  let text;
  try {
    text = readFileSync(`${folder}/${POOL_LOCK}`, "utf8");
  } catch (error) {
    // Only a missing lock is free: a folder the user can't pass through is "unknown" (fails closed).
    return error.code === "ENOENT" || error.code === "ENOTDIR" ? null : "unknown";
  }
  return lockHolder(text, { bootId: bootId(), startTimeOf });
};

/** Review of LAY-S5a (C-B1): --from as you see it: the folder's kind, and whether a declared project's old copy is there. */
const observeOldLayout = (config, from) => {
  const kind = (path) => {
    try {
      return lstatSync(path).isDirectory() ? "dir" : "other";
    } catch (error) {
      return error.code === "ENOENT" || error.code === "ENOTDIR" ? "missing" : "unreadable";
    }
  };
  if (!from || !usesWorkspaces(config)) return { folder: "dir", found: false };
  const folder = kind(from);
  return { folder, found: folder === "dir" && oldCopies(config, from).some((path) => kind(path) !== "missing") };
};

const timerActive = () => spawnSync("systemctl", ["is-active", "--quiet", HOURLY_TIMER], { env: ENV }).status === 0;

const main = async () => {
  const commandLine = parseCommandLine(process.argv.slice(2));
  if (!commandLine.ok || commandLine.help) {
    (commandLine.ok ? console.log : console.error)(commandLine.ok ? USAGE : `${commandLine.error}\n${USAGE}`);
    return commandLine.ok ? 0 : 2;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(`${repoDir}/config/`, hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const { config } = loaded;
  const facts = { from: commandLine.from, checkouts: commandLine.checkouts, ...(commandLine.fromPool !== undefined ? { fromPool: commandLine.fromPool } : {}), oldLayout: observeOldLayout(config, commandLine.from), record: usesWorkspaces(config) ? readRecordText(movedFromRecord(config)) : null, uid: process.getuid(), vmStates: Object.fromEntries(config.projects.map((project) => [project.name, vmState(project.name)])), hourlyActive: hourlyActive(), poolLock: poolLock(commandLine.fromPool ?? config.libvirtPool) };
  const stops = migrationStops(config, facts);
  console.log(`migrate-layout: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`);
  if (stops.length) {
    console.log(`\nCannot continue:\n${stops.map((stop) => `  - ${stop}`).join("\n")}`);
    return 1;
  }
  const active = timerActive();
  const steps = migrationSteps(config, { repoDir, userNode: process.execPath, factoryNode: existsSync(NODE_BIN) ? NODE_BIN : null, host: commandLine.host, dryRun: commandLine.dryRun, timerActive: active, from: commandLine.from, fromPool: commandLine.fromPool, checkouts: commandLine.checkouts });
  // A real run always disables the timer (WS-D14): until install-host has run, it is held.
  const held = !commandLine.dryRun;
  if (held) {
    // Ctrl-C reaches the step running in the foreground too; this line says what may be left held.
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
      process.once(signal, () => {
        console.error(`\nInterrupted. The hourly timer may still be held: check systemctl is-enabled ${HOURLY_TIMER} (the next run's install-host enables it again; to give the migration up, sudo systemctl enable --now ${HOURLY_TIMER}).`);
        process.exit(130);
      });
    }
  }
  const result = await runSteps(steps, { dryRun: commandLine.dryRun, say: (line) => console.log(line), rerun: shellLine(["node", "ops/migrate-layout.mjs", ...process.argv.slice(2)]) });
  if (!commandLine.dryRun) {
    console.log("");
    for (const line of migrationReport(config, { ok: result.ok, failed: result.failed, held, from: commandLine.from, fromPool: commandLine.fromPool, checkouts: commandLine.checkouts })) console.log(line);
  }
  return result.ok ? 0 : 1;
};

process.exitCode = await main();
