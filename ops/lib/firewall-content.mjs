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

const notImplemented = () => {
  throw new Error("not implemented");
};

/**
 * VM-R5: the nftables rules. From a VM (interface `bridge`):
 * - to the host: replies to the host's own connections, DNS and DHCP from libvirt, SSH to `hostAddress` only;
 *   everything else is dropped;
 * - through the host: anything to BLOCKED_RANGES is dropped (the internet stays open, ADR-0005); no IPv6;
 * - to another VM on the same bridge: dropped (bridged traffic, so a bridge-family table).
 * The file replaces only the factory's tables, so it can be loaded again at any time.
 * @param {{bridge: string, hostAddress: string}} inputs
 * @returns {string}
 */
export const firewallRules = (_inputs) => notImplemented();

/**
 * The systemd unit: a oneshot that loads RULES_PATH before the network and libvirt come up (so an
 * autostarted VM never runs unfiltered) and deletes the factory's tables when stopped.
 * @returns {string}
 */
export const firewallUnit = () => notImplemented();
