// The host firewall for the VMs (VM-R5, VM-D10, ADR-0005): the nftables rules file and the systemd
// unit that loads it. Pure text generation; ops/vm-firewall.mjs writes the files.

/** The rules file, read by `nft -f` (root only). */
export const RULES_PATH = "/etc/nbs/vm-firewall.nft";

/** The unit that loads the rules at boot, before libvirt starts the VMs. */
export const UNIT_NAME = "nbs-vm-firewall.service";
export const UNIT_PATH = `/etc/systemd/system/${UNIT_NAME}`;

/** The two nftables tables the factory owns; nothing else in the ruleset is touched. */
export const TABLES = [
  { family: "inet", name: "nbs_vm" },
  { family: "bridge", name: "nbs_vm" },
];

/**
 * IPv4 ranges a VM may never reach through the host (VM-D10): private networks (the LAN, Docker's and
 * libvirt's own), carrier-grade NAT, loopback, link-local, multicast and reserved ranges.
 */
export const BLOCKED_RANGES = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "224.0.0.0/4",
  "240.0.0.0/4",
];

/**
 * VM-R5: the nftables rules. From a VM (interface `bridge`):
 * - to the host: replies to the host's own connections, DNS and DHCP from libvirt, SSH to `hostAddress` only;
 *   everything else is dropped;
 * - through the host: anything to BLOCKED_RANGES is dropped (the internet stays open, ADR-0005); no IPv6;
 * - to another VM on the same bridge: dropped (bridged traffic, so a bridge-family table).
 * - to the host network's own public address, when known: dropped (VM-D11: the router would serve its admin
 *   page to a VM coming back in through NAT hairpin, masqueraded as the host);
 * The file replaces only the factory's tables, so it can be loaded again at any time.
 * @param {{bridge: string, hostAddress: string, publicAddress?: string|null}} inputs
 * @returns {string}
 */
export const firewallRules = ({ bridge, hostAddress, publicAddress = null }) => {
  const fromVm = `iifname "${bridge}"`;
  const replace = TABLES.flatMap(({ family, name }) => [`table ${family} ${name}`, `delete table ${family} ${name}`]);
  return [
    "#!/usr/sbin/nft -f",
    "# Firewall for the project VMs (nobody-and-sons, VM-R5, VM-D10, ADR-0005).",
    "# Written by ops/vm-firewall.mjs: change the script, not this file. Only the factory's tables are replaced.",
    ...replace,
    "",
    "table inet nbs_vm {",
    "  set blocked {",
    "    type ipv4_addr",
    "    flags interval",
    `    elements = { ${BLOCKED_RANGES.join(", ")} }`,
    "  }",
    "",
    "  # From a VM to the host itself.",
    "  chain input {",
    "    type filter hook input priority filter - 10; policy accept;",
    `    ${fromVm} ct state established,related accept`,
    `    ${fromVm} ip daddr != { ${hostAddress}, 255.255.255.255 } counter drop`,
    `    ${fromVm} udp dport { 53, 67 } accept`,
    `    ${fromVm} tcp dport 53 accept`,
    `    ${fromVm} ip daddr ${hostAddress} tcp dport 22 accept`,
    `    ${fromVm} counter drop`,
    "  }",
    "",
    "  # From a VM through the host: the internet only (libvirt's NAT rules accept it).",
    "  chain forward {",
    "    type filter hook forward priority filter - 10; policy accept;",
    `    ${fromVm} ip daddr @blocked counter drop`,
    ...(publicAddress ? [`    ${fromVm} ip daddr ${publicAddress} counter drop`] : []),
    `    ${fromVm} meta nfproto ipv6 counter drop`,
    "  }",
    "}",
    "",
    "# From one VM to another on the same bridge (switched, so never seen by the inet table).",
    "table bridge nbs_vm {",
    "  chain forward {",
    "    type filter hook forward priority filter; policy accept;",
    `    meta ibrname "${bridge}" meta obrname "${bridge}" counter drop`,
    "  }",
    "}",
    "",
  ].join("\n");
};

const SEPARATE_DAEMONS = ["virtqemud.service", "virtnetworkd.service"];

/**
 * LNX-R3: the daemons that can start a VM or its network, per libvirt layout (firewallLayout): libvirtd, the separate
 * daemons' QEMU driver (the VMs, autostarted ones included) and network driver (the bridge), or all three when both
 * layouts are enabled (each can start VMs at boot).
 * @param {"libvirtd"|"separate"|"both"} layout
 */
export const firewallDaemons = (layout) =>
  layout === "separate" ? SEPARATE_DAEMONS : layout === "both" ? ["libvirtd.service", ...SEPARATE_DAEMONS] : ["libvirtd.service"];

/** LNX-R3: true when systemctl's RequiredBy value (space-separated units) names every daemon. */
export const requiredByAll = (requiredByText, daemons) => {
  const units = requiredByText.split(/\s+/).filter(Boolean);
  return daemons.every((daemon) => units.includes(daemon));
};

/**
 * The systemd unit: a oneshot that loads RULES_PATH before the network and libvirt come up, required by
 * libvirt's daemons (no VM ever runs unfiltered: no rules, no libvirt), reloaded in one transaction,
 * and deleting the factory's tables when stopped.
 * @param {string[]} daemons the units that require it (firewallDaemons), libvirtd's by default
 * @returns {string}
 */
export const firewallUnit = (daemons = ["libvirtd.service"]) =>
  [
    "# Written by nobody-and-sons ops/vm-firewall.mjs (VM-D10): change the script, not this file.",
    "[Unit]",
    "Description=nobody-and-sons: firewall for the project VMs",
    "DefaultDependencies=no",
    "Wants=network-pre.target",
    `Before=network-pre.target ${daemons.join(" ")}`,
    "After=nftables.service",
    "Conflicts=shutdown.target",
    "Before=shutdown.target",
    "",
    "[Service]",
    "Type=oneshot",
    "RemainAfterExit=yes",
    `ExecStart=/usr/sbin/nft -f ${RULES_PATH}`,
    // The file replaces the factory's tables in one transaction: a reload never leaves the VMs unfiltered.
    `ExecReload=/usr/sbin/nft -f ${RULES_PATH}`,
    ...TABLES.map(({ family, name }) => `ExecStop=-/usr/sbin/nft delete table ${family} ${name}`),
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    // Fail closed (VM-D10): libvirt doesn't start, so no VM starts, when the rules can't be loaded.
    `RequiredBy=${daemons.join(" ")}`,
    "",
  ].join("\n");
