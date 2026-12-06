// The libvirt pool step's observation (spec docs/specs/HOST-host-install.md, HOST-R14): what planLibvirtPool needs,
// read from virsh, the group file and the pool's folder. Used by install-host and ops/libvirt-pool.mjs.
import { parsePoolPath } from "./base-image-plan.mjs";
import { findCommand, isRoot, observePath } from "./host.mjs";
import { LIBVIRT_URI, tool } from "./libvirt.mjs";
import { parsePoolInfo, poolFolder, poolInfoError } from "./libvirt-pool-plan.mjs";

const virsh = (...args) => tool("virsh", ["--connect", LIBVIRT_URI, ...args], { quiet: true });

const observePool = (name) => {
  try {
    const info = parsePoolInfo(virsh("pool-info", name));
    let target = null;
    try {
      target = parsePoolPath(virsh("pool-dumpxml", name));
    } catch {
      // Its folder is only named in a note: unknown, it isn't.
    }
    return { ...info, target };
  } catch (error) {
    return poolInfoError(String(error.stderr || error.message));
  }
};

/**
 * HOST-R14: the facts of planLibvirtPool for one pool. libvirt counts as installed with virsh and its daemon (the
 * pair install-host's prerequisites check): virsh alone can't reach a daemon not installed yet.
 * @param {string} name
 * @param {{gid: (name: string) => number|undefined, userName: Function, groupName: Function}} accounts readAccounts()
 */
export const observeLibvirtPool = (name, accounts) => {
  const installed = Boolean(findCommand("virsh") && findCommand("libvirtd"));
  const observed = observePath(poolFolder(name), accounts);
  const folder = observed.unreadable
    ? { error: "EACCES" }
    : observed.exists
      ? { exists: true, isDir: observed.kind === "dir", isSymlink: observed.kind === "symlink", owner: observed.owner, group: observed.group, mode: observed.mode }
      : { exists: false };
  return { virsh: installed, root: isRoot(), libvirtGroup: accounts.gid("libvirt") !== undefined, pool: installed ? observePool(name) : null, folder };
};
