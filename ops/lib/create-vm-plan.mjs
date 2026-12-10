// Pure core of ops/create-vm.mjs (VM-R1–R3): from the config, the observed host and a UTC stamp,
// the plan that creates one project VM. The shell observes, applies, and talks to libvirt.
import { BASE_IMAGE_FILE, vmFiles } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { sshWaitHint, vmMetaData, vmUserData } from "./vm-content.mjs";

export const REQUIRED_TOOLS = ["virsh", "virt-install", "qemu-img", "xorriso", "ssh", "ssh-keyscan", "ssh-keygen", "ssh-add"];

/** How long create-vm waits for the new VM to answer over SSH. */
const BOOT_TIMEOUT_MINUTES = 10;

/** A published base image's file name (IMG-R4). */
export const BASE_IMAGE = BASE_IMAGE_FILE;

/** The newest published base image among the pool's file names (an image counts once its manifest exists). */
export const newestBaseImage = (fileNames) => {
  const names = new Set(fileNames);
  return (
    fileNames
      .filter((name) => BASE_IMAGE.test(name) && names.has(name.replace(/\.qcow2$/, ".json")))
      .sort()
      .at(-1) ?? null
  );
};

/** The host's address on a libvirt network, from `virsh net-dumpxml`. */
export const parseNetworkAddress = (xml) => xml.match(/<ip\s+address=['"]([0-9.]+)['"]/)?.[1] ?? null;

/** The VM's IPv4 address, from `virsh domifaddr` (lease source). */
export const parseDomainAddress = (text) => text.match(/ipv4\s+([0-9.]+)\/\d+/)?.[1] ?? null;

/** The VM's vCPUs and memory, from `virsh dominfo` (DEV-R3), or null when unreadable. */
export const parseDomainInfo = (text) => {
  const vcpus = text.match(/^CPU\(s\):\s+(\d+)\s*$/m)?.[1];
  const memoryKiB = text.match(/^Max memory:\s+(\d+) KiB\s*$/m)?.[1];
  return vcpus && memoryKiB ? { vcpus: Number(vcpus), memoryMiB: Math.round(Number(memoryKiB) / 1024) } : null;
};

/** VM-R13: libvirt's filter on every VM's interface: no forged MAC, IP or ARP (libvirt's nwfilter driver). */
export const TRAFFIC_FILTER = "clean-traffic";

/** VM-R13: the commands libvirt applies the filter with: without them the VM doesn't start. */
export const FILTER_TOOLS = ["ebtables", "iptables"];

/**
 * VM-R13: the filter's parameters: the VM's address learned only from a DHCP answer of libvirt's own server (the
 * host's address on the network), never from the first packet the VM sends (libvirt's default, which a root in the
 * VM could forge before its DHCP).
 */
export const filterParameters = (hostAddress) => ({ CTRL_IP_LEARNING: "dhcp", DHCPSERVER: hostAddress });

/** VM-R13: virt-install's --network value for a project VM, with its filter. */
export const vmNetworkArg = (filter) => `network=default,model=virtio,filterref=${filter}`;

/** VM-R13: virt-install's --xml edits that add the filter's parameters (its --network has no option for them), on the VM's one interface. */
export const filterXmlArgs = (parameters) =>
  Object.entries(parameters).flatMap(([name, value], index) => [
    "--xml", `./devices/interface[1]/filterref/parameter[${index + 1}]/@name=${name}`,
    "--xml", `./devices/interface[1]/filterref/parameter[${index + 1}]/@value=${value}`,
  ]);

/**
 * VM-R13: whether a domain's XML (virsh dumpxml) has the filter on an interface, learning its address only from the
 * DHCP answers of the host (its address on the network).
 */
export const parseDomainFilter = (xml, hostAddress) => {
  // Every interface: one without the parameters would learn its address from its first packet.
  const interfaces = xml.match(/<interface[\s>][\s\S]*?<\/interface>/g) ?? [];
  return interfaces.length > 0 && interfaces.every((element) => interfaceFiltered(element, hostAddress));
};

const interfaceFiltered = (xml, hostAddress) => {
  const element = xml.match(new RegExp(`<filterref\\s+filter=["']${TRAFFIC_FILTER}["']\\s*(/>|>([\\s\\S]*?)</filterref>)`));
  const parameter = (name, value) => new RegExp(`<parameter\\s+name=["']${name}["']\\s+value=["']${value.replaceAll(".", "\\.")}["']`).test(element[2]);
  return Boolean(element?.[2] && hostAddress && parameter("CTRL_IP_LEARNING", "dhcp") && parameter("DHCPSERVER", hostAddress));
};

/**
 * VM-R13: what looking the filter up says (pure): true when it is there; false when libvirt has no such filter;
 * {error, driver} when libvirt's filter driver is missing or stopped; {error} otherwise.
 * @param {{ok: boolean, stderr?: string}} lookup the result of `virsh nwfilter-dumpxml clean-traffic`
 */
export const classifyFilterLookup = ({ ok, stderr = "" }) => {
  if (ok) return true;
  if (/Network filter not found|no nwfilter with matching name/i.test(stderr)) return false;
  const error = stderr.trim().split("\n").at(-1)?.slice(0, 300) || "no answer";
  return /virtnwfilterd-sock|not supported by the connection driver|nwfilter.*(not available|no connection driver)/i.test(stderr) ? { error, driver: true } : { error };
};

// Must match LIBVIRT_URI in ./libvirt.mjs, which this pure module doesn't import (it does I/O).
const VIRSH = "virsh --connect qemu:///system";

/**
 * DEV-R3, DEV-Q6: an existing VM is never changed; when its size differs from the config,
 * the commands that apply the config at its next boot are printed for the user.
 */
const resizeNotes = (name, actual, wanted) => {
  if (!actual) return [];
  const memoryDiffers = actual.memoryMiB !== wanted.memoryMiB;
  const vcpusDiffer = actual.vcpus !== wanted.vcpus;
  if (!memoryDiffers && !vcpusDiffer) return [];
  return [
    [
      `${name} has ${actual.vcpus} vCPUs and ${actual.memoryMiB} MiB; the config says ${wanted.vcpus} vCPUs and ${wanted.memoryMiB} MiB. To apply it, run:`,
      ...(memoryDiffers ? [`      ${VIRSH} setmaxmem ${name} ${wanted.memoryMiB}M --config`, `      ${VIRSH} setmem ${name} ${wanted.memoryMiB}M --config`] : []),
      ...(vcpusDiffer ? [`      ${VIRSH} setvcpus ${name} ${wanted.vcpus} --config --maximum`, `      ${VIRSH} setvcpus ${name} ${wanted.vcpus} --config`] : []),
      "    then shut the VM down and start it again (a reboot from inside keeps the old size).",
      "    Already ran them? The running VM still shows its old size until that restart.",
    ].join("\n"), // one note: formatPlan prefixes only its first line, hence the indents

  ];
};

/** Paths of one project VM, all in the pool's folder (layout.mjs's vmFiles, WS-R2). */
export const vmPaths = vmFiles;

// What both a new VM and a re-seed need (VM-R1, VM-R17).
const baseChecks = (config, project, facts) => {
  const missingTools = REQUIRED_TOOLS.filter((tool) => !facts.commands[tool]);
  const pool = facts.pool;
  return [
    ...(project ? [] : [`unknown project ${facts.projectName}: declare it in config/hosts/${config.hostName}.json (projects.<name>.github)`]),
    ...(missingTools.length ? [`missing tools: ${missingTools.join(", ")} (Debian: virtinst, qemu-utils, xorriso, openssh-client)`] : []),
    ...(pool.error ? [`libvirt pool ${config.libvirtPool}: ${pool.error} (is your user in group libvirt?)`] : []),
    ...(!pool.error && !pool.active ? [`libvirt pool ${config.libvirtPool} is not active: virsh pool-start ${config.libvirtPool}`] : []),
    ...(!pool.error && !pool.writable ? [`${pool.path} is not writable by you`] : []),
    ...(facts.userPublicKey ? [] : [`no SSH public key of yours at ${facts.userPublicKeyPath}: create one with ssh-keygen -t ed25519`]),
    ...(facts.hostAddress ? [] : ["libvirt network default has no IPv4 address (virsh net-dumpxml default)"]),
  ];
};

const planChecks = (config, project, facts, imagePath) => [
  ...baseChecks(config, project, facts),
  ...(!facts.pool.error && !imagePath ? [`no base image in ${facts.pool.path}: run node ops/build-base-image.mjs first, or pass --image`] : []),
  ...(facts.imageError ? [facts.imageError] : []),
];

// VM-R13: a VM is never created without its filter (checked only when one is about to be created: an existing VM
// is left alone, VM-R1).
const filterStops = (facts) => {
  const missingTools = FILTER_TOOLS.filter((tool) => !facts.commands[tool]);
  const observed = facts.trafficFilter;
  return [
    ...(observed === true ? [] : [trafficFilterStop(observed)]),
    ...(missingTools.length ? [`missing tools: ${missingTools.join(", ")}: libvirt applies the ${TRAFFIC_FILTER} filter with them, and a VM using it doesn't start without them`] : []),
  ];
};

const trafficFilterStop = (observed) => {
  if (observed?.driver) return `libvirt's network filter driver is missing or stopped (${observed.error}): install it (your distribution's libvirt nwfilter driver: part of libvirt-daemon-system on Debian and Ubuntu, libvirt-daemon-driver-nwfilter on Fedora) or start it (virtnwfilterd, or libvirtd), then run again`;
  if (observed?.error) return `libvirt's ${TRAFFIC_FILTER} filter can't be read: ${observed.error}`;
  return `libvirt has no ${TRAFFIC_FILTER} filter: install libvirt's standard network filters (nwfilter; Debian and Fedora: libvirt-daemon-config-nwfilter), then run again`;
};

// VM-R13: an existing VM is never changed (VM-R1): the way to add the filter by hand.
const filterNote = (name, hostAddress) =>
  `${name} has no ${TRAFFIC_FILTER} filter learning its address from DHCP (VM-R13): ${VIRSH} edit ${name}, put <filterref filter='${TRAFFIC_FILTER}'><parameter name='CTRL_IP_LEARNING' value='dhcp'/><parameter name='DHCPSERVER' value='${hostAddress}'/></filterref> inside its <interface>, then shut the VM down and start it again (a reboot from inside keeps the old interface; ${FILTER_TOOLS.join(" and ")} must be installed, or it won't start)`;

/**
 * The plan that creates one project VM (pure). An existing VM is never recreated (VM-R1).
 * @param {object} config parsed config (ops/lib/config.mjs)
 * @param {object} facts projectName, commands, pool ({path, active, writable} or {error}), poolFiles (names),
 *   image (an explicit image path or null), imageError, domainExists, diskExists, userPublicKey, userPublicKeyPath,
 *   userKeyUsable (false when the key has a passphrase and ssh-agent doesn't hold it), hostAddress,
 *   domainInfo (parseDomainInfo's value for an existing VM, or null)
 * @param {string} stamp UTC stamp (stampOf)
 */
export const planCreateVm = (config, facts, stamp) => {
  const project = config.projects.find((candidate) => candidate.name === facts.projectName);
  const newest = facts.pool.path ? newestBaseImage(facts.poolFiles ?? []) : null;
  const imagePath = facts.image ?? (newest ? `${facts.pool.path}/${newest}` : null);
  const stops = planChecks(config, project, facts, imagePath);
  if (stops.length) return { ...emptyPlan(), stops };
  const paths = vmPaths(facts.pool.path, project.name);
  const { vcpus, memoryGiB, diskGiB } = project.vm;
  if (facts.domainExists)
    return {
      ...emptyPlan(),
      notes: [
        `${paths.name} already exists: it is never recreated (VM-R1). To start over, remove it by hand first.`,
        ...resizeNotes(paths.name, facts.domainInfo, { vcpus, memoryMiB: memoryGiB * 1024 }),
        ...(facts.domainFiltered === false ? [filterNote(paths.name, facts.hostAddress)] : []),
      ],
    };
  const filterChecks = filterStops(facts);
  if (filterChecks.length) return { ...emptyPlan(), stops: filterChecks };
  if (facts.diskExists) return { ...emptyPlan(), stops: [`${paths.disk} exists but no VM uses it: move it away by hand (it may hold work) and run again`] };
  // VM-D5: create-vm logs into the new VM without a terminal, so it can't ask for a passphrase.
  if (facts.userKeyUsable === false) return { ...emptyPlan(), stops: [`your SSH key ${facts.userPublicKeyPath.replace(/\.pub$/, "")} can't be used without a terminal: load it with ssh-add (VM-D5)`] };
  return {
    ...emptyPlan(),
    actions: [
      { type: "createOverlay", backing: imagePath, path: paths.disk, sizeGiB: diskGiB },
      {
        type: "writeSeed",
        dir: paths.seedDir,
        iso: paths.seedIso,
        userData: vmUserData({ project: project.name, userPublicKey: facts.userPublicKey, hostAddress: facts.hostAddress }),
        metaData: vmMetaData(project.name, stamp),
      },
      { type: "defineVm", name: paths.name, disk: paths.disk, seedIso: paths.seedIso, memoryMiB: memoryGiB * 1024, vcpus, osVariant: "ubuntu24.04", cpu: "host-passthrough", autostart: false, filter: TRAFFIC_FILTER, filterParameters: filterParameters(facts.hostAddress) }, // DEV-R2: nested KVM, pinned; ADR-0009: started by hand
      { type: "waitForVm", name: paths.name, pushKeyFile: paths.pushKey, knownHostsFile: paths.knownHosts, timeoutMinutes: BOOT_TIMEOUT_MINUTES },
    ],
    notes: [`base image: ${imagePath}`],
  };
};

/** VM-R17: whether a domain's XML (virsh dumpxml) reads a disk from the pool's seed ISO, so a new seed reaches it. */
export const domainReadsSeed = (xml, iso) => {
  const disks = xml.match(/<disk[\s>][\s\S]*?<\/disk>/g) ?? [];
  const source = new RegExp(`<source\\s+file=["']${iso.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`);
  return disks.some((disk) => source.test(disk));
};

/** VM-R17, VM-D23: what the wait reads in the re-seeded VM: authorized_keys, a line ---, the push key's public half. */
// A missing push key reads as empty, so the wait fails at once on it rather than waiting it out (review M5).
export const RESEED_CHECK_COMMAND = "cat .ssh/authorized_keys; echo ---; cat .ssh/nbs_push.pub 2>/dev/null || true";

/** VM-R17 (review S2): how long one try of the wait's ssh may take: at most 60 s, never past the deadline, at least 5 s. */
export const reseedTryTimeoutMs = (msLeft) => Math.max(5000, Math.min(60 * 1000, msLeft));

/**
 * VM-R17 (review S1): what to do after a failed step. Before the start, the old seed can be renamed back; once the VM
 * has started on the new seed, cloud-init has run it: going back is a re-seed with the old key (the host keys are kept).
 */
export const reseedFailureHint = (action) =>
  ["keepOldSeed", "writeSeed"].includes(action.type)
    ? "The VM hasn't started on a new seed. To go back: remove the new seed folder and ISO if they were made, then rename the .bak-<stamp> ones back. Or fix the cause and run --reseed again."
    : "The VM keeps its new seed (cloud-init has read it or will at its next boot): going back means --reseed again with the old key, once the VM is shut off (its host keys are kept). Fix the cause, then run --reseed again.";

const HOST_KEY_CHANGED = /REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/;

/**
 * VM-R17, VM-D23: one try of the re-seed's wait (pure): {done} once the VM holds the new key alone; {wait: hint or null}
 * while it isn't up or its first-boot script hasn't run; {fail: reason} at once for a host key other than the recorded
 * one (they were kept, VM-Q13) or a push key other than the recorded one (VM-D6).
 * @param {{ok: boolean, stdout?: string, stderr?: string}} result ssh running RESEED_CHECK_COMMAND
 * @param {{userPublicKey: string, pushKey: string}} expected the new key; the recorded push key
 */
export const reseedWaitOutcome = ({ ok, stdout = "", stderr = "" }, { userPublicKey, pushKey }) => {
  if (!ok) {
    // The recorded keys name the VM's address at creation: a new lease is no key known for the address.
    if (/host key is known for/.test(stderr)) return { fail: "no host key is recorded for the address it answers at (a new lease?): nothing is trusted anew (VM-Q13); compare virsh domifaddr with the recorded file" };
    if (HOST_KEY_CHANGED.test(stderr)) return { fail: "its host key differs from the recorded one, which the re-seed keeps (VM-Q13): nothing is trusted anew; virsh console shows what answers there" };
    return { wait: sshWaitHint(stderr) };
  }
  const [authorized = "", push = ""] = stdout.split(/^---$/m).map((part) => part.trim());
  if (push !== pushKey.trim()) return { fail: "its push key differs from the one recorded at creation (VM-D6): look into the VM before authorizing anything" };
  if (authorized !== userPublicKey.trim()) return { wait: "the first-boot script hasn't put your new key in alone yet" };
  return { done: true };
};

/**
 * VM-R17, VM-D6, VM-D23: the plan that re-seeds an existing, shut-off VM with the user's current key (pure): the old
 * seed kept aside, a new one with a new instance ID that keeps the host keys (VM-Q13), the VM started, then a wait for
 * the new key. Every stop comes before any change.
 * @param {object} config parsed config
 * @param {object} facts as planCreateVm's, plus domainState (virsh domstate), seedAttached, seedDirExists,
 *   seedIsoExists, knownHostsExists, pushKeyExists, backupExists (a .bak-<stamp> of the seed is there)
 * @param {string} stamp UTC stamp: the new instance ID and the kept seed's suffix
 */
export const planReseed = (config, facts, stamp) => {
  const project = config.projects.find((candidate) => candidate.name === facts.projectName);
  const common = baseChecks(config, project, facts);
  const imageStop = facts.image ? ["--image is for a new VM: --reseed keeps the VM's disk, drop --image"] : [];
  if (common.length || imageStop.length) return { ...emptyPlan(), stops: [...common, ...imageStop] };
  const paths = vmPaths(facts.pool.path, project.name);
  if (!facts.domainExists) return { ...emptyPlan(), stops: [`${paths.name} doesn't exist: create it with create-vm ${project.name}, without --reseed`] };
  const stops = [
    ...(facts.domainState === "shut off" ? [] : [`${paths.name} is ${facts.domainState}: --reseed changes only a shut-off VM. Stop it first: ${VIRSH} shutdown ${paths.name}`]),
    ...(facts.knownHostsExists ? [] : [`no recorded host keys at ${paths.knownHosts}: the re-seed keeps the VM's host keys and trusts no new one (VM-Q13)`]),
    ...(facts.pushKeyExists ? [] : [`no recorded push key at ${paths.pushKey}: nothing to check the VM's push key against (VM-D6)`]),
    ...(facts.seedAttached ? [] : [`${paths.name} doesn't read its seed from ${paths.seedIso}: a new seed would never reach it (${VIRSH} dumpxml ${paths.name})`]),
    ...(facts.backupExists ? [`a seed kept as .bak-${stamp} exists already: run again in a minute`] : []),
    ...(facts.userKeyUsable === false ? [`your SSH key ${facts.userPublicKeyPath.replace(/\.pub$/, "")} can't be used without a terminal: load it with ssh-add (VM-D5)`] : []),
  ];
  if (stops.length) return { ...emptyPlan(), stops };
  const moves = [
    ...(facts.seedDirExists ? [{ from: paths.seedDir, to: `${paths.seedDir}.bak-${stamp}` }] : []),
    ...(facts.seedIsoExists ? [{ from: paths.seedIso, to: `${paths.seedIso}.bak-${stamp}` }] : []),
  ];
  return {
    ...emptyPlan(),
    actions: [
      { type: "keepOldSeed", moves },
      {
        type: "writeSeed",
        dir: paths.seedDir,
        iso: paths.seedIso,
        userData: vmUserData({ project: project.name, userPublicKey: facts.userPublicKey, hostAddress: facts.hostAddress, keepHostKeys: true }),
        metaData: vmMetaData(project.name, stamp),
      },
      { type: "startVm", name: paths.name },
      { type: "waitForReseed", name: paths.name, knownHostsFile: paths.knownHosts, pushKeyFile: paths.pushKey, userKeyFile: facts.userPublicKeyPath.replace(/\.pub$/, ""), userPublicKey: facts.userPublicKey, timeoutMinutes: BOOT_TIMEOUT_MINUTES },
    ],
    notes: [
      `${paths.name} is left running once re-seeded (VM-D19): stop it when done (${VIRSH} shutdown ${paths.name})`,
      ...(facts.domainFiltered === false ? [filterNote(paths.name, facts.hostAddress)] : []),
    ],
  };
};
