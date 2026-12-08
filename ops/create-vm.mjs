#!/usr/bin/env node
// Creates the VM of one project from the newest base image (spec docs/specs/VM-project-vm.md, VM-R1–R3).
// Runs as you, through libvirt (group libvirt): no sudo. Never recreates an existing VM.
//
// Usage: node ops/create-vm.mjs <project> [--image <file>] [--host <name>] [--dry-run]
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { FILTER_TOOLS, REQUIRED_TOOLS, TRAFFIC_FILTER, classifyFilterLookup, parseDomainFilter, parseDomainInfo, parseNetworkAddress, planCreateVm, vmPaths } from "./lib/create-vm-plan.mjs";
import { parsePoolActive, parsePoolPath, stampOf } from "./lib/base-image-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { applyPlan, findCommand, observePath, quietly, readAccounts } from "./lib/host.mjs";
import { oldLayoutNote, usesWorkspaces, workspacePaths } from "./lib/layout.mjs";
import { observePool as observeVmPool } from "./lib/libvirt-pool-io.mjs";
import { LIBVIRT_URI, applyVmAction, tool, userKeyUsable, virsh } from "./lib/libvirt.mjs";
import { lockPool } from "./lib/image-pool.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { userSshEntry, vmName } from "./lib/vm-content.mjs";

const USAGE = "Usage: node ops/create-vm.mjs <project> [--image <file>] [--host <name>] [--dry-run]";
const FAILURE_HINT = "The VM may exist half-made: `virsh list --all` shows it. Fix the cause, then remove what was created by hand (virsh undefine, the disk) before running again.";
const USER_KEY = join(homedir(), ".ssh", "id_ed25519.pub");
// A one-line OpenSSH public key: it is written inside single quotes in the first-boot script.
const PUBLIC_KEY_LINE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp\d+) [A-Za-z0-9+/=]+( [^'\n]*)?$/;

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { image: { type: "string" }, host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
    });
    if (!values.help && positionals.length !== 1) return { ok: false, error: "one project name expected" };
    return { ok: true, project: positionals[0], image: values.image ? resolve(values.image) : null, host: values.host, dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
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

// WS-R8: SELinux's mode from the kernel (no selinuxfs: SELinux is off; any other failure is reported), and the VM
// folder's label (stat %C, on the secure PATH).
const observeSelinux = (folder) => {
  let enforcing;
  try {
    enforcing = readFileSync("/sys/fs/selinux/enforce", "utf8").trim() === "1";
  } catch (error) {
    if (error.code !== "ENOENT") return { error: error.code ?? error.message };
    enforcing = false;
  }
  const labelled = enforcing && quietly(() => tool("stat", ["-c", "%C", folder], { quiet: true }).includes(":virt_image_t:"), false);
  return { enforcing, labelled };
};

// WS-S2c: an earlier VM's files in the folder (lstat: a dangling link counts).
const leftoversIn = (folder, project) => {
  const files = vmPaths(folder, project);
  return [files.disk, files.seedDir, files.seedIso, files.pushKey, files.knownHosts].filter((path) => quietly(() => Boolean(lstatSync(path)), false));
};

// WS-R8: with workspaces.root, the VM's own folder and pool (WS-S2c).
const observeVmPlace = (config, project) => {
  if (!usesWorkspaces(config)) return {};
  const { workspace, vmFolder, vmPool } = workspacePaths(config, project);
  const accounts = readAccounts();
  // The user's name as observePath writes owners (a uid alone when /etc/passwd lacks it), so the two compare.
  const user = accounts.userName(process.getuid());
  const disk = vmPaths(vmFolder, project).disk;
  return {
    user,
    workspace: observePath(workspace, accounts),
    vmFolder: observePath(vmFolder, accounts),
    vmPool: observeVmPool(vmPool),
    selinux: observeSelinux(vmFolder),
    leftovers: leftoversIn(vmFolder, project).filter((path) => path !== disk), // the disk has its own stop (VM-R1)
  };
};

// The folder of the VM's files: its workspace's with workspaces.root, the pool's otherwise.
const vmFolderOf = (config, project, poolPath) => (usesWorkspaces(config) ? workspacePaths(config, project).vmFolder : poolPath);

const observe = (config, commandLine) => {
  const pool = observePool(config.libvirtPool);
  const commands = Object.fromEntries([...REQUIRED_TOOLS, ...FILTER_TOOLS].map((name) => [name, findCommand(name)]));
  const folder = vmFolderOf(config, commandLine.project, pool.path);
  const paths = folder ? vmPaths(folder, commandLine.project) : null;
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
    // WS-S2c: in a workspace, a dangling link at the disk's path counts too (lstat); today's layout as before.
    diskExists: paths ? (usesWorkspaces(config) ? quietly(() => Boolean(lstatSync(paths.disk)), false) : existsSync(paths.disk)) : false,
    userPublicKey: readUserKey(),
    userPublicKeyPath: USER_KEY,
    userKeyUsable: userKeyUsable(USER_KEY, commands),
    hostAddress,
    trafficFilter: observeTrafficFilter(),
    domainFiltered: dominfo === null ? null : quietly(() => parseDomainFilter(virsh("dumpxml", vmName(commandLine.project)), hostAddress), null),
    ...(config.projects.some((project) => project.name === commandLine.project) ? observeVmPlace(config, commandLine.project) : {}),
  };
};

const nextSteps = (project, folder) => {
  const paths = vmPaths(folder, project);
  const address = quietly(() => virsh("domifaddr", paths.name, "--source", "lease").match(/ipv4\s+([0-9.]+)\//)?.[1], "<address>");
  return [
    "",
    `${paths.name} is running. To log in as agent, add this to ~/.ssh/config, then run: ssh ${paths.name}`,
    "",
    userSshEntry(project, address, paths.knownHosts),
    "",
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
  const note = oldLayoutNote(loaded.config);
  if (note) console.error(`Note: ${note}`);
  const facts = observe(loaded.config, commandLine);
  const plan = planCreateVm(loaded.config, facts, stampOf(new Date()));
  console.log(formatPlan(`create-vm ${commandLine.project}: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun || plan.actions.length === 0) return 0;
  console.log("");
  const done = await applyPlan(plan.actions, applyVmAction, FAILURE_HINT);
  if (done) console.log(nextSteps(commandLine.project, vmFolderOf(loaded.config, commandLine.project, facts.pool.path)));
  return done ? 0 : 1;
};

process.exitCode = await main();
