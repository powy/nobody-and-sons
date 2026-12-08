#!/usr/bin/env node
// Installs, refreshes or removes the host firewall of the project VMs (spec docs/specs/VM-project-vm.md,
// VM-R5, VM-D10). Root only: it writes /etc/nbs/vm-firewall.nft and a systemd unit, and loads nftables rules.
//
// Usage: sudo node ops/vm-firewall.mjs [--remove] [--dry-run]
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { parseNetworkAddress } from "./lib/create-vm-plan.mjs";
import { RULES_PATH, UNIT_NAME, UNIT_PATH, firewallDaemons, requiredByAll } from "./lib/firewall-content.mjs";
import { REQUIRED_TOOLS, planVmFirewall } from "./lib/firewall-plan.mjs";
import { libvirtLayout } from "./lib/host-facts.mjs";
import { applyPlan, findCommand, isRoot, readFileText, run } from "./lib/host.mjs";
import { formatPlan } from "./lib/plan.mjs";

const USAGE = "Usage: sudo node ops/vm-firewall.mjs [--remove] [--dry-run]";
const FAILURE_HINT = "Fix the cause and run again. To go back to unfiltered VMs: sudo node ops/vm-firewall.mjs --remove";
const LIBVIRT_URI = "qemu:///system";

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({ args, options: { remove: { type: "boolean" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
    if (positionals.length) return { ok: false, error: `unexpected argument: ${positionals[0]}` };
    return { ok: true, remove: Boolean(values.remove), dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const capture = (command, args) => {
  try {
    return run(command, args, { capture: true });
  } catch (error) {
    return error.stdout ?? "";
  }
};

const observeNetwork = (commands) => {
  if (!commands.virsh) return { error: "virsh missing" };
  const xml = capture("virsh", ["--connect", LIBVIRT_URI, "net-dumpxml", "default"]);
  const bridge = xml.match(/<bridge\s+name=['"]([^'"]+)['"]/)?.[1];
  const hostAddress = parseNetworkAddress(xml);
  return bridge && hostAddress ? { bridge, hostAddress } : { error: "not found, or without a bridge and an IPv4 address" };
};

// VM-D11: the public address of the host's network, as OpenDNS sees it (one DNS query); null when unknown.
// Only a public IPv4 address is kept: anything else is already in the blocked ranges or not an address.
const PUBLIC_IPV4 = /^(?!10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)(\d{1,3}\.){3}\d{1,3}$/;
const observePublicAddress = (commands) => {
  if (!commands.dig) return null;
  const answer = capture("dig", ["+short", "+time=3", "+tries=1", "myip.opendns.com", "@resolver1.opendns.com"]).trim().split("\n").at(-1) ?? "";
  return PUBLIC_IPV4.test(answer) ? answer : null;
};

const observeFile = (path) => {
  const content = readFileText(path);
  return { exists: typeof content === "string", content: content ?? null };
};

// LNX-R3: a unit's state as two booleans, for host-facts' libvirtLayout.
const unitFacts = (unit) => ({
  enabled: ["enabled", "enabled-runtime"].includes(capture("systemctl", ["is-enabled", unit]).trim()),
  active: capture("systemctl", ["is-active", unit]).trim() === "active",
});

const observe = (remove) => {
  const commands = Object.fromEntries(REQUIRED_TOOLS.map((name) => [name, findCommand(name)]));
  const root = isRoot();
  const libvirt = commands.systemctl ? libvirtLayout({ unit: unitFacts, commands: { libvirtd: findCommand("libvirtd"), virtqemud: findCommand("virtqemud") } }) : null;
  return {
    libvirt,
    isRoot: root,
    commands,
    network: observeNetwork(commands),
    rulesFile: observeFile(RULES_PATH),
    unitFile: observeFile(UNIT_PATH),
    // Enabled means its [Install] links exist too: every daemon of the layout requires it (fail closed, VM-D10, LNX-R3).
    unitEnabled:
      root && commands.systemctl
        ? capture("systemctl", ["is-enabled", UNIT_NAME]).trim() === "enabled" &&
          requiredByAll(capture("systemctl", ["show", "--property=RequiredBy", "--value", UNIT_NAME]), firewallDaemons(libvirt ?? "libvirtd"))
        : false,
    tablesLoaded: root && commands.nft ? capture("nft", ["list", "tables"]).split("\n").map((line) => line.replace(/^table\s+/, "").trim()).filter(Boolean) : [],
    remove,
    publicAddress: remove ? null : observePublicAddress({ dig: findCommand("dig") }),
  };
};

const staged = (path) => `${path}.new`;

// A fresh file next to the target (a stale one is removed first, so the mode is always ours), synced to disk.
const writeStaged = ({ path, content, mode }) => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o755 });
  rmSync(staged(path), { force: true });
  const fd = openSync(staged(path), "wx", mode);
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
};

// Renamed over the target, then the folder synced: after a power loss the file is the old one or the new one.
const install = (path) => {
  renameSync(staged(path), path);
  const dir = openSync(dirname(path), "r");
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
};

const applyFirewallAction = async (action) => {
  switch (action.type) {
    // The rules reach their path only after nft accepted them (checkRules): a failed check leaves the old
    // file, so the next run plans the change again. Other files are installed at once.
    case "writeFile":
      writeStaged(action);
      return action.path === RULES_PATH ? undefined : install(action.path);
    case "checkRules":
      run("nft", ["--check", "--file", staged(action.path)]);
      return install(action.path);
    case "daemonReload":
      return run("systemctl", ["daemon-reload"]);
    // reenable: the [Install] links are rebuilt from the current unit file (enable alone keeps old ones).
    case "enableUnit":
      return run("systemctl", ["reenable", action.unit]);
    // Reload when running (ExecReload: one transaction, no gap), start otherwise.
    case "restartUnit":
      return run("systemctl", ["reload-or-restart", action.unit]);
    // libvirt's daemons require the unit: ignoring dependencies stops the firewall alone, not libvirt.
    case "stopUnit":
      return run("systemctl", ["stop", "--job-mode=ignore-dependencies", action.unit]);
    case "disableUnit":
      return run("systemctl", ["disable", action.unit]);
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
  const plan = planVmFirewall(observe(commandLine.remove));
  console.log(formatPlan(`vm-firewall${commandLine.remove ? " --remove" : ""}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun || plan.actions.length === 0) return 0;
  console.log("");
  return (await applyPlan(plan.actions, applyFirewallAction, FAILURE_HINT)) ? 0 : 1;
};

process.exitCode = await main();
