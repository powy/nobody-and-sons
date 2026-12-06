// The libvirt pool step's observation (spec docs/specs/HOST-host-install.md, HOST-R14): what planLibvirtPool needs,
// read from virsh, the group file and the pool's folder. Used by install-host and ops/libvirt-pool.mjs.
import { findCommand, observePath } from "./host.mjs";
import { LIBVIRT_URI, tool } from "./libvirt.mjs";
import { parsePoolInfo, poolFolder } from "./libvirt-pool-plan.mjs";

const firstLine = (error) => String(error.stderr || error.message).trim().split("\n")[0];

const observePool = (name) => {
  try {
    return parsePoolInfo(tool("virsh", ["--connect", LIBVIRT_URI, "pool-info", name], { quiet: true }));
  } catch (error) {
    return /failed to get pool|storage pool not found/i.test(String(error.stderr)) ? { exists: false } : { error: firstLine(error) };
  }
};

/**
 * HOST-R14: the facts of planLibvirtPool for one pool.
 * @param {string} name
 * @param {{gid: (name: string) => number|undefined, userName: Function, groupName: Function}} accounts readAccounts()
 */
export const observeLibvirtPool = (name, accounts) => {
  const virsh = Boolean(findCommand("virsh"));
  const observed = observePath(poolFolder(name), accounts);
  const folder = observed.unreadable
    ? { error: "EACCES" }
    : observed.exists
      ? { exists: true, isDir: observed.kind === "dir", isSymlink: observed.kind === "symlink", owner: observed.owner, group: observed.group, mode: observed.mode }
      : { exists: false };
  return { virsh, libvirtGroup: accounts.gid("libvirt") !== undefined, pool: virsh ? observePool(name) : null, folder };
};
