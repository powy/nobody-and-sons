#!/usr/bin/env node
// Creates the VM of one project from the newest base image (spec docs/specs/VM-project-vm.md, VM-R1–R3), then writes
// your SSH entry for it (VM-R16). Runs as you, through libvirt (group libvirt): no sudo. Never recreates an existing VM.
//
// With --reseed, puts your current public key into the existing, shut-off VM by re-seeding it (VM-R17), keeping its
// host keys (VM-Q13) and its push key, never recreating it.
//
// Usage: node ops/create-vm.mjs <project> [--image <file>] [--reseed] [--host <name>] [--dry-run]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { FILTER_TOOLS, REQUIRED_TOOLS, TRAFFIC_FILTER, classifyFilterLookup, domainReadsSeed, parseDomainFilter, parseDomainInfo, parseNetworkAddress, planCreateVm, planReseed, vmPaths } from "./lib/create-vm-plan.mjs";
import { parsePoolActive, parsePoolPath, stampOf } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { applyPlan, findCommand, quietly } from "./lib/host.mjs";
import { LIBVIRT_URI, applyVmAction, tool, userKeyUsable, virsh } from "./lib/libvirt.mjs";
import { lockPool } from "./lib/image-pool.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { userSshEntry, vmName } from "./lib/vm-content.mjs";
import { runStamp } from "./lib/plan.mjs";
import { planSshEntry } from "./lib/ssh-entry-plan.mjs";
import { applySshAction, observeSsh } from "./lib/ssh-entry.mjs";

