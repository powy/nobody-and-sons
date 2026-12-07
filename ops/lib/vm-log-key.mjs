// I/O side of the per-VM log key (spec docs/specs/HRLY-hourly-service.md, HRLY-R8): what ops/vm-log-key.mjs and
// install-host observe before planning it (ops/lib/vm-log-key-plan.mjs). Run as root; a dry run without root sees
// factory's folder as unreadable, and the plan says so. HRLY-F1: files of factory's folder are read as factory, and
// only when they were seen as plain files.
import { parsePoolPath } from "./base-image-plan.mjs";
import { parseDomainAddress, vmPaths } from "./create-vm-plan.mjs";
import { findCommand, isRoot, observePath, quietly, readAsFactory, readFileText, run, sshKeygenAsFactory } from "./host.mjs";
import { LIBVIRT_URI } from "./libvirt.mjs";
import { logKeyPaths, managedPaths } from "./vm-log-key-plan.mjs";
import { vmName } from "./vm-content.mjs";

// Read-only libvirt (HRLY-R8): the tool never needs to change anything there.
const virshReadOnly = (...args) => run("virsh", ["--connect", LIBVIRT_URI, "--readonly", ...args], { capture: true, timeoutMs: 30 * 1000 });

const keyPart = (text) => text.trim().split(/\s+/).slice(0, 2).join(" ");

// The pin create-vm wrote, in the configured pool's folder (the pool is the user's: read by root, never written).
const observePin = (config, project) => {
  if (!findCommand("virsh")) return { error: "virsh is not installed yet" };
  const poolPath = quietly(() => parsePoolPath(virshReadOnly("pool-dumpxml", config.libvirtPool)), null);
  if (!poolPath) return { error: `libvirt pool ${config.libvirtPool} not found, or not a directory pool` };
  const path = vmPaths(poolPath, project).knownHosts;
  const text = readFileText(path);
  return text === undefined ? { error: `${path} can't be read` } : { path, text };
};

const observeVm = (project) => {
  const name = vmName(project);
  const running = quietly(() => virshReadOnly("domstate", name).trim() === "running", false);
  return { running, address: running ? quietly(() => parseDomainAddress(virshReadOnly("domifaddr", name, "--source", "lease")), null) : null };
};

/**
 * Everything planVmLogKey reads for one project (a valid project name: checked before).
 * @param {object} config parsed config
 * @param {string} project
 * @param {{accounts: object, withVm?: boolean}} options withVm: read the VM's state (only --rotate needs it)
 */
export const observeVmLogKey = (config, project, { accounts, withVm = false }) => {
  const paths = logKeyPaths(project);
  const observedPaths = Object.fromEntries(managedPaths(project).map((path) => [path, observePath(path, accounts)]));
  const isFile = (path) => observedPaths[path].exists === true && observedPaths[path].kind === "file";
  const asFactory = isRoot();
  // A file of factory's folder: null when missing, undefined when it can't be read here (no root, not a plain file).
  const factoryText = (path) => (!observedPaths[path].exists ? null : asFactory && isFile(path) ? (readAsFactory(path) ?? undefined) : undefined);
  const rootText = (path) => (!observedPaths[path].exists ? null : isFile(path) ? readFileText(path) : undefined);
  const texts = {
    pub: factoryText(paths.pub),
    nextPub: factoryText(paths.nextPub),
    knownHosts: factoryText(paths.knownHosts),
    published: rootText(paths.published),
    publishedNext: rootText(paths.publishedNext),
  };
  // Whether a private key gives a public half: null when either can't be read.
  const matches = (keyPath, pubText) => {
    if (!asFactory || !isFile(keyPath) || typeof pubText !== "string") return null;
    const derived = sshKeygenAsFactory(["-y", "-f", keyPath]);
    return derived === null ? null : keyPart(derived) === keyPart(pubText);
  };
  return {
    projectName: project,
    paths: observedPaths,
    texts,
    keyMatches: matches(paths.key, texts.pub),
    nextMatches: matches(paths.nextKey, texts.nextPub),
    keyMatchesNextPub: matches(paths.key, texts.nextPub),
    fingerprint: asFactory && isFile(paths.pub) ? (sshKeygenAsFactory(["-l", "-f", paths.pub])?.trim() ?? null) : null,
    pin: observePin(config, project),
    vm: withVm ? observeVm(project) : null,
  };
};
