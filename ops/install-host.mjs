#!/usr/bin/env node
// Prepares this machine for the factory (spec docs/specs/HOST-host-install.md, HOST-S2):
// prerequisites, the factory's Node in /opt/nbs, the `factory` account, the root folder;
// and the VMs' access to the host: the gate's git-shell commands, the SSH server on libvirt's bridge (VM-R6, VM-Q7);
// each project's log key (HRLY-R8, ops/vm-log-key.mjs) and the hourly service (HRLY-R5).
// Safe to run again: it plans only what is missing or wrong.
//
// Usage: node ops/install-host.mjs [--host <name>] [--dry-run]
//   First run, with your own Node:  sudo "$(mise which node)" ops/install-host.mjs
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { hostname, userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { TRAFFIC_FILTER, classifyFilterLookup, parseNetworkAddress } from "./lib/create-vm-plan.mjs";
import { firewallLayout } from "./lib/firewall-plan.mjs";
import { applyPlan, findCommand, isRoot, observeLink, observePath, readAccounts, readFileText } from "./lib/host.mjs";
import { BUNDLE_SUDOERS, WRAPPERS, planBundleWrappers } from "./lib/bundle-wrappers.mjs";
import { readInstanceRecord } from "./lib/instance-record-io.mjs";
import { parentsOf } from "./lib/workspace-check.mjs";
import { ENGINE_ROOT_FILES, engineDigest, engineFolder, isEngineFile } from "./lib/engine.mjs";
import { hostProfile, hostProfileLine, sshShared, sshSharedOnAll } from "./lib/host-facts.mjs";
import { excludeAddress, vmNetwork } from "./lib/hourly-copy.mjs";
import { HOURLY_SERVICE_PATH, HOURLY_TIMER, HOURLY_TIMER_PATH, planHourlyService } from "./lib/hourly-units.mjs";
import { observeLibvirtPool } from "./lib/libvirt-pool-io.mjs";
import { LIBVIRT_DAEMONS, LIBVIRT_SOCKETS, NODE_BASE_DESIRED, networkLookupState, managedPaths, nodeReleasePaths, parentOf, planInstallHost, requiredCommands } from "./lib/install-host-plan.mjs";
import { AUTHORIZED_KEYS, ENGINE_LINK, NODE_LINK, WRAPPERS_DIR, instancePoolFolder, usesWorkspaces, splitNotBuilt } from "./lib/layout.mjs";
import { LIBVIRT_URI, tool, toolEnvironment } from "./lib/libvirt.mjs";
import { combinePlans, emptyPlan, formatPlan } from "./lib/plan.mjs";
import { observeVmLogKey } from "./lib/vm-log-key.mjs";
import { planVmLogKey, planVmLogKeyFolders } from "./lib/vm-log-key-plan.mjs";
import { parseOsRelease, parseShells } from "./lib/system-files.mjs";
import { GIT_SHELL_COMMANDS_DIR, SSHD_CONFIG_PATH, SSHD_SERVICE_DIRS, SSHD_SERVICE_DROPIN_PATH, SSH_SERVER_DIRS, SSH_SOCKET_DROPIN_PATH, gateCommandFiles } from "./lib/vm-access-plan.mjs";

const GATE_SOURCE = new URL("./gate/git-gate.mjs", import.meta.url);

const USAGE = "Usage: node ops/install-host.mjs [--host <name>] [--dry-run]";

const parseCommandLine = (args) => {
  try {
    const { values } = parseArgs({ args, options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
    return { ok: true, host: values.host, dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

// The folder and its files, as planGateCommands expects them (VM-Q7).
const observeGateCommands = (gateSource, accounts) => {
  const dir = observePath(GIT_SHELL_COMMANDS_DIR, accounts);
  if (!dir.exists || dir.kind !== "dir") return { dir, names: [], files: {} };
  const files = gateCommandFiles(gateSource).map(({ name, path }) => {
    const observed = observePath(path, accounts);
    return [name, observed.kind === "file" ? { ...observed, content: readFileText(path) } : { ...observed, content: null }];
  });
  return { dir, names: readdirSync(GIT_SHELL_COMMANDS_DIR), files: Object.fromEntries(files) };
};

// libvirt's network default, or why it can't be read (no libvirt or no network yet on a fresh host).
const readDefaultNetwork = () => {
  if (!findCommand("virsh")) return { xml: null, error: "virsh is not installed yet" };
  try {
    return { xml: tool("virsh", ["--connect", LIBVIRT_URI, "net-dumpxml", "default"], { quiet: true, timeoutMs: 60 * 1000 }), error: null };
  } catch (error) {
    const text = (error.stderr?.toString() || error.message).trim();
    // error: virsh's first line, for the notes; detail: all of it (Fedora 45 says "Network not found" on the second line).
    return { xml: null, error: text.split("\n")[0], detail: text };
  }
};

// libvirt's bridge address, or why it can't be read.
const observeHostAddress = ({ xml, error }) => (xml === null ? { hostAddress: null, hostAddressError: error } : { hostAddress: parseNetworkAddress(xml), hostAddressError: null });

// `systemctl is-enabled` (or is-active) exits non-zero for a disabled (or stopped) unit and prints its state;
// null when it can't tell (systemctl missing).
const unitState = (verb, unit) => {
  const result = spawnSync("systemctl", [verb, unit], { encoding: "utf8" });
  return result.stdout?.trim() || null;
};

// What the VMs' SSH server has (VM-R6). The socket matters only once sshd is installed (VM-D17).
const observeSsh = (accounts, network) => ({
  ...observeHostAddress(network),
  // LNX-D15: a shared sshd allows factory from the VMs' subnet only.
  vmSubnet: network.xml === null ? null : vmNetwork(network.xml),
  sshdInstalled: Boolean(findCommand("sshd")),
  socketEnabled: findCommand("sshd") ? unitState("is-enabled", "ssh.socket") === "enabled" : null,
  sshdConfigText: readFileText(SSHD_CONFIG_PATH),
  socketDropInText: readFileText(SSH_SOCKET_DROPIN_PATH),
  // LNX-R5: an sshd.service host's drop-in, and whether the service is enabled and running.
  serviceDropInText: readFileText(SSHD_SERVICE_DROPIN_PATH),
  serviceRunning: findCommand("sshd") ? unitFacts("sshd.service").enabled && unitFacts("sshd.service").active : false,
  serviceMasked: unitFacts("sshd.service").masked,
  paths: Object.fromEntries([...new Set([...SSH_SERVER_DIRS, ...SSHD_SERVICE_DIRS])].map((path) => [path, observePath(path, accounts)])),
});

// A path's SELinux label (stat's %C), or null when it is missing or can't be read.
const selinuxLabel = (path) => {
  const result = spawnSync("stat", ["-c", "%C", "--", path], { cwd: "/", encoding: "utf8", env: toolEnvironment(), stdio: ["ignore", "pipe", "ignore"], timeout: 60 * 1000 });
  return result.status === 0 ? result.stdout.trim() || null : null;
};

// LNX-R1: a unit's state as two booleans. Ubuntu's sshd.service is an alias of ssh.service: is-enabled says "alias"
// (not enabled) and is-active gives ssh.service's state; harmless, since ssh.service comes first in the SSH units.
const unitFacts = (unit) => {
  const enabled = unitState("is-enabled", unit);
  return { enabled: ["enabled", "enabled-runtime"].includes(enabled), active: unitState("is-active", unit) === "active", masked: enabled === "masked" };
};

const SSHD_DROPIN_DIR = "/etc/ssh/sshd_config.d";

// LNX-R4: the drop-ins, a text undefined when that one can't be read; undefined when the folder can't be read, [] when
// it doesn't exist.
const sshdDropIns = () => {
  let names;
  try {
    names = readdirSync(SSHD_DROPIN_DIR);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    if (error.code === "EACCES") return undefined;
    throw error;
  }
  // A name that reads as missing (a dangling link) is left out: sudo wouldn't help, and it sets nothing.
  return names
    .filter((name) => name.endsWith(".conf"))
    .map((name) => {
      try {
        const text = readFileText(join(SSHD_DROPIN_DIR, name));
        return text === null ? null : { name, text };
      } catch (error) {
        if (error.code === "EISDIR") return { name, text: "" };
        throw error;
      }
    })
    .filter(Boolean);
};

// LNX-S4b: libvirt's default network and clean-traffic filter: present, inactive (the network only), missing, or
// unknown when libvirt can't be read (with the error).
// virsh in the C locale with SECURE_PATH (its English messages are what is read), never waiting more than a minute.
const virshQuiet = (...args) =>
  spawnSync("virsh", ["--connect", LIBVIRT_URI, ...args], { cwd: "/", encoding: "utf8", env: toolEnvironment(), stdio: ["ignore", "pipe", "pipe"], timeout: 60 * 1000 });
// Fedora's config packages already installed: a network or filter missing then was removed by hand (a stop, not a reinstall).
const CONFIG_RPMS = { network: "libvirt-daemon-config-network", filter: "libvirt-daemon-config-nwfilter" };
const rpmInstalled = (name) => spawnSync("rpm", ["-q", "--quiet", name], { cwd: "/", env: toolEnvironment(), stdio: "ignore", timeout: 60 * 1000 }).status === 0;
const observeLibvirtConfig = (network) => {
  if (!findCommand("virsh")) return { network: "unknown", filter: "unknown", error: "virsh is not installed yet" };
  const virsh = virshQuiet;
  const info = network.xml === null ? null : virsh("net-info", "default");
  const infoState = () => (info.status !== 0 ? "unknown" : /^Active:\s+yes$/m.test(info.stdout ?? "") ? "present" : "inactive");
  const networkState = network.xml !== null ? infoState() : networkLookupState(network.detail ?? network.error);
  const lookup = virsh("nwfilter-dumpxml", TRAFFIC_FILTER);
  const filter = classifyFilterLookup({ ok: lookup.status === 0, stderr: lookup.stderr ?? "" });
  const filterState = filter === true ? "present" : filter === false ? "missing" : "unknown";
  const networkError = network.xml === null ? network.error : (info.stderr || info.error?.message || "no answer").trim().split("\n")[0];
  const error = networkState === "unknown" ? networkError : filterState === "unknown" ? filter.error : undefined;
  const packages = Object.fromEntries(Object.entries(CONFIG_RPMS).map(([kind, name]) => [kind, findCommand("rpm") ? rpmInstalled(name) : false]));
  return { network: networkState, filter: filterState, packages, ...(error ? { error } : {}) };
};

// LNX-R1: what kind of Linux host this is, shown under the plan's header; nothing acts on it yet (LNX-D1).
const observeProfile = (osRelease) => {
  const units = new Map();
  const unit = (name) => {
    if (!units.has(name)) units.set(name, unitFacts(name));
    return units.get(name);
  };
  const dropIns = sshdDropIns();
  const profile = hostProfile({
    osRelease,
    ostreeBooted: existsSync("/run/ostree-booted"),
    commands: Object.fromEntries(["apt-get", "dnf", "rpm-ostree", "libvirtd", "virtqemud"].map((name) => [name, findCommand(name)])),
    unit,
    dropIns,
    selinuxEnforce: readFileText("/sys/fs/selinux/enforce"),
  });
  // LNX-S5 review: not booted with systemd (its own test: /run/systemd/system), no unit can be read: whether sshd is in
  // use is unknown (a stop), never "no".
  return { ...profile, sshInUse: existsSync("/run/systemd/system") ? profile.sshInUse : "unknown", sshShared: sshShared(dropIns), sshSharedOnAll: sshSharedOnAll(dropIns) };
};

const observeHost = (config, accounts, network) => {
  const invokingUser = isRoot() ? (process.env.SUDO_USER ?? null) : userInfo().username;
  const release = nodeReleasePaths(config, process.arch);
  const gateSource = readFileSync(GATE_SOURCE, "utf8");
  // LAY-R3: with the split layout, the root's whole chain (WS-R6's checks).
  const pathsToObserve = [NODE_BASE_DESIRED.path, parentOf(config.root), ...(usesWorkspaces(config) ? parentsOf(config.root) : []), ...managedPaths(config).map((desired) => desired.path), release.bin];
  return {
    platform: process.platform,
    arch: process.arch,
    kvm: existsSync("/dev/kvm"),
    osRelease: parseOsRelease(readFileText("/etc/os-release") ?? ""),
    commands: Object.fromEntries([...requiredCommands(process.arch).map(({ command }) => command), ...LIBVIRT_DAEMONS].map((command) => [command, findCommand(command)])),
    passwd: accounts.passwd,
    groups: accounts.groups,
    shells: parseShells(readFileText("/etc/shells") ?? ""),
    invokingUser,
    // PRN-R12: logind's record of the users whose managers run without a login.
    linger: invokingUser && findCommand("loginctl") ? existsSync(`/var/lib/systemd/linger/${invokingUser}`) : null,
    paths: Object.fromEntries(pathsToObserve.map((path) => [path, observePath(path, accounts)])),
    nodeLink: observeLink(NODE_LINK),
    authorizedKeys: readFileText(AUTHORIZED_KEYS),
    gateSource,
    gateCommands: observeGateCommands(gateSource, accounts),
    ssh: observeSsh(accounts, network),
  };
};

const REPO_DIR = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

const ENGINE_SOURCES = ["ops", "config"];

// HRLY-D4: the checkout's engine files, regular files only: links are never followed nor copied. A top folder
// that isn't one (notFolders), a link under it or in a root file's place (notRegular), or a missing root file (missing)
// stops the plan, so nothing is silently left out.
const observeEngineSources = () => {
  const walk = (dir) =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isDirectory()) return walk(path);
      return [{ path: relative(REPO_DIR, path), regular: stat.isFile() }];
    });
  const notFolders = ENGINE_SOURCES.filter((name) => !lstatSync(join(REPO_DIR, name), { throwIfNoEntry: false })?.isDirectory());
  if (notFolders.length) return { files: [], notFolders, notRegular: [], missing: [] };
  // TS-D9: the root files beside the folders (package.json), when present: a link there is refused like one below.
  const rootStats = ENGINE_ROOT_FILES.map((name) => ({ name, stat: lstatSync(join(REPO_DIR, name), { throwIfNoEntry: false }) }));
  const rootFiles = rootStats.flatMap(({ name, stat }) => (stat ? [{ path: name, regular: stat.isFile() }] : []));
  const missing = rootStats.filter(({ stat }) => !stat).map(({ name }) => name);
  const entries = [...ENGINE_SOURCES.flatMap((name) => walk(join(REPO_DIR, name))), ...rootFiles];
  const paths = entries.filter((entry) => entry.regular && isEngineFile(entry.path)).map((entry) => entry.path);
  return {
    files: paths.map((path) => ({ path, content: readFileSync(join(REPO_DIR, path), "utf8") })),
    notFolders: [],
    notRegular: entries.filter((entry) => !entry.regular).map((entry) => entry.path),
    missing,
  };
};

// HRLY-D10: the VMs' subnet without the host's own address on it, or null when either can't be read.
const serviceAddresses = (xml) => {
  const subnet = xml === null ? null : vmNetwork(xml);
  const blocks = subnet ? excludeAddress(subnet, parseNetworkAddress(xml)) : null;
  return blocks ? blocks.join(" ") : null;
};

const observeHourly = (network) => {
  const sources = observeEngineSources();
  return {
    engine: { ...sources, link: observeLink(ENGINE_LINK), folderExists: existsSync(engineFolder(engineDigest(sources.files))) },
    units: { service: readFileText(HOURLY_SERVICE_PATH), timer: readFileText(HOURLY_TIMER_PATH) },
    timer: { enabled: unitState("is-enabled", HOURLY_TIMER) === "enabled", active: unitState("is-active", HOURLY_TIMER) === "active" },
    // HRLY-D10: the VMs' subnet, the only network the service may reach.
    vmNetwork: serviceAddresses(network.xml),
  };
};

// HRLY-F3: the folders all projects share, planned once. HRLY-D8: a project whose key can't be put right is a note,
// not a stop: the rest of the host (and the other projects' keys) must not wait on it.
const planLogKeys = (config, accounts) => {
  const facts = config.projects.map((project) => observeVmLogKey(config, project.name, { accounts }));
  const perProject = facts.map((projectFacts) => {
    const plan = planVmLogKey(config, projectFacts, "ensure", { withFolders: false });
    const name = projectFacts.projectName;
    return plan.stops.length ? { ...emptyPlan(), notes: plan.stops.map((stop) => `vm-log-key ${name} left as it is: ${stop}; then run sudo node ops/vm-log-key.mjs ${name}`) } : plan;
  });
  return combinePlans(facts.length ? planVmLogKeyFolders(facts[0]) : emptyPlan(), ...perProject);
};

/** WS-S4, LAY-R2: the instance's pool is observed at vms/, with its parent and SELinux; any other as before. */
const instancePool = (config) => {
  const folder = instancePoolFolder(config);
  return folder === null ? {} : { folder, selinux: true };
};

/** WS-R6, LAY-R3: the chain above vms/ and the instance record, checked before root acts there. */
const instanceTrust = (config, accounts) => {
  const folder = instancePoolFolder(config);
  if (folder === null) return {};
  const chain = Object.fromEntries(parentsOf(folder).map((path) => [path, observePath(path, accounts)]));
  // The root's existence (vms/' parent) is read from the chain, so the two facts can't disagree.
  return { chain, instance: { exists: chain[config.root]?.exists === true }, instanceRecord: readInstanceRecord(accounts) };
};

// A root file written whole: its text, owner and mode; null when missing; anything but a regular file is rewritten.
const observeRootFile = (path, accounts) => {
  const observed = observePath(path, accounts);
  if (!observed.exists) return null;
  return { text: observed.kind === "file" ? readFileText(path) : undefined, owner: observed.owner, group: observed.group, mode: observed.mode };
};

// PRM-S0: the bundle wrappers, their sudoers rule, and the user they are for (the factory root's owner, WS-D10).
const observeBundles = (config, accounts) => ({
  workspacesOwner: usesWorkspaces(config) ? (observePath(config.root, accounts).owner ?? null) : null,
  binDir: observePath(WRAPPERS_DIR, accounts),
  wrappers: Object.fromEntries(Object.keys(WRAPPERS).map((path) => [path, observeRootFile(path, accounts)])),
  sudoers: observeRootFile(BUNDLE_SUDOERS, accounts),
  sudoersMain: readFileText("/etc/sudoers"),
  visudo: findCommand("visudo") !== null,
});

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
  // LAY-R7: with the split layout, only once its slice is built (review of LAY-S1).
  const notBuilt = splitNotBuilt(loaded.config, "install-host");
  if (notBuilt) {
    console.error(notBuilt);
    return 1;
  }
  const accounts = readAccounts();
  // libvirt's network default, read once: the VM's SSH server and the hourly service's sandbox agree on it.
  const network = readDefaultNetwork();
  const host = observeHost(loaded.config, accounts, network);
  // LNX-R1, LNX-R2: the host's profile, shown under the header; its package manager decides how packages come.
  const profile = observeProfile(host.osRelease);
  // LNX-S4b: libvirt's units (layout, sockets) and its network and filter, for the dnf hosts' setup (read there only).
  const libvirtFacts = profile.packageManager !== "dnf" ? {} : {
    libvirtLayout: firewallLayout(unitFacts),
    libvirtSockets: Object.fromEntries(LIBVIRT_SOCKETS.map((name) => [name, unitFacts(name)])),
    libvirtConfig: observeLibvirtConfig(network),
  };
  // LNX-R6: SELinux's mode, factory's .ssh label (null: missing or unread) and semanage, for the label sshd needs.
  const factorySsh = { selinux: profile.selinux, label: selinuxLabel(parentOf(AUTHORIZED_KEYS)), keysLabel: selinuxLabel(AUTHORIZED_KEYS), semanage: Boolean(findCommand("semanage")) };
  const observed = { ...host, factorySsh, ssh: { ...host.ssh, sshService: profile.sshService, sshInUse: profile.sshInUse, sshShared: profile.sshShared, sshSharedOnAll: profile.sshSharedOnAll }, packageManager: profile.packageManager, ...libvirtFacts, libvirtPool: { ...observeLibvirtPool(loaded.config.libvirtPool, accounts, { dryRun: commandLine.dryRun, ...instancePool(loaded.config) }), ...instanceTrust(loaded.config, accounts) } };
  // HRLY-R8: each project's log key once factory exists; HRLY-R5: the hourly service after everything it needs.
  const plan = combinePlans(planInstallHost(loaded.config, observed), planLogKeys(loaded.config, accounts), planHourlyService(loaded.config, REPO_DIR, observeHourly(network)),
    // PRM-S0: after the engine the wrappers run.
    planBundleWrappers(loaded.config, observeBundles(loaded.config, accounts)),
  );
  console.log(formatPlan(`install-host: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}\n${hostProfileLine(profile)}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun || !plan.actions.length) return 0;
  if (!isRoot()) {
    console.error("\nRun it with sudo to apply this plan (or add --dry-run). Nothing was changed.");
    return 1;
  }
  console.log("");
  return (await applyPlan(plan.actions)) ? 0 : 1;
};

process.exitCode = await main();
