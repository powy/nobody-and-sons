// Pure core of ops/vm-firewall.mjs (VM-R5, VM-D10): from the observed host, the plan that installs,
// refreshes or removes the VM firewall. The shell observes (as root), checks the rules with `nft -c`
// and applies.
import { RULES_PATH, TABLES, UNIT_NAME, UNIT_PATH, firewallDaemons, firewallRules, firewallUnit } from "./firewall-content.mjs";
import { emptyPlan } from "./plan.mjs";

type Plan = { stops: string[]; actions: Array<Record<string, unknown>>; notes: string[] };
type Layout = "libvirtd" | "separate" | "both" | null;
type FileFacts = { exists: boolean; content: string | null };
/**
 * isRoot, commands ({name: path|null}), network ({bridge, hostAddress} or {error}), rulesFile and unitFile, unitEnabled,
 * tablesLoaded (names of the factory's tables present in the ruleset), remove, publicAddress (the network's public IPv4
 * address, or null when it couldn't be found: VM-D11), libvirt (firewallLayout's answer; absent: libvirtd, as before
 * LNX-R3).
 */
type FirewallFacts = {
  isRoot: boolean;
  commands: Record<string, string | null>;
  network: { bridge?: string; hostAddress?: string; error?: string };
  rulesFile: FileFacts;
  unitFile: FileFacts;
  unitEnabled: boolean;
  tablesLoaded: string[];
  remove?: boolean;
  publicAddress?: string | null;
  libvirt?: Layout;
};

export const REQUIRED_TOOLS = ["nft", "systemctl", "virsh"];

const LIBVIRTD_UNITS = ["libvirtd.service", "libvirtd.socket"];
const SEPARATE_UNITS = ["virtqemud.service", "virtqemud.socket"];

/**
 * LNX-R3, LNX-D6, LNX-D10: libvirt's layout from its units alone, never its binaries. Enablement decides, so a daemon
 * that exits when idle can't change it between runs; both layouts enabled is "both" (each can start VMs at boot). A
 * unit only active counts when none is enabled. null when no unit is enabled or active.
 */
export const firewallLayout = (unit: (name: string) => { enabled: boolean; active: boolean }): Layout => {
  const any = (names: string[], state: "enabled" | "active") => names.some((name) => unit(name)[state]);
  const libvirtd = any(LIBVIRTD_UNITS, "enabled");
  const separate = any(SEPARATE_UNITS, "enabled");
  if (libvirtd && separate) return "both";
  if (separate) return "separate";
  if (libvirtd) return "libvirtd";
  if (any(SEPARATE_UNITS, "active")) return "separate";
  if (any(LIBVIRTD_UNITS, "active")) return "libvirtd";
  return null;
};

/**
 * The plan (pure). Install: write the rules file and the unit when missing or different, check the rules,
 * reload systemd when the unit changed, enable the unit, and (re)load the rules when they changed or are
 * not loaded. Nothing to do when all is in place. Remove: stop and disable the unit (which deletes the
 * tables); the files stay.
 */
export const planVmFirewall = (facts: FirewallFacts): Plan => {
  const missingTools = REQUIRED_TOOLS.filter((name) => !facts.commands[name]);
  const stops = [
    ...(facts.isRoot ? [] : ["the firewall is the host's: run it with sudo, --dry-run too (it reads root-only files)"]),
    ...(missingTools.length ? [`missing tools: ${missingTools.join(", ")} (Debian: nftables, systemd, libvirt-clients)`] : []),
    ...(facts.remove || !facts.network.error ? [] : [`libvirt network default: ${facts.network.error} (virsh net-info default)`]),
    // LNX-R3: no daemon to require the unit, so it couldn't fail closed.
    ...(facts.remove || facts.libvirt !== null || missingTools.length ? [] : ["no libvirt daemon is enabled or active (libvirt isn't installed, or isn't set up): set it up, then run again"]),
  ];
  if (stops.length) return { ...emptyPlan(), stops };
  if (facts.remove && !facts.unitFile.exists && !facts.unitEnabled && facts.tablesLoaded.length === 0) {
    return { ...emptyPlan(), notes: ["no VM firewall installed: nothing to remove"] };
  }
  if (facts.remove) {
    return {
      ...emptyPlan(),
      actions: [
        { type: "stopUnit", unit: UNIT_NAME },
        { type: "disableUnit", unit: UNIT_NAME },
      ],
      notes: [`the VMs are no longer filtered: they reach the host, the LAN and each other again. ${RULES_PATH} and ${UNIT_PATH} are kept; run without --remove to filter again`],
    };
  }
  // The network was read (an error stops above).
  const network = facts.network as { bridge: string; hostAddress: string };
  const rules = firewallRules({ ...network, publicAddress: facts.publicAddress ?? null });
  const unit = firewallUnit(firewallDaemons(facts.libvirt ?? "libvirtd"));
  const rulesChanged = facts.rulesFile.content !== rules;
  const unitChanged = facts.unitFile.content !== unit;
  const allLoaded = TABLES.every(({ family, name }) => facts.tablesLoaded.includes(`${family} ${name}`));
  return {
    ...emptyPlan(),
    actions: [
      ...(rulesChanged ? [{ type: "writeFile", path: RULES_PATH, content: rules, mode: 0o600 }, { type: "checkRules", path: RULES_PATH }] : []),
      ...(unitChanged ? [{ type: "writeFile", path: UNIT_PATH, content: unit, mode: 0o644 }, { type: "daemonReload" }] : []),
      // A changed unit is enabled again: systemd creates its [Install] links (RequiredBy) only on enable.
      ...(facts.unitEnabled && !unitChanged ? [] : [{ type: "enableUnit", unit: UNIT_NAME }]),
      ...(rulesChanged || unitChanged || !allLoaded ? [{ type: "restartUnit", unit: UNIT_NAME }] : []),
    ],
    notes: [
      `from ${facts.network.bridge}: the internet only; the host answers DNS, DHCP and SSH on ${facts.network.hostAddress}. Undo: sudo node ops/vm-firewall.mjs --remove`,
      facts.publicAddress
        ? "your public address is blocked too (router hairpin, VM-D11): run this again when your ISP changes it"
        : "your public address could not be found: the router's admin page stays reachable through it (VM-D11)",
    ],
  };
};
