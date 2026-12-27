// I/O side of nbs start and nbs stop (spec docs/specs/CMD-user-commands.md): reads the host's and the VM's state,
// and runs commands in the VM. Runs as the user, through libvirt (group libvirt) and SSH to agent@<vm>.
// VM-D16: everything the VM prints is captured and made printable before it reaches the terminal.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { parsePoolPath } from "./base-image-plan.mjs";
import { newestBaseImage, vmPaths } from "./create-vm-plan.mjs";
import { quietly } from "./host.mjs";
import { LIBVIRT_URI, domainAddress, tool, toolEnvironment } from "./libvirt.mjs";
import { parseMemAvailableKiB, parseVmProbe, vmProbeScript } from "./nbs-vm-plan.mjs";
import { loginShell } from "./provision-vm-plan.mjs";
import { printable, sshWaitHint, vmName, vmSshOptions } from "./vm-content.mjs";

const POLL_INTERVAL_MS = 5 * 1000;
const POLL_TIMEOUT_MS = 15 * 1000;
/** CMD-F20: a fetch over a slow link must not be cut in the middle of a merge. */
const VM_COMMAND_TIMEOUT_MS = 10 * 60 * 1000;
/** VM-D16: most output kept from one command in the VM. */
const VM_OUTPUT_MAX_BYTES = 10 * 1024 ** 2;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const virshArgs = (...args) => ["--connect", LIBVIRT_URI, ...args];
const lastLine = (text) => printable(String(text ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "");
const MISSING_DOMAIN = /failed to get domain|Domain not found/i;

// UI-F4: a read of libvirt's state never waits forever on a stuck libvirtd (nbs ui serves pages from these reads).
const VIRSH_READ_TIMEOUT_MS = 20000;
const readFailure = (error) =>
  error.code === "ETIMEDOUT" ? `libvirt did not answer within ${VIRSH_READ_TIMEOUT_MS / 1000} s` : lastLine(error.stderr) || error.message;

/** The VM's state as `virsh domstate` says it; null when it doesn't exist; domainError when libvirt can't be asked. */
export const observeDomain = (name) => {
  try {
    return { domainState: tool("virsh", virshArgs("domstate", name), { quiet: true, timeoutMs: VIRSH_READ_TIMEOUT_MS }).trim() };
  } catch (error) {
    const stderr = String(error.stderr ?? "");
    return MISSING_DOMAIN.test(stderr) ? { domainState: null } : { domainState: null, domainError: readFailure(error) };
  }
};

/** CMD-R7: what the host needs to plan nbs start. */
export const observeHost = (project) => ({
  project,
  ...observeDomain(vmName(project.name)),
  availableKiB: quietly(() => parseMemAvailableKiB(readFileSync("/proc/meminfo", "utf8")), null),
  runningVms: quietly(
    () =>
      tool("virsh", virshArgs("list", "--name"), { quiet: true })
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    null,
  ),
});

/** The VM's address and its recorded host key file (create-vm wrote it in the pool), or why they can't be had. */
export const vmAccess = (config, project) => {
  const name = vmName(project.name);
  try {
    const poolPath = parsePoolPath(tool("virsh", virshArgs("pool-dumpxml", config.libvirtPool), { quiet: true }));
    if (!poolPath) return { error: `pool ${config.libvirtPool} has no folder` };
    const knownHostsFile = vmPaths(poolPath, project.name).knownHosts;
    // CMD-F22: without the recorded host key, no SSH call can succeed: say so at once.
    if (!existsSync(knownHostsFile)) return { error: `${knownHostsFile} is missing (written by create-vm): run nbs project update ${project.name}`, final: true };
    const address = domainAddress(name);
    return address ? { address, knownHostsFile } : { error: `${name} has no IPv4 address yet` };
  } catch (error) {
    return { error: lastLine(error.stderr) || error.message };
  }
};

const ssh = (access, remoteCommand, timeoutMs, input) =>
  spawnSync("ssh", [...vmSshOptions(access.knownHostsFile), `agent@${access.address}`, remoteCommand], {
    encoding: "utf8",
    env: toolEnvironment(),
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    input,
    timeout: timeoutMs,
    maxBuffer: VM_OUTPUT_MAX_BYTES,
  });

/** Why a command in the VM failed, in one line, from spawnSync's result. */
export const failureReason = ({ error, status, stderr }, timeoutMs) => {
  if (error?.code === "ETIMEDOUT") return `no answer within ${Math.round(timeoutMs / 60000)} min`;
  if (error?.code === "ENOBUFS") return `stopped: more than ${VM_OUTPUT_MAX_BYTES / 1024 ** 2} MiB of output`;
  // EPIPE: ssh ended before it had read its whole input (no connection, say); its own words say why.
  const endedFirst = error?.code === "EPIPE" && typeof status === "number";
  return error && !endedFirst ? error.message : lastLine(stderr) || `exit ${status}`;
};

/**
 * Runs a bash script in the VM as agent, in a login shell (the dotfiles' PATH). Its output is captured, never
 * streamed raw (VM-D16).
 * @param {{address?: string, knownHostsFile?: string}} access vmAccess's
 * @param {string} script
 * @param {{timeoutMs?: number, input?: string}} [options] input: the script's standard input, none by default. A text
 *   over about 90 KB must go there: Linux takes no command-line argument over 128 KiB, and base64 adds a third.
 * @returns {{ok: true, stdout: string, stderr: string} | {ok: false, stdout: string, stderr: string, error: string, status: number | null}}
 *   stdout and stderr made printable
 */
export const runInVm = (access, script, { timeoutMs = VM_COMMAND_TIMEOUT_MS, input } = {}) => {
  const result = ssh(access, loginShell(script), timeoutMs, input);
  const stdout = printable(result.stdout ?? "");
  const stderr = printable(result.stderr ?? "");
  if (result.status === 0) return { ok: true, stdout, stderr };
  // FLW-S5: the script's exit status (null when it didn't end by itself), for a script that gives one a meaning.
  return { ok: false, stdout, stderr, error: failureReason(result, timeoutMs), status: result.status ?? null };
};

/** CMD-R10: the VM's state from one read-only SSH call. */
export const probeVm = (access, projectName) => {
  const answer = runInVm(access, vmProbeScript(projectName));
  return answer.ok ? parseVmProbe(answer.stdout) : { ok: false, error: answer.error };
};

/**
 * CMD-R7, CMD-F21: waits until the VM has an address and answers over SSH (a plain `true`, no login shell), each try
 * bounded; a changed host key ends the wait at once. Resolves to its access, or {error}.
 */
export const waitForSsh = async (config, project, timeoutMinutes) => {
  const deadline = Date.now() + timeoutMinutes * 60 * 1000;
  let last = "no answer yet";
  for (;;) {
    const access = vmAccess(config, project);
    if (access.final) return access;
    if (access.error) last = access.error;
    else {
      const answer = ssh(access, "true", Math.max(1000, Math.min(POLL_TIMEOUT_MS, deadline - Date.now())));
      if (answer.status === 0) return access;
      // ssh could not run at all (missing, bad PATH): waiting won't help.
      if (answer.error && answer.error.code !== "ETIMEDOUT") return { error: `ssh could not run: ${answer.error.message}` };
      last = lastLine(answer.stderr) || "no answer";
      if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/.test(answer.stderr ?? "")) {
        return { error: `${vmName(project.name)}: ${sshWaitHint(answer.stderr)}` };
      }
    }
    if (Date.now() > deadline) return { error: `${vmName(project.name)} did not answer over SSH within ${timeoutMinutes} min (${last})` };
    await sleep(POLL_INTERVAL_MS);
  }
};

