// Pure core of ops/create-vm.mjs (VM-R1–R3): from the config, the observed host and a UTC stamp,
// the plan that creates one project VM. The shell observes, applies, and talks to libvirt.
import { BASE_IMAGE_FILE, usesWorkspaces, vmFiles, workspacePaths } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { vmMetaData, vmUserData } from "./vm-content.mjs";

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

const planChecks = (config, project, facts, imagePath) => {
  const missingTools = REQUIRED_TOOLS.filter((tool) => !facts.commands[tool]);
  const pool = facts.pool;
  return [
    ...(project ? [] : [`unknown project ${facts.projectName}: declare it in config/hosts/${config.hostName}.json (projects.<name>.github)`]),
    ...(missingTools.length ? [`missing tools: ${missingTools.join(", ")} (Debian: virtinst, qemu-utils, xorriso, openssh-client)`] : []),
    ...(pool.error ? [`libvirt pool ${config.libvirtPool}: ${pool.error} (is your user in group libvirt?)`] : []),
    ...(!pool.error && !pool.active ? [`libvirt pool ${config.libvirtPool} is not active: virsh pool-start ${config.libvirtPool}`] : []),
    ...(!pool.error && !pool.writable ? [`${pool.path} is not writable by you`] : []),
    ...(!pool.error && !imagePath ? [`no base image in ${pool.path}: run node ops/build-base-image.mjs first, or pass --image`] : []),
    ...(facts.imageError ? [facts.imageError] : []),
    ...(facts.userPublicKey ? [] : [`no SSH public key of yours at ${facts.userPublicKeyPath}: create one with ssh-keygen -t ed25519`]),
    ...(facts.hostAddress ? [] : ["libvirt network default has no IPv4 address (virsh net-dumpxml default)"]),
  ];
};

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

const OTHERS_PASS = 0o001;
const GROUP_OR_OTHERS_WRITE = 0o022;
const withoutTrailingSlash = (path) => (path && path.length > 1 ? path.replace(/\/+$/, "") : path);

// WS-R3: the workspace add-project made, a folder, open to others (factory and qemu pass through it).
const workspaceStops = (workspace, observed = { exists: false }) => {
  if (observed.unreadable) return [`${workspace} can't be read`];
  if (!observed.exists) return [`${workspace} doesn't exist: run add-project first (sudo node ops/add-project.mjs <project>)`];
  if (observed.kind !== "dir") return [`${workspace} is not a folder: fix it by hand`];
  if (!(observed.mode & OTHERS_PASS)) return [`${workspace} is closed to others (factory and qemu pass through it): chmod 755 ${workspace}`];
  return [];
};

// WS-R8: what SELinux asks, or why it can't be known.
const selinuxStops = (folder, exists, selinux = {}) => {
  if (selinux.error) return [`SELinux's mode can't be read (${selinux.error}): check /sys/fs/selinux/enforce, then run again`];
  if (!selinux.enforcing || selinux.labelled) return [];
  return [`SELinux is enforcing and ${folder} is not labelled for VM disks: run${exists ? "" : ` mkdir -m 755 ${folder};`} sudo semanage fcontext -a -t virt_image_t '${folder}(/.*)?'; sudo restorecon -R ${folder}; then create-vm again`];
};

// WS-R8, WS-D11: with workspaces.root, the VM's folder (the user's, open to qemu) and its own dir pool. An existing
// pool is never redefined (as HOST-R14).
const planVmPlace = ({ workspace, vmFolder: folder, vmPool: poolName }, facts) => {
  const observed = facts.vmFolder ?? { exists: false };
  const pool = facts.vmPool ?? { exists: false };
  const outer = workspaceStops(workspace, facts.workspace);
  if (outer.length) return { ...emptyPlan(), stops: outer };
  const stops = [
    ...(observed.unreadable ? [`${folder} can't be read`] : []),
    ...(observed.exists && observed.kind !== "dir" ? [`${folder} is not a folder (a link?): move it away, then run again`] : []),
    ...(observed.exists && observed.kind === "dir" && observed.owner !== facts.user ? [`${folder} belongs to ${observed.owner}, not to you (${facts.user}): fix it by hand`] : []),
    ...(observed.exists && observed.kind === "dir" && observed.owner === facts.user && !(observed.mode & OTHERS_PASS) ? [`${folder} is closed to others (libvirt's qemu reads the disk there): chmod 755 ${folder}`] : []),
    ...(observed.exists && observed.kind === "dir" && observed.mode & GROUP_OR_OTHERS_WRITE ? [`${folder} is writable by group or others (they could plant files where the VM's disk goes): chmod 755 ${folder}`] : []),
    ...(facts.leftovers ?? []).map((path) => `${path} is left from an earlier VM: move it away by hand, then run again`),
    ...(pool.error ? [`libvirt pool ${poolName} can't be read: ${pool.error}`] : []),
    ...(pool.exists && !["running", "inactive"].includes(pool.state) ? [`libvirt pool ${poolName} is ${pool.state ?? "in an unknown state"}: see virsh pool-info ${poolName}, then run again`] : []),
    ...(pool.exists && !pool.persistent ? [`libvirt pool ${poolName} is transient (gone at the next restart): remove it so create-vm defines it`] : []),
    ...(pool.exists && withoutTrailingSlash(pool.target) !== folder ? [`libvirt pool ${poolName} is on ${pool.target ?? "an unknown folder"}, not ${folder}: remove it by hand (virsh pool-undefine), then run again`] : []),
    ...selinuxStops(folder, observed.exists, facts.selinux),
  ];
  if (stops.length) return { ...emptyPlan(), stops };
  const actions = [
    ...(observed.exists ? [] : [{ type: "createVmFolder", path: folder, mode: 0o755 }]),
    ...(pool.exists ? [] : [{ type: "definePool", name: poolName, target: folder }]),
    ...(pool.exists && pool.state === "running" ? [] : [{ type: "startPool", name: poolName }]),
    ...(pool.exists && pool.autostart ? [] : [{ type: "autostartPool", name: poolName }]),
  ];
  return { ...emptyPlan(), actions };
};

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
  const moved = usesWorkspaces(config) ? workspacePaths(config, project.name) : null;
  const paths = vmPaths(moved ? moved.vmFolder : facts.pool.path, project.name);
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
  const place = moved ? planVmPlace(moved, facts) : emptyPlan();
  if (place.stops.length) return place;
  if (facts.diskExists) return { ...emptyPlan(), stops: [`${paths.disk} exists but no VM uses it: move it away by hand (it may hold work) and run again`] };
  // VM-D5: create-vm logs into the new VM without a terminal, so it can't ask for a passphrase.
  if (facts.userKeyUsable === false) return { ...emptyPlan(), stops: [`your SSH key ${facts.userPublicKeyPath.replace(/\.pub$/, "")} can't be used without a terminal: load it with ssh-add (VM-D5)`] };
  return {
    ...emptyPlan(),
    actions: [
      ...place.actions,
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
