// The libvirt pool step's observation (spec docs/specs/HOST-host-install.md, HOST-R14): what planLibvirtPool needs,
// read from virsh, the group file and the pool's folder. Used by install-host and ops/libvirt-pool.mjs.
import { parsePoolPath } from "./base-image-plan.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { findCommand, isRoot, observePath } from "./host.mjs";
import { LIBVIRT_URI, tool } from "./libvirt.mjs";
import { parsePoolInfo, poolFolder, poolInfoError } from "./libvirt-pool-plan.mjs";

const lastLine = (error) => String(error.stderr || error.message).trim().split("\n").filter(Boolean).at(-1)?.slice(0, 300) ?? "virsh failed";

const virsh = (...args) => tool("virsh", ["--connect", LIBVIRT_URI, ...args], { quiet: true });

const observePool = (name) => {
  try {
    const info = parsePoolInfo(virsh("pool-info", name));
    try {
      const target = parsePoolPath(virsh("pool-dumpxml", name));
      return target ? { ...info, target } : { ...info, target: null, targetError: "no target path in its definition" };
    } catch (error) {
      // Its folder is only named in a note: unread, the note says so.
      return { ...info, target: null, targetError: lastLine(error) };
    }
  } catch (error) {
    return poolInfoError(String(error.stderr || error.message));
  }
};

/**
 * HOST-R14: the facts of planLibvirtPool for one pool. libvirt counts as installed with virsh and its daemon:
 * libvirtd, or virtqemud on hosts with libvirt's per-driver daemons (Fedora family, ADR-0013); virsh alone can't
 * reach a daemon not installed yet.
 * @param {string} name
 * @param {{gid: (name: string) => number|undefined, userName: Function, groupName: Function}} accounts readAccounts()
 */
export const observeLibvirtPool = (name, accounts, { dryRun = false, folder: path = poolFolder(name), selinux = false } = {}) => {
  const installed = Boolean(findCommand("virsh") && (findCommand("libvirtd") || findCommand("virtqemud")));
  const observed = observePath(path, accounts);
  const folder = observed.unreadable
    ? { error: "EACCES" }
    : observed.exists
      ? { exists: true, isDir: observed.kind === "dir", isSymlink: observed.kind === "symlink", owner: observed.owner, group: observed.group, mode: observed.mode }
      : { exists: false };
  const base = { virsh: installed, root: isRoot(), dryRun, libvirtGroup: accounts.gid("libvirt") !== undefined, pool: installed ? observePool(name) : null, folder };
  // WS-S4: for the instance's pool, SELinux's mode and the folder's label (ADR-0013), and whether semanage is there.
  return selinux ? { ...base, selinux: observeSelinux(path), semanage: Boolean(findCommand("semanage")) } : base;
};

/** SELinux's mode (absent: not enforcing) and a folder's label (null when missing or unread). */
const observeSelinux = (path) => {
  let enforce;
  try {
    enforce = readFileSync("/sys/fs/selinux/enforce", "utf8").trim();
  } catch (error) {
    return error.code === "ENOENT" ? { enforcing: false } : { error: error.code ?? String(error.message) };
  }
  let label = null;
  try {
    label = execFileSync("stat", ["-c", "%C", "--", path], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    label = null;
  }
  return { enforcing: enforce === "1", label };
};
