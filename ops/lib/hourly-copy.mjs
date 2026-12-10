// The hourly copy (spec docs/specs/HRLY-hourly-service.md, HRLY-R6, HRLY-D9, HRLY-D10): what one pass copies from a
// project VM, through factory's own key and the VM's nbs-log-serve, into the project's archive. Pure; hourly-pass.mjs
// observes and runs it.
import { LOG_MODULES } from "./log-serve.mjs";
import { copiedGitConfigNote, receiverFilterArgs } from "./copy-filters.mjs";
import { historyDir, inodesStop, inodesTooFew, MAX_FILE_SIZE, MIN_FREE_BYTES } from "./pull-logs-plan.mjs";
import { logKeySshArgs } from "./vm-log-key-plan.mjs";
import { partialDir, stagingDir } from "./layout.mjs";
import { vmName } from "./vm-content.mjs";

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
  // The first IPv4 <ip> element: libvirt may list an IPv6 one first.
  const ip = (xml.match(/<ip\s[^>]*>/g) ?? []).find((element) => !/family=['"]ipv6['"]/.test(element)) ?? "";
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
 * HRLY-D10: a subnet without one of its addresses (the host's own, on the bridge), as the fewest CIDR blocks: the
 * service reaches the VMs, never a service of the host listening there (its SSH, libvirt's DNS forwarder).
 * @param {string} cidr e.g. 192.168.122.0/24
 * @param {string} address an address inside it
 * @returns {string[]|null} null when the address isn't in the subnet
 */
export const excludeAddress = (cidr, address) => {
  const [base, prefixText] = cidr.split("/");
  const start = ipv4Number(base);
  const target = ipv4Number(address);
  const size = 2 ** (32 - Number(prefixText));
  if (start === null || target === null || target < start || target >= start + size) return null;
  // Halve the block holding the address; keep the other half, until the address alone is left.
  const blocks = [];
  for (let blockStart = start, blockSize = size; blockSize > 1; ) {
    blockSize /= 2;
    const inLow = target < blockStart + blockSize;
    blocks.push({ start: inLow ? blockStart + blockSize : blockStart, size: blockSize });
    if (!inLow) blockStart += blockSize;
  }
  return blocks.sort((a, b) => a.start - b.start).map((block) => `${ipv4Text(block.start)}/${32 - Math.log2(block.size)}`);
};

/**
 * HRLY-R6, LOGS-R4: one module's rsync, as factory, with its key alone, into the pass's staging folder: never deletes,
 * links skipped, the archive's copy as the basis (an unchanged file isn't staged). No --backup: the promotion alone
 * decides what goes to history (LOGS-R2).
 * @param {{address: string, keys: {key: string, knownHostsFile: string}, module: {module: string, to: string}, dest: string, stamp: string}} inputs
 */
export const copyArgs = ({ address, keys, module, dest, stamp }) => [
  "--recursive",
  "--times",
  "--no-links",
  "--chmod=D750,F640",
  `--max-size=${MAX_FILE_SIZE}`,
  `--compare-dest=${dest}/${module.to}/`,
  // Review: a receiver killed mid-file leaves its temporary file here, outside every staging folder (never promoted).
  // No --fsync: it needs rsync 3.2.4, and HRLY-D9 allows an older one with the security fixes backported.
  `--temp-dir=${partialDir(dest)}`,
  "--timeout=120",
  // The whole file list first: a sender's late list entries can't steer where files land (CVE-2024-12087).
  "--no-inc-recursive",
  // Files skipped for their size are named, nothing else.
  "--info=skip1",
  // VM-Q8: git's command-bearing files never reach the host.
  ...receiverFilterArgs({ directorRepo: module.to === "state" }),
  "--rsh",
  ["ssh", ...logKeySshArgs(keys)].join(" "),
  `agent@${address}::${module.module}/`,
  `${stagingDir(dest, stamp)}/${module.to}/`,
];

/** HRLY-D11: the largest usage report kept (a VM's answer: bounded before it is parsed). */
export const MAX_USAGE_BYTES = 1024 ** 2;

/**
 * HRLY-R7, HRLY-D11: the VM's ccusage answer, as the text usage.json gets (formatted again: what is kept is what was
 * parsed), or why it isn't kept. The numbers are the VM's: shown, never used by a quota rule.
 * @param {string} text
 */
export const parseUsage = (text) => {
  if (Buffer.byteLength(text) > MAX_USAGE_BYTES) return { ok: false, error: `the usage report is over ${MAX_USAGE_BYTES} bytes` };
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    return { ok: false, error: "the usage report is not JSON" };
  }
  if (report === null || typeof report !== "object" || Array.isArray(report) || !Array.isArray(report.daily)) return { ok: false, error: "the usage report has no daily list" };
  try {
    return { ok: true, text: `${JSON.stringify(report, null, 2)}\n` };
  } catch {
    // Nested too deep to be written again (JSON.stringify recurses; JSON.parse doesn't).
    return { ok: false, error: "the usage report can't be written again" };
  }
};

const stateError = (domain) => (typeof domain === "object" && domain !== null ? domain.error : null);

/**
 * HRLY-R6, HRLY-D9: what one pass does for one project: the copies (and the archive folders to make first), a note
 * when there is nothing to copy from, or the error that keeps a running VM from being copied.
 * minFreeBytes, minFreeInodes: below them nothing is copied (tests only change them; the inode floor is otherwise
 * inodeFloor's).
 * @param {{project: string, archive: string, stamp: string, minFreeBytes?: number, minFreeInodes?: number, keys: {key: string, knownHostsFile: string}, facts: {domain:
 *   "running"|"off"|"absent"|{error: string}, address: string|null, addressError?: string, keyExists: boolean, knownHostsExists: boolean,
 *   freeBytes: number|null, freeInodes?: {free: number, total: number}|null, historyExists: boolean, existingDirs: string[], gitConfigCopied?: boolean}}} inputs
 * @returns {{copies: Array<{module: string, args: string[]}>, dirs: string[], note?: string, error?: string}}
 */
export const planVmCopy = ({ project, archive, stamp, keys, facts, minFreeBytes = MIN_FREE_BYTES, minFreeInodes }) => {
  const name = vmName(project);
  const nothing = (fields) => ({ copies: [], dirs: [], ...fields });
  if (facts.domain === "absent") return nothing({ note: `${project}: no VM ${name} yet: nothing copied` });
  if (facts.domain === "off") return nothing({ note: `${project}: ${name} is not running: nothing copied` });
  const unreadable = stateError(facts.domain);
  if (unreadable !== null) return nothing({ error: `${name}'s state can't be read: ${unreadable}` });
  if (facts.addressError) return nothing({ error: `${name}'s address can't be read: ${facts.addressError}` });
  if (ipv4Number(facts.address) === null) return nothing({ error: `${name} has no IPv4 address yet (virsh domifaddr ${name} --source lease)` });
  if (!facts.keyExists || !facts.knownHostsExists) return nothing({ error: `no log key or pinned host key for ${project} in ${keys.key.replace(/\/[^/]+$/, "")}: run sudo node ops/vm-log-key.mjs ${project}, then provision-vm ${project}` });
  if (facts.freeBytes !== null && facts.freeBytes < minFreeBytes) return nothing({ error: `only ${Math.floor(facts.freeBytes / 1024 ** 2)} MiB free for ${archive}: at least ${Math.ceil(minFreeBytes / 1024 ** 2)} MiB needed` });
  if (inodesTooFew(facts.freeInodes, minFreeInodes)) return nothing({ error: inodesStop(facts.freeInodes, archive, minFreeInodes) });
  if (facts.historyExists) return nothing({ error: `${historyDir(archive, stamp)} already exists: another copy ran this second` });
  const modules = LOG_MODULES(project);
  return {
    copies: modules.map((module) => ({ module: module.module, args: copyArgs({ address: facts.address, keys, module, dest: archive, stamp }) })),
    dirs: modules.map(({ to }) => `${archive}/${to}`).filter((dir) => !facts.existingDirs.includes(dir)),
    ...(facts.gitConfigCopied ? { note: `${project}: ${copiedGitConfigNote(`${archive}/state/.git/config`)}` } : {}),
  };
};

/** rsync's limit on --compare-dest folders, the archive's own included. */
const MAX_BASES = 20;

/**
 * Review (risk S1): the copy's args with the earlier staging folders still holding entries of the module added as
 * further bases, after the archive's own (rsync stops at the first exact match): a copy waiting there is never staged
 * again. `earlier` is the stamps' folders, newest first.
 */
export const withEarlierBases = (args, dest, to, earlier) => {
  const at = args.findIndex((arg) => arg.startsWith("--compare-dest="));
  const bases = earlier.slice(0, MAX_BASES - 1).map((stamp) => `--compare-dest=${stagingDir(dest, stamp)}/${to}/`);
  return at < 0 ? args : [...args.slice(0, at + 1), ...bases, ...args.slice(at + 1)];
};