const USAGE = "Usage: node ops/create-vm.mjs <project> [--image <file>] [--reseed] [--host <name>] [--dry-run]";
const RESEED_FAILURE_HINT = "The old seed is kept beside the new one as .bak-<stamp>: to go back, shut the VM down and rename them back. Fix the cause, then run --reseed again once the VM is shut off.";
const FAILURE_HINT = "The VM may exist half-made: `virsh list --all` shows it. Fix the cause, then remove what was created by hand (virsh undefine, the disk) before running again.";
const USER_KEY = join(homedir(), ".ssh", "id_ed25519.pub");
// VM-R16: where your SSH entry goes. NBS_SSH_DIR is for tests only (the test host's chain must never write the dev
// VM's own ~/.ssh), like the director's NBS_DIRECTOR_UNIT_TEMPLATE.
const SSH_DIR = process.env.NBS_SSH_DIR || join(homedir(), ".ssh");
// A one-line OpenSSH public key: it is written inside single quotes in the first-boot script.
const PUBLIC_KEY_LINE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp\d+) [A-Za-z0-9+/=]+( [^'\n]*)?$/;

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { image: { type: "string" }, reseed: { type: "boolean" }, host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
    });
    if (!values.help && positionals.length !== 1) return { ok: false, error: "one project name expected" };
    return { ok: true, project: positionals[0], image: values.image ? resolve(values.image) : null, reseed: Boolean(values.reseed), host: values.host, dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const observePool = (pool) =>
  quietly(() => {
    const path = parsePoolPath(virsh("pool-dumpxml", pool));
    if (!path) return { error: "has no folder (only directory pools are supported)" };
    return { path, active: parsePoolActive(virsh("pool-info", pool)), writable: true };
  }, { error: "not found or not readable" });

const readUserKey = () => {
  const text = quietly(() => readFileSync(USER_KEY, "utf8").trim(), null);
  return text && PUBLIC_KEY_LINE.test(text) ? text : null;
};

// VM-R13: libvirt's filter is there (classifyFilterLookup).
const observeTrafficFilter = () => {
  try {
    tool("virsh", ["--connect", LIBVIRT_URI, "nwfilter-dumpxml", TRAFFIC_FILTER], { quiet: true });
    return classifyFilterLookup({ ok: true });
  } catch (error) {
    return classifyFilterLookup({ ok: false, stderr: String(error.stderr || error.message) });
  }
};

const observe = (config, commandLine) => {
  const pool = observePool(config.libvirtPool);
  const commands = Object.fromEntries([...REQUIRED_TOOLS, ...FILTER_TOOLS].map((name) => [name, findCommand(name)]));
  const paths = pool.path ? vmPaths(pool.path, commandLine.project) : null;
  // One read tells both whether the VM exists and its current size (DEV-R3).
  const hostAddress = quietly(() => parseNetworkAddress(virsh("net-dumpxml", "default")), null);
  const dominfo = quietly(() => tool("virsh", ["--connect", LIBVIRT_URI, "dominfo", vmName(commandLine.project)], { quiet: true }), null);
  return {
    projectName: commandLine.project,
    commands,
    pool,
    poolFiles: pool.path ? readdirSync(pool.path) : [],
    image: commandLine.image,
    imageError: commandLine.image && !existsSync(commandLine.image) ? `--image ${commandLine.image}: no such file` : null,
    domainExists: dominfo !== null,
    domainInfo: dominfo === null ? null : parseDomainInfo(dominfo),
    diskExists: paths ? existsSync(paths.disk) : false,
    userPublicKey: readUserKey(),
    userPublicKeyPath: USER_KEY,
    userKeyUsable: userKeyUsable(USER_KEY, commands),
    hostAddress,
    trafficFilter: observeTrafficFilter(),
    domainFiltered: dominfo === null ? null : quietly(() => parseDomainFilter(virsh("dumpxml", vmName(commandLine.project)), hostAddress), null),
  };
};

// VM-R17: what a re-seed needs besides create-vm's facts: the VM's state, its seed and the files recorded at creation.
const observeReseed = (facts, stamp) => {
  const paths = facts.pool.path ? vmPaths(facts.pool.path, facts.projectName) : null;
  if (!paths || !facts.domainExists) return facts;
  return {
    ...facts,
    domainState: quietly(() => virsh("domstate", paths.name).trim(), "in an unknown state (virsh domstate can't be read)"),
    seedAttached: quietly(() => domainReadsSeed(virsh("dumpxml", paths.name), paths.seedIso), false),
    seedDirExists: existsSync(paths.seedDir),
    seedIsoExists: existsSync(paths.seedIso),
    knownHostsExists: existsSync(paths.knownHosts),
    pushKeyExists: existsSync(paths.pushKey),
    backupExists: existsSync(`${paths.seedDir}.bak-${stamp}`) || existsSync(`${paths.seedIso}.bak-${stamp}`),
  };
};

const reseedMain = async (config, commandLine, hostName) => {
  const stamp = stampOf(new Date());
  const facts = observeReseed(observe(config, commandLine), stamp);
  const plan = planReseed(config, facts, stamp);
  console.log(formatPlan(`create-vm ${commandLine.project} --reseed: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun) {
    console.log(`\nSSH entry: rewritten in ${join(SSH_DIR, "config.d", vmName(commandLine.project))} once the VM runs again (its address is known only then).`);
    return 0;
  }
  console.log("");
  if (!(await applyPlan(plan.actions, applyVmAction, RESEED_FAILURE_HINT))) return 1;
  return sshEntryStep(commandLine.project, facts.pool.path, false) ? 0 : 1;
};

// The VM's address from libvirt's DHCP lease, or null (shut off, or no lease yet).
const leaseAddress = (name) => quietly(() => virsh("domifaddr", name, "--source", "lease").match(/ipv4\s+([0-9.]+)\//)?.[1] ?? null, null);

/**
 * VM-R16: the SSH entry step, on every run once the VM exists: planned from ~/.ssh, printed, applied unless --dry-run.
 * A hand-written block or a link is a note, not a failure: the VM itself is fine. Returns false only when a write failed.
 */
const sshEntryStep = (project, poolPath, dryRun) => {
  const paths = vmPaths(poolPath, project);
  const address = leaseAddress(paths.name);
  const entryText = address === null ? null : `${userSshEntry(project, address, paths.knownHosts)}\n`;
  const plan = { stops: [], ...planSshEntry({ project, entryText, stamp: runStamp(new Date()), observed: observeSsh(SSH_DIR, project) }) };
  // Usable once written, or already in place: nothing in the way (no hand-written block, no link, an address).
  const usable = address !== null && plan.notes.every((note) => !/nothing written/.test(note));
  console.log(`\n${formatPlan(`SSH entry for ${paths.name} in ${SSH_DIR}${dryRun ? " (dry run: nothing is changed)" : ""}`, plan)}`);
  if (dryRun) return true;
  try {
    for (const action of plan.actions) applySshAction(SSH_DIR, action);
  } catch (error) {
    console.error(`The SSH entry could not be written: ${error.message}\nThe VM itself is fine: fix the cause, then run create-vm again (it only writes the entry).`);
    return false;
  }
  if (usable) console.log(`To log in as agent: ssh ${paths.name}`);
  return true;
};

const nextSteps = (project, poolPath) => {
  const paths = vmPaths(poolPath, project);
  return [
    "",
    `${paths.name} is running.`,
    `Its push key (public half) is in ${paths.pushKey}; authorizing it on the host is the next step (VM-R4).`,
    `It doesn't start with the host (ADR-0009): whenever it is stopped, start it with virsh --connect qemu:///system start ${paths.name}`,
  ].join("\n");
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
  // PRN-R3, PRN-Q6: a VM made on an image between a prune's read and its delete would lose its backing file.
  const lock = commandLine.dryRun ? { ok: true } : lockPool(loaded.config.libvirtPool, "create-vm");
  if (!lock.ok) {
    console.error(lock.message);
    return 1;
  }
  if (commandLine.reseed) return reseedMain(loaded.config, commandLine, hostName);
  const facts = observe(loaded.config, commandLine);
  const plan = planCreateVm(loaded.config, facts, stampOf(new Date()));
  console.log(formatPlan(`create-vm ${commandLine.project}: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  if (plan.stops.length) return 1;
  // VM-R16: an existing VM gets its entry too (its lease may have changed). A VM still to be made has no address yet:
  // its dry run says when the entry comes instead of planning it.
  if (commandLine.dryRun && !facts.domainExists) {
    console.log(`\nSSH entry: written in ${join(SSH_DIR, "config.d", vmName(commandLine.project))} once the VM is created (its address is known only then).`);
    return 0;
  }
  if (commandLine.dryRun || plan.actions.length === 0) return facts.domainExists ? (sshEntryStep(commandLine.project, facts.pool.path, commandLine.dryRun) ? 0 : 1) : 0;
  console.log("");
  const done = await applyPlan(plan.actions, applyVmAction, FAILURE_HINT);
  if (!done) return 1;
  console.log(nextSteps(commandLine.project, facts.pool.path));
  return sshEntryStep(commandLine.project, facts.pool.path, false) ? 0 : 1;
};

process.exitCode = await main();