/** Starts a VM that is shut off; throws with libvirt's reason. */
export const startVm = (name) => {
  try {
    tool("virsh", virshArgs("start", name), { quiet: true });
  } catch (error) {
    throw new Error(`${name} did not start: ${lastLine(error.stderr) || error.message}`);
  }
};

/**
 * CMD-R8: asks the VM to shut down and waits until libvirt says it is off. Resolves to true when off in time, false
 * when it still runs at the deadline (never forced, CMD-D9). Throws when libvirt refuses the shutdown.
 */
export const shutDownVm = async (name, timeoutMinutes) => {
  try {
    tool("virsh", virshArgs("shutdown", name), { quiet: true });
  } catch (error) {
    // Powered off on its own since it was read: that is what was asked.
    if (observeDomain(name).domainState === "shut off") return true;
    throw new Error(`${name} did not accept the shutdown: ${lastLine(error.stderr) || error.message}`);
  }
  const deadline = Date.now() + timeoutMinutes * 60 * 1000;
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    const { domainState, domainError } = observeDomain(name);
    if (domainState === "shut off") return true;
    // CMD-F37: libvirt unreachable, or the VM gone: waiting can't tell, and destroy would be the wrong advice.
    if (domainError) throw new Error(`cannot ask libvirt about ${name} while it shuts down: ${domainError}`);
    if (domainState === null) throw new Error(`${name} disappeared from libvirt while it shut down`);
  }
  return false;
};

// CMD-R5, UI-R3: whether the pool holds no published base image; null with the reason when it can't be read (no virsh, no pool).
export const observeBaseImage = (pool) => {
  try {
    const path = parsePoolPath(tool("virsh", ["--connect", LIBVIRT_URI, "pool-dumpxml", pool], { quiet: true, timeoutMs: VIRSH_READ_TIMEOUT_MS }));
    return path ? { noBaseImage: newestBaseImage(readdirSync(path)) === null } : { noBaseImage: null, error: `pool ${pool} has no folder` };
  } catch (error) {
    return { noBaseImage: null, error: readFailure(error) };
  }
};
