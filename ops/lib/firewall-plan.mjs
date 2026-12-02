// Pure core of ops/vm-firewall.mjs (VM-R5, VM-D10): from the observed host, the plan that installs,
// refreshes or removes the VM firewall. The shell observes (as root), checks the rules with `nft -c`
// and applies.

export const REQUIRED_TOOLS = ["nft", "systemctl", "virsh"];

const notImplemented = () => {
  throw new Error("not implemented");
};

/**
 * The plan (pure). Install: write the rules file and the unit when missing or different, check the rules,
 * reload systemd when the unit changed, enable the unit, and (re)load the rules when they changed or are
 * not loaded. Nothing to do when all is in place. Remove: stop and disable the unit (which deletes the
 * tables); the files stay.
 * @param {object} facts isRoot, commands ({name: path|null}), network ({bridge, hostAddress} or {error}),
 *   rulesFile and unitFile ({exists, content}), unitEnabled, tablesLoaded (names of the factory's tables
 *   present in the ruleset), remove (boolean)
 * @returns {{stops: string[], actions: object[], notes: string[]}}
 */
export const planVmFirewall = (_facts) => notImplemented();
