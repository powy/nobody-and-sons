// The hourly copy (spec docs/specs/HRLY-hourly-service.md, HRLY-R6, HRLY-D9, HRLY-D10): what one pass copies from a
// project VM, through factory's own key and the VM's nbs-log-serve, into the project's archive. Pure; hourly-pass.mjs
// observes and runs it.
import { LOG_MODULES } from "./log-serve.mjs";
import { historyDir, MIN_FREE_BYTES } from "./pull-logs-plan.mjs";
import { logKeySshArgs } from "./vm-log-key-plan.mjs";
import { vmName } from "./vm-content.mjs";

/** A file larger than this is skipped (a VM must not fill the host's disk with one file), as pull-vm-logs. */
const MAX_FILE_SIZE = "200M";
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

const ipv4Number = (text) => {
  const parts = text?.match(IPV4)?.slice(1).map(Number);
  return parts && parts.every((part) => part <= 255) ? parts.reduce((number, part) => number * 256 + part, 0) : null;
};
const ipv4Text = (number) => [24, 16, 8, 0].map((shift) => Math.floor(number / 2 ** shift) % 256).join(".");

/**
 * HRLY-D10: the VMs' IPv4 subnet, from `virsh net-dumpxml default` (netmask or prefix), or null when there is none.
 * @param {string} xml
 */
export const vmNetwork = (xml) => {
  const ip = xml.match(/<ip\s[^>]*>/)?.[0] ?? "";
  if (/family=['"]ipv6['"]/.test(ip)) return null;
  const address = ipv4Number(ip.match(/address=['"]([0-9.]+)['"]/)?.[1]);
  const prefixText = ip.match(/prefix=['"](\d+)['"]/)?.[1];
  const mask = prefixText !== undefined ? 2 ** 32 - 2 ** (32 - Number(prefixText)) : ipv4Number(ip.match(/netmask=['"]([0-9.]+)['"]/)?.[1]);
  if (address === null || mask === null || mask === undefined) return null;
  // A netmask is ones then zeros: its complement plus one is a power of two.
  const hostPart = 2 ** 32 - 1 - mask;
  if (prefixText === undefined && (hostPart + 1) & hostPart) return null;
  const prefix = 32 - Math.log2(hostPart + 1);
  if (!Number.isInteger(prefix) || prefix < 8 || prefix > 30) return null;
  return `${ipv4Text(address - (address % (hostPart + 1)))}/${prefix}`;
};

/**
 * HRLY-R6, HRLY-D9: one module's rsync, as factory, with its key alone: never deletes, links skipped, the archive's
 * previous copy of a changed file moved to this pass's history folder.
 * @param {{address: string, keys: {key: string, knownHostsFile: string}, module: {module: string, to: string}, dest: string, stamp: string}} inputs
 */
export const copyArgs = ({ address, keys, module, dest, stamp }) => [
  "--recursive",
  "--times",
  "--no-links",
  "--chmod=D750,F640",
  `--max-size=${MAX_FILE_SIZE}`,
  "--backup",
  `--backup-dir=${historyDir(dest, stamp)}/${module.to}`,
  "--timeout=120",
  "--rsh",
  ["ssh", ...logKeySshArgs(keys)].join(" "),
  `agent@${address}::${module.module}/`,
  `${dest}/${module.to}/`,
];

const stateError = (domain) => (typeof domain === "object" && domain !== null ? domain.error : null);

/**
 * HRLY-R6, HRLY-D9: what one pass does for one project: the copies (and the archive folders to make first), a note
 * when there is nothing to copy from, or the error that keeps a running VM from being copied.
 * @param {{project: string, archive: string, stamp: string, keys: {key: string, knownHostsFile: string}, facts: {domain:
 *   "running"|"off"|"absent"|{error: string}, address: string|null, keyExists: boolean, knownHostsExists: boolean,
 *   freeBytes: number|null, historyExists: boolean, existingDirs: string[]}}} inputs
 * @returns {{copies: Array<{module: string, args: string[]}>, dirs: string[], note?: string, error?: string}}
 */
export const planVmCopy = ({ project, archive, stamp, keys, facts }) => {
  const name = vmName(project);
  const nothing = (fields) => ({ copies: [], dirs: [], ...fields });
  if (facts.domain === "absent") return nothing({ note: `${project}: no VM ${name} yet: nothing copied` });
  if (facts.domain === "off") return nothing({ note: `${project}: ${name} is not running: nothing copied` });
  const unreadable = stateError(facts.domain);
  if (unreadable !== null) return nothing({ error: `${name}'s state can't be read: ${unreadable}` });
  if (ipv4Number(facts.address) === null) return nothing({ error: `${name} has no IPv4 address yet (virsh domifaddr ${name} --source lease)` });
  if (!facts.keyExists || !facts.knownHostsExists) return nothing({ error: `no log key or pinned host key for ${project} in ${keys.key.replace(/\/[^/]+$/, "")}: run sudo node ops/vm-log-key.mjs ${project}, then provision-vm ${project}` });
  if (facts.freeBytes !== null && facts.freeBytes < MIN_FREE_BYTES) return nothing({ error: `only ${Math.floor(facts.freeBytes / 1024 ** 2)} MiB free for ${archive}: at least ${MIN_FREE_BYTES / 1024 ** 3} GiB needed` });
  if (facts.historyExists) return nothing({ error: `${historyDir(archive, stamp)} already exists: another copy ran this second` });
  const modules = LOG_MODULES(project);
  return {
    copies: modules.map((module) => ({ module: module.module, args: copyArgs({ address: facts.address, keys, module, dest: archive, stamp }) })),
    dirs: modules.map(({ to }) => `${archive}/${to}`).filter((dir) => !facts.existingDirs.includes(dir)),
  };
};
