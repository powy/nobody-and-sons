// I/O side of the per-VM log key (spec docs/specs/HRLY-hourly-service.md, HRLY-R8): what ops/vm-log-key.mjs and
// install-host observe before planning it (ops/lib/vm-log-key-plan.mjs). Run as root; a dry run without root sees
// factory's folder as unreadable, and the plan says so.
import { parsePoolPath } from "./base-image-plan.mjs";
import { vmPaths } from "./create-vm-plan.mjs";
import { findCommand, observePath, quietly, readFileText, run } from "./host.mjs";
import { PUBLISHED_KEYS_DIR, VM_KEYS_DIR } from "./layout.mjs";
import { LIBVIRT_URI } from "./libvirt.mjs";
import { logKeyPaths } from "./vm-log-key-plan.mjs";
import { vmName } from "./vm-content.mjs";

// Read-only libvirt (HRLY-R8): the tool never needs to change anything there.
const virshReadOnly = (...args) => run("virsh", ["--connect", LIBVIRT_URI, "--readonly", ...args], { capture: true });

const keyPart = (text) => text?.trim().split(/\s+/).slice(0, 2).join(" ") ?? null;

// Whether a private key gives the public half beside it: null when either can't be read.
const keyMatches = (keyPath, pubText, observedKey) => {
  if (!observedKey.exists || observedKey.kind !== "file" || typeof pubText !== "string" || !findCommand("ssh-keygen")) return null;
  return quietly(() => keyPart(run("ssh-keygen", ["-y", "-f", keyPath], { capture: true })) === keyPart(pubText), null);
};

const fingerprint = (pubPath, observedPub) =>
  observedPub.exists && observedPub.kind === "file" && findCommand("ssh-keygen") ? quietly(() => run("ssh-keygen", ["-l", "-f", pubPath], { capture: true }).trim(), null) : null;

// The pin create-vm wrote, in the configured pool's folder.
const observePin = (config, project) => {
  if (!findCommand("virsh")) return { error: "virsh is not installed yet" };
  const poolPath = quietly(() => parsePoolPath(virshReadOnly("pool-dumpxml", config.libvirtPool)), null);
  if (!poolPath) return { error: `libvirt pool ${config.libvirtPool} not found, or not a directory pool` };
  const path = vmPaths(poolPath, project).knownHosts;
  return { path, text: readFileText(path) ?? null };
};

const observeVm = (project) => {
  const name = vmName(project);
  const running = quietly(() => virshReadOnly("domstate", name).trim() === "running", false);
  const address = running ? quietly(() => virshReadOnly("domifaddr", name, "--source", "lease").match(/ipv4\s+([0-9.]+)\/\d+/)?.[1] ?? null, null) : null;
  return { running, address };
};

/**
 * Everything planVmLogKey reads for one project.
 * @param {object} config parsed config
 * @param {string} project
 * @param {{accounts: object, withVm?: boolean}} options withVm: read the VM's state (only --rotate needs it)
 */
export const observeVmLogKey = (config, project, { accounts, withVm = false }) => {
  const paths = logKeyPaths(project);
  const observedPaths = Object.fromEntries(
    [VM_KEYS_DIR, paths.dir, paths.key, paths.pub, paths.nextKey, paths.nextPub, paths.knownHosts, PUBLISHED_KEYS_DIR, paths.published, paths.publishedNext].map((path) => [path, observePath(path, accounts)]),
  );
  const texts = {
    pub: readFileText(paths.pub),
    nextPub: readFileText(paths.nextPub),
    knownHosts: readFileText(paths.knownHosts),
    published: readFileText(paths.published),
    publishedNext: readFileText(paths.publishedNext),
  };
  return {
    projectName: project,
    paths: observedPaths,
    texts,
    keyMatches: keyMatches(paths.key, texts.pub, observedPaths[paths.key]),
    nextMatches: keyMatches(paths.nextKey, texts.nextPub, observedPaths[paths.nextKey]),
    fingerprint: fingerprint(paths.pub, observedPaths[paths.pub]),
    pin: observePin(config, project),
    vm: withVm ? observeVm(project) : { running: false, address: null },
  };
};
