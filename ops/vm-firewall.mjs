#!/usr/bin/env node
// Installs, refreshes or removes the host firewall of the project VMs (spec docs/specs/VM-project-vm.md,
// VM-R5, VM-D10). Root only: it writes /etc/nbs/vm-firewall.nft and a systemd unit, and loads nftables rules.
//
// Usage: sudo node ops/vm-firewall.mjs [--remove] [--dry-run]
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { parseNetworkAddress } from "./lib/create-vm-plan.mjs";
import { RULES_PATH, UNIT_NAME, UNIT_PATH } from "./lib/firewall-content.mjs";
import { REQUIRED_TOOLS, planVmFirewall } from "./lib/firewall-plan.mjs";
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

const observeFile = (path) => {
  const content = readFileText(path);
  return { exists: typeof content === "string", content: content ?? null };
};

const observe = (remove) => {
  const commands = Object.fromEntries(REQUIRED_TOOLS.map((name) => [name, findCommand(name)]));
  const root = isRoot();
  return {
    isRoot: root,
    commands,
    network: observeNetwork(commands),
    rulesFile: observeFile(RULES_PATH),
    unitFile: observeFile(UNIT_PATH),
    unitEnabled: root && commands.systemctl ? capture("systemctl", ["is-enabled", UNIT_NAME]).trim() === "enabled" : false,
    tablesLoaded: root && commands.nft ? capture("nft", ["list", "tables"]).split("\n").map((line) => line.replace(/^table\s+/, "").trim()).filter(Boolean) : [],
    remove,
  };
};

// The file is written next to its target, then renamed over it: a reader never sees half a file.
const writeFileAtomically = ({ path, content, mode }) => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o755 });
  const temporary = `${path}.new`;
  writeFileSync(temporary, content, { mode });
  renameSync(temporary, path);
};

const applyFirewallAction = async (action) => {
  switch (action.type) {
    case "writeFile":
      return writeFileAtomically(action);
    case "checkRules":
      return run("nft", ["--check", "--file", action.path]);
    case "daemonReload":
      return run("systemctl", ["daemon-reload"]);
    case "enableUnit":
      return run("systemctl", ["enable", action.unit]);
    case "restartUnit":
      return run("systemctl", ["restart", action.unit]);
    case "stopUnit":
      return run("systemctl", ["stop", action.unit]);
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
