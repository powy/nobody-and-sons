// I/O side of nbs start and nbs stop (spec docs/specs/CMD-user-commands.md): reads the host's and the VM's state,
// and applies the plans of ./nbs-vm-plan.mjs. Runs as the user, through libvirt (group libvirt) and SSH to agent@<vm>.
import { readFileSync } from "node:fs";
import { parsePoolPath } from "./base-image-plan.mjs";
import { vmPaths } from "./create-vm-plan.mjs";
import { LIBVIRT_URI, domainAddress, tool } from "./libvirt.mjs";
import { parseMemAvailableKiB, parseVmProbe, vmProbeScript } from "./nbs-vm-plan.mjs";
import { loginShell } from "./provision-vm-plan.mjs";
import { printable, vmName, vmSshOptions } from "./vm-content.mjs";

const POLL_INTERVAL_MS = 5 * 1000;
const VM_COMMAND_TIMEOUT_MS = 2 * 60 * 1000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const virsh = (...args) => tool("virsh", ["--connect", LIBVIRT_URI, ...args], { quiet: true });
const firstLine = (error) => printable((error.stderr?.toString() || error.message).trim().split("\n").at(-1) ?? "");

/** The VM's state as `virsh domstate` says it, or null when the VM doesn't exist. */
export const observeDomainState = (name) => {
  try {
    return virsh("domstate", name).trim();
  } catch {
    return null;
  }
};

/** CMD-R7: what the host needs to plan nbs start. */
export const observeHost = (project) => ({
  project,
  domainState: observeDomainState(vmName(project.name)),
  availableKiB: (() => {
    try {
      return parseMemAvailableKiB(readFileSync("/proc/meminfo", "utf8"));
    } catch {
      return null;
    }
  })(),
  runningVms: (() => {
    try {
      return virsh("list", "--name").split("\n").map((line) => line.trim()).filter(Boolean);
    } catch {
      return [];
    }
  })(),
});

/** The VM's address and its recorded host key file (create-vm wrote it in the pool), or why they can't be had. */
export const vmAccess = (config, project) => {
  try {
    const poolPath = parsePoolPath(virsh("pool-dumpxml", config.libvirtPool));
    if (!poolPath) return { error: `pool ${config.libvirtPool} has no folder` };
    const address = domainAddress(vmName(project.name));
    return address ? { address, knownHostsFile: vmPaths(poolPath, project.name).knownHosts } : { error: `${vmName(project.name)} has no IPv4 address yet` };
  } catch (error) {
    return { error: firstLine(error) };
  }
};

/** Runs a bash script in the VM as agent (login shell: the dotfiles' PATH), its output shown. Resolves to true on success. */
export const runInVm = (access, script, { capture = false } = {}) => {
  try {
    const output = tool("ssh", [...vmSshOptions(access.knownHostsFile), `agent@${access.address}`, loginShell(script)], {
      capture,
      quiet: capture,
      timeoutMs: VM_COMMAND_TIMEOUT_MS,
    });
    return { ok: true, output: capture ? printable(output) : "" };
  } catch (error) {
    return { ok: false, error: firstLine(error) };
  }
};

/** CMD-R10: the VM's state from one read-only SSH call. */
export const probeVm = (access, projectName) => {
  const answer = runInVm(access, vmProbeScript(projectName), { capture: true });
  if (!answer.ok) return { ok: false, error: answer.error };
  return parseVmProbe(answer.output);
};

/** CMD-R7: waits until the VM has an address and answers over SSH; resolves to its access, or an error. */
export const waitForSsh = async (config, project, timeoutMinutes) => {
  const deadline = Date.now() + timeoutMinutes * 60 * 1000;
  let last = "no answer yet";
  for (;;) {
    const access = vmAccess(config, project);
    if (access.error) last = access.error;
    else {
      const answer = runInVm(access, "true", { capture: true });
      if (answer.ok) return access;
      last = answer.error;
    }
    if (Date.now() > deadline) return { error: `${vmName(project.name)} did not answer over SSH within ${timeoutMinutes} min (${last})` };
    await sleep(POLL_INTERVAL_MS);
  }
};

/** Starts a VM that is shut off. */
export const startVm = (name) => {
  try {
    virsh("start", name);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: firstLine(error) };
  }
};
