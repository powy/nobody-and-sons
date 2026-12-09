// Pure core of ops/install-host.mjs: from the config and the observed state of the machine, the plan
// that prepares it for the factory (HOST-R3 to R6, R13). The shell (install-host.mjs) observes and applies.
import { AUTHORIZED_KEYS, DEFAULT_GIT_SHELL, FACTORY, FACTORY_HOME, NODE_BASE, NODE_LINK, archiveRoot, factoryPaths, instancePoolFolder, nodePlatform, nodeReleaseFolder, splitFolders, usesWorkspaces } from "./layout.mjs";
import { combinePlans, emptyPlan, planFactoryDir, planPath } from "./plan.mjs";
import { planLibvirtPool } from "./libvirt-pool-plan.mjs";
import { planGateCommands, planSshServer } from "./vm-access-plan.mjs";
import { checkInstanceRecord, checkTraversable, checkTrustedFolder } from "./workspace-check.mjs";

const QEMU_BY_ARCH = { x64: "qemu-system-x86_64", arm64: "qemu-system-aarch64" };

/**
 * LNX-R2: the one table of the packages that provide each required command, per family (HOST-R3). "libvirtd" stands
 * for libvirt's daemon: libvirtd or, with the separate daemons, virtqemud (LIBVIRT_DAEMONS).
 */
const PACKAGES = {
  git: { debian: "git", fedora: "git-core" },
  "git-shell": { debian: "git", fedora: "git-core" },
  rsync: { debian: "rsync", fedora: "rsync" },
  virsh: { debian: "libvirt-clients", fedora: "libvirt-client" },
  libvirtd: { debian: "libvirt-daemon-system", fedora: "libvirt-daemon-kvm" },
  "qemu-system-x86_64": { debian: "qemu-system-x86", fedora: "qemu-system-x86-core" },
  "qemu-system-aarch64": { debian: "qemu-system-arm", fedora: "qemu-system-aarch64-core" },
  "qemu-img": { debian: "qemu-utils", fedora: "qemu-img" },
  tar: { debian: "tar", fedora: "tar" },
  xz: { debian: "xz-utils", fedora: "xz" },
  runuser: { debian: "util-linux", fedora: "util-linux" },
  useradd: { debian: "passwd", fedora: "shadow-utils" },
  usermod: { debian: "passwd", fedora: "shadow-utils" },
  "virt-install": { debian: "virtinst", fedora: "virt-install" },
  xorriso: { debian: "xorriso", fedora: "xorriso" },
  // LNX-S4b: create-vm's other commands (its FILTER_TOOLS and REQUIRED_TOOLS).
  ebtables: { debian: "ebtables", fedora: "iptables-nft" },
  iptables: { debian: "iptables", fedora: "iptables-nft" },
  ssh: { debian: "openssh-client", fedora: "openssh-clients" },
  "ssh-keyscan": { debian: "openssh-client", fedora: "openssh-clients" },
  "ssh-keygen": { debian: "openssh-client", fedora: "openssh-clients" },
  "ssh-add": { debian: "openssh-client", fedora: "openssh-clients" },
};

/** LNX-R2: the package that provides a required command in a family ("debian" or "fedora"), or null. */
export const packageFor = (command, family) => PACKAGES[command]?.[family] ?? null;

/** LNX-R2: libvirt's daemon, either layout: any one of these is enough. */
export const LIBVIRT_DAEMONS = ["libvirtd", "virtqemud"];

/** Commands the factory needs on the host, with the Debian package that provides each (HOST-R3, LNX-R2). */
export const requiredCommands = (arch) =>
  ["git", "git-shell", "rsync", "virsh", "libvirtd", ...(QEMU_BY_ARCH[arch] ? [QEMU_BY_ARCH[arch]] : []), "qemu-img", "tar", "xz", "runuser", "useradd", "usermod", "virt-install", "xorriso", "ebtables", "iptables", "ssh", "ssh-keyscan", "ssh-keygen", "ssh-add"].map(
    (command) => ({ command, package: packageFor(command, "debian") }),
  );

const isDebianFamily = ({ id, idLike }) => id === "debian" || idLike.includes("debian");

/**
 * Directories and files install-host manages after the account exists, in creation order.
 * @param {string} root the factory's root folder (config paths.root)
 */
export const hostPaths = (root) => {
  const factoryOwned = (path, mode) => ({ path, kind: "dir", owner: FACTORY, group: FACTORY, mode });
  return [
    factoryOwned(FACTORY_HOME, 0o750),
    factoryOwned(`${FACTORY_HOME}/.ssh`, 0o700),
    { path: AUTHORIZED_KEYS, kind: "file", owner: FACTORY, group: FACTORY, mode: 0o600, content: "" },
    { path: "/etc/nbs", kind: "dir", owner: "root", group: "root", mode: 0o755 },
    factoryOwned(root, 0o750),
    factoryOwned(archiveRoot(root), 0o750),
    factoryOwned(factoryPaths({ root }).index, 0o750),
  ];
};

/** paths.root's own folders, named exactly (never a text prefix: a root may be /var/lib, above factory's home). */
const rootFolders = (root) => [root, archiveRoot(root), factoryPaths({ root }).index];

/**
 * WS-R5: with the split layout, the factory's state folder and its index instead of paths.root's folders. Review of
 * LAY-S2: made by factory in its exchange/ (2750, as exchange/'s setgid gives them), root acting nowhere below it.
 */
const statePaths = (config) => {
  const { state, index } = factoryPaths(config);
  return [state, index].map((path) => ({ path, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o2750, asFactory: true }));
};

/**
 * LAY-R2, R4: with the split layout, the root's folders install-host makes, in order: the projects and instance folders (the
 * root's owner's, 755), exchange/ (factory's, 2750), before exchange/state/. user: the root's owner and group as
 * observed (null when only the paths are wanted).
 */
const splitPaths = (config, user) => {
  const folders = splitFolders(config.root);
  const users = (path) => ({ path, kind: "dir", owner: user?.owner ?? null, group: user?.group ?? null, mode: 0o755 });
  return [users(folders.projects), users(folders.instance), { path: folders.exchange, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o2750 }];
};

/** What install-host manages for this config: hostPaths, or (WS-R5, LAY-R4) its first entries, the root's folders and the state folder. */
export const managedPaths = (config, user = null) =>
  usesWorkspaces(config)
    ? [...hostPaths(config.root).filter((desired) => !rootFolders(config.root).includes(desired.path)), ...splitPaths(config, user), ...statePaths(config)]
    : hostPaths(config.root);

/** Desired state of the folder of the factory's Node releases (ADR-0004): created before the download. */
export const NODE_BASE_DESIRED = { path: NODE_BASE, kind: "dir", owner: "root", group: "root", mode: 0o755 };

/** The Node release folder and its binary, for the shell to observe. */
export const nodeReleasePaths = (config, arch) => {
  const folder = nodeReleaseFolder(config.node.version, nodePlatform(arch));
  return { folder, dir: `${NODE_BASE}/${folder}`, bin: `${NODE_BASE}/${folder}/bin/node` };
};

const found = (commands, command) => (command === "libvirtd" ? LIBVIRT_DAEMONS.some((daemon) => commands[daemon]) : Boolean(commands[command]));

// LNX-R2: the package manager install-host observed (host-facts' packageManager); absent (older callers): apt-get on
// the Debian family, as before.
// The Fedora names are Fedora's own: a RHEL-like host (Rocky, Alma: ID_LIKE with rhel) lacks some of them
// (qemu-system-x86-core), so its dnf counts as no known manager and the plan stops with the commands.
const isRhelLike = ({ id, idLike }) => ["rhel", "centos", "rocky", "almalinux"].includes(id) || idLike.includes("rhel");
const managerOf = (facts) => {
  if (facts.packageManager === undefined) return isDebianFamily(facts.osRelease) ? "apt-get" : null;
  return facts.packageManager === "dnf" && isRhelLike(facts.osRelease) ? null : facts.packageManager;
};

const FAMILY_OF_MANAGER = { "apt-get": "debian", dnf: "fedora", "rpm-ostree": "fedora" };

// LNX-S4b: Fedora's config packages for libvirt's default network and clean-traffic filter, found missing (dnf only).
const CONFIG_PACKAGES = { network: "libvirt-daemon-config-network", filter: "libvirt-daemon-config-nwfilter" };
// A kind whose package is already installed was removed by hand: a stop (configRemovedStops), never a reinstall.
const missingConfig = (facts) =>
  managerOf(facts) === "dnf" ? ["network", "filter"].filter((kind) => facts.libvirtConfig?.[kind] === "missing" && !facts.libvirtConfig.packages?.[kind]) : [];

const REMOVED_FIX = {
  network: "define it again (sudo virsh net-define /usr/share/libvirt/networks/default.xml; sudo virsh net-autostart default)",
  filter: "reinstall it (sudo dnf reinstall libvirt-daemon-config-nwfilter)",
};
const configRemovedStops = (facts) =>
  managerOf(facts) !== "dnf"
    ? []
    : ["network", "filter"]
        .filter((kind) => facts.libvirtConfig?.[kind] === "missing" && facts.libvirtConfig.packages?.[kind])
        .map((kind) => `libvirt's ${kind === "network" ? "default network" : "clean-traffic filter"} is missing although ${CONFIG_PACKAGES[kind]} is installed (removed by hand?): ${REMOVED_FIX[kind]}, then run again`);

// LNX-R6: where SELinux enforces, sshd reads factory's .ssh only labelled ssh_home_t (persisting: semanage fcontext,
// then restorecon). "label" to do, "semanage" missing first, "unknown" mode, or "none".
const SSH_HOME = "ssh_home_t";
const SEMANAGE_PACKAGE = "policycoreutils-python-utils";
const factorySshNeeds = (facts) => {
  const observed = facts.factorySsh;
  if (!observed) return "none";
  if (observed.selinux === "unknown") return "unknown";
  // The folder and authorized_keys (when it exists): a chcon without -R leaves the file var_lib_t (LNX-S6 review).
  const labelled = [observed.label, ...(observed.keysLabel ? [observed.keysLabel] : [])].every((label) => label?.split(":")[2] === SSH_HOME);
  if (observed.selinux !== "enforcing" || labelled) return "none";
  return observed.semanage ? "label" : "semanage";
};

const planFactorySshLabel = (facts) => {
  const needs = factorySshNeeds(facts);
  const path = parentOf(AUTHORIZED_KEYS);
  if (needs === "unknown") return { ...emptyPlan(), stops: [`SELinux's mode can't be read (/sys/fs/selinux/enforce): run install-host as root (LNX-R6)`] };
  if (needs === "semanage" && managerOf(facts) === "rpm-ostree")
    return { ...emptyPlan(), stops: [`SELinux is enforcing and ${path} needs the label ${SSH_HOME}: this system is image-based (rpm-ostree): install semanage with \`sudo rpm-ostree install ${SEMANAGE_PACKAGE}\`, reboot, then run install-host again`] };
  if (needs === "semanage" && managerOf(facts) !== "dnf")
    return { ...emptyPlan(), stops: [`SELinux is enforcing and ${path} needs the label ${SSH_HOME}: install semanage (package ${SEMANAGE_PACKAGE}), then run again`] };
  if (needs === "none") return emptyPlan();
  return { ...emptyPlan(), actions: [{ type: "labelFolder", path, seType: SSH_HOME }] };
};

const planPrerequisites = (facts) => {
  const missing = requiredCommands(facts.arch).filter(({ command }) => !found(facts.commands, command));
  // dnf brings Fedora's libvirt config packages (LNX-S4b) and semanage (LNX-R6) in the same install.
  const config = [...missingConfig(facts).map((kind) => CONFIG_PACKAGES[kind]), ...(factorySshNeeds(facts) === "semanage" && managerOf(facts) === "dnf" ? [SEMANAGE_PACKAGE] : [])];
  if (!missing.length && !config.length) return emptyPlan();
  if (!missing.length) return { ...emptyPlan(), actions: [{ type: "installPackages", manager: "dnf", packages: config }] };
  const manager = managerOf(facts);
  const family = FAMILY_OF_MANAGER[manager];
  const packages = [...new Set(missing.map((item) => (family ? packageFor(item.command, family) : item.package)))];
  const commands = missing.map((item) => item.command).join(", ");
  if (manager === "apt-get" || manager === "dnf") return { ...emptyPlan(), actions: [{ type: "installPackages", manager, packages: [...packages, ...config] }] };
  // LNX-D2: an image-based system is never layered nor rebooted by the factory: the user does it.
  if (manager === "rpm-ostree") {
    return { ...emptyPlan(), stops: [`missing commands: ${commands}. This system is image-based (rpm-ostree): install them with \`sudo rpm-ostree install ${[...packages, ...(factorySshNeeds(facts) === "semanage" ? [SEMANAGE_PACKAGE] : [])].join(" ")}\`, reboot, then run install-host again`] };
  }
  return { ...emptyPlan(), stops: [`missing commands: ${commands}. Install them (Debian names: ${packages.join(" ")}) and run again`] };
};

/**
 * LNX-S4b: a failed `virsh net-dumpxml default`, read from all of its message (C locale): "missing" when libvirt says
 * the network doesn't exist (Fedora 45 says so on the second line, after "failed to get network"), else "unknown".
 */
export const networkLookupState = (message) => (/Network not found|no network with matching name/i.test(message ?? "") ? "missing" : "unknown");

/** LNX-S4b: the separate daemons' sockets install-host enables and starts on a dnf host (VMs, network, filter, pool, virt-install's). */
export const LIBVIRT_SOCKETS = ["virtqemud.socket", "virtnetworkd.socket", "virtnwfilterd.socket", "virtstoraged.socket", "virtnodedevd.socket", "virtsecretd.socket"];

const DAEMON_OF = { network: "virtnetworkd.service", filter: "virtnwfilterd.service" };

// The daemons that read a config kind, per layout (firewallLayout): libvirtd, the separate one, or both.
const daemonsFor = (kind, layout) => [...(layout === "libvirtd" || layout === "both" ? ["libvirtd.service"] : []), ...(layout === "libvirtd" ? [] : [DAEMON_OF[kind]])];

/**
 * LNX-S4b (LNX-D8, LNX-D9), dnf hosts only: the sockets not both enabled and started, enabled and started (with the
 * separate daemons, or none yet); after a config package, its daemons restarted (they read the new configuration);
 * the default network started when it came now or is inactive (libvirt autostarts it only at the daemon's first start
 * of a boot). What can't be read yet waits for the next run, said in a note.
 */
const planLibvirtSetup = (facts) => {
  if (managerOf(facts) !== "dnf") return emptyPlan();
  const layout = facts.libvirtLayout;
  const watched = facts.libvirtSockets && (layout === null || layout === "separate") ? LIBVIRT_SOCKETS : [];
  const masked = watched.filter((name) => facts.libvirtSockets[name]?.masked);
  const sockets = watched.filter((name) => !masked.includes(name) && !(facts.libvirtSockets[name]?.enabled && facts.libvirtSockets[name]?.active));
  const stops = [
    ...masked.map((name) => `${name} is masked: unmask it (sudo systemctl unmask ${name}) or set libvirt up by hand, then run again`),
    ...configRemovedStops(facts),
  ];
  const kinds = missingConfig(facts);
  const restart = [...new Set(kinds.flatMap((kind) => daemonsFor(kind, layout ?? "separate")))];
  const network = facts.libvirtConfig?.network;
  const unread = !facts.libvirtConfig || ["network", "filter"].some((kind) => facts.libvirtConfig[kind] === "unknown");
  return {
    ...emptyPlan(),
    stops,
    actions: [
      ...(sockets.length ? [{ type: "enableUnits", units: sockets }] : []),
      ...(restart.length ? [{ type: "tryRestartUnits", units: restart }] : []),
      ...(kinds.includes("network") || network === "inactive" ? [{ type: "startNetwork", name: "default" }] : []),
    ],
    notes: [
      ...(sockets.length && unread ? ["this plan enables libvirt's sockets: its network and filter are read on the next run; run install-host again"] : []),
      ...(facts.libvirtConfig && unread && !sockets.length ? [`libvirt's network and filter can't be read yet (${facts.libvirtConfig.error ?? "no answer"}): run install-host again once libvirt answers`] : []),
    ],
  };
};

const planNode = (config, facts) => {
  const platform = nodePlatform(facts.arch);
  const sha256 = config.node.sha256[platform];
  if (!sha256) return { ...emptyPlan(), stops: [`config node.sha256 has no checksum for ${platform}`] };
  const release = nodeReleasePaths(config, facts.arch);
  const install = facts.paths[release.bin]?.exists
    ? []
    : [{ type: "installNode", version: config.node.version, platform, sha256, base: NODE_BASE, target: release.dir }];
  const link = facts.nodeLink;
  if (link.exists && !link.isSymlink) return { ...emptyPlan(), stops: [`${NODE_LINK} exists and is not a symlink`] };
  const point = link.exists && link.target === release.folder ? [] : [{ type: "pointLink", link: NODE_LINK, target: release.folder }];
  return { ...emptyPlan(), actions: [...install, ...point] };
};

const primaryGroupIsFactory = (account, groups) => groups.some((group) => group.name === FACTORY && group.gid === account.gid);

const planAccount = (facts, gitShell) => {
  const account = facts.passwd.find((entry) => entry.name === FACTORY);
  if (!account) return { ...emptyPlan(), actions: [{ type: "createAccount", name: FACTORY, home: FACTORY_HOME, shell: gitShell }] };
  const stops = [
    ...(account.home === FACTORY_HOME ? [] : [`user ${FACTORY} exists with home ${account.home}, expected ${FACTORY_HOME}: fix it by hand (the script never moves a home)`]),
    ...(primaryGroupIsFactory(account, facts.groups) ? [] : [`user ${FACTORY} exists but its primary group is not a group named ${FACTORY}: fix it by hand`]),
  ];
  const actions = account.shell === gitShell ? [] : [{ type: "setShell", name: FACTORY, shell: gitShell }];
  return { ...emptyPlan(), stops, actions };
};

const planShells = (facts, gitShell) =>
  facts.shells.includes(gitShell) ? emptyPlan() : { ...emptyPlan(), actions: [{ type: "appendLine", path: "/etc/shells", line: gitShell }] };

/** Parent folder of an absolute path. */
export const parentOf = (path) => path.slice(0, path.lastIndexOf("/")) || "/";

// HOST-F3: the root folder is created by the script or already belongs to factory; an existing folder
// owned by someone else (a typo such as /srv or /home) is never taken over.
/**
 * LAY-R3, R4: the split layout's root: made by the user who runs install-host through sudo (never by the script), a
 * folder they own, its chain trusted (WS-R6), passable by factory on its way to exchange/; projects/ and
 * the instance folder trusted when present, exchange/ factory's folder when present (never taken over).
 */
const planSplitRoot = (config, facts) => {
  const root = config.root;
  const user = facts.invokingUser;
  const stop = (...stops) => ({ ...emptyPlan(), stops });
  // Review: sudo from root's own shell (SUDO_USER=root) is no user either.
  if (!user || user === "root") return stop(`the factory root ${root} is the user's who runs install-host: run it with sudo from your own account`);
  const observed = facts.paths[root] ?? { exists: false };
  if (observed.unreadable) return stop(`${root} cannot be checked (run with sudo)`);
  if (!observed.exists) return stop(`the factory root ${root} doesn't exist: create it as yours (LAY-R4): sudo mkdir -p ${root} && sudo chown ${user}: ${root}, then run again`);
  if (observed.kind === "symlink") return stop(`${root} is a link (never followed): make the factory root a folder of yours`);
  if (observed.kind !== "dir") return stop(`${root} is not a folder: make the factory root a folder of yours`);
  if (observed.owner !== user) return stop(`${root} belongs to ${observed.owner}, not to ${user} who runs install-host: sudo chown ${user}: ${root}, then run again`);
  const folders = splitFolders(root);
  const exchange = facts.paths[folders.exchange];
  const exchangeStops = !exchange?.exists
    ? []
    : exchange.kind === "symlink"
      ? [`${folders.exchange} is a link (never followed): remove it, then run again`]
      : exchange.kind !== "dir"
        ? [`${folders.exchange} is not a folder: remove it, then run again`]
        : exchange.owner !== FACTORY
          ? [`${folders.exchange} belongs to ${exchange.owner}, not to ${FACTORY}: the script never takes over a folder; fix it by hand`]
          : [];
  const stops = [
    ...new Set([
      ...checkTrustedFolder(root, facts.paths),
      ...checkTraversable(root, facts.paths, "factory goes through it to exchange/"),
      ...[folders.projects, folders.instance].flatMap((path) => (facts.paths[path]?.exists || facts.paths[path]?.unreadable ? checkTrustedFolder(path, facts.paths) : [])),
      // Review C2: another account's projects or instance folder is never chowned: a stop.
      ...[folders.projects, folders.instance]
        .filter((path) => facts.paths[path]?.exists && facts.paths[path].kind === "dir" && facts.paths[path].owner !== user && facts.paths[path].owner !== FACTORY)
        .map((path) => `${path} belongs to ${facts.paths[path].owner}, not to ${user} who owns ${root}: fix it by hand`),
      ...exchangeStops,
    ]),
  ];
  return stops.length ? stop(...stops) : emptyPlan();
};

const planRootFolder = (root, facts) => {
  const observed = facts.paths[root] ?? { exists: false };
  const parent = facts.paths[parentOf(root)] ?? { exists: false };
  if (!observed.exists && !observed.unreadable && !parent.exists && !parent.unreadable)
    return { ...emptyPlan(), stops: [`${parentOf(root)} does not exist: create it first, or choose another paths.root`] };
  if (observed.exists && observed.owner !== FACTORY)
    return { ...emptyPlan(), stops: [`${root} exists and belongs to ${observed.owner}: the script never takes over a folder; choose another paths.root, or chown it to ${FACTORY} by hand`] };
  return emptyPlan();
};

// HOST-D6: every key a VM uses must be restricted to its own project's repo, without forwarding or terminal.
const RESTRICTED_KEY = /^restrict,command="[^"]+" /;

const planAuthorizedKeys = (facts) => {
  if (facts.authorizedKeys === undefined) return emptyPlan(); // unreadable without root: planPath notes it
  const unrestricted = (facts.authorizedKeys ?? "")
    .split("\n")
    .filter((line) => line.trim() && !line.trimStart().startsWith("#"))
    .filter((line) => !RESTRICTED_KEY.test(line));
  return unrestricted.length
    ? { ...emptyPlan(), stops: [`${AUTHORIZED_KEYS} has ${unrestricted.length} key(s) without restrict,command="…" (HOST-D6): remove or restrict them by hand`] }
    : emptyPlan();
};

const planUserGroup = (facts) => {
  const user = facts.invokingUser;
  if (!user || user === "root") return { ...emptyPlan(), notes: [`run through sudo from your own account to be added to group ${FACTORY} (read access to the bare repos and the archive)`] };
  const group = facts.groups.find((entry) => entry.name === FACTORY);
  if (group?.members.includes(user)) return emptyPlan();
  return { ...emptyPlan(), actions: [{ type: "addToGroup", user, group: FACTORY }] };
};

/**
 * PRN-R12, PRN-D16: linger for the user who runs install-host through sudo (never root), so their prune timer runs while
 * they are logged out: the one root change it needs, made with the rest of install-host (sudo asked once).
 */
// PRN-S7 review: a user name as useradd makes them; anything else (an option, a path) is never passed on.
const USER_NAME = /^[a-z_][a-z0-9_-]*\$?$/i;

const planLinger = (facts) => {
  const user = facts.invokingUser;
  if (!user || user === "root") return emptyPlan();
  if (!USER_NAME.test(user)) return { ...emptyPlan(), notes: [`SUDO_USER ${JSON.stringify(user)} is not a plain user name: linger not enabled`] };
  if (facts.linger === true) return emptyPlan();
  if (facts.linger !== false) return { ...emptyPlan(), notes: [`linger for ${user} can't be checked (no loginctl: no logind?): the prune timer then runs only while ${user} is logged in`] };
  return { ...emptyPlan(), actions: [{ type: "enableLinger", user }] };
};

/**
 * The plan that prepares this machine (pure).
 * @param {{root: string, node: {version: string, sha256: object}}} config parsed config (ops/lib/config.mjs)
 * @param {object} facts observed by the shell: platform, arch, kvm, osRelease, commands (name → path|null),
 *   passwd, groups, shells, invokingUser, linger (invokingUser's: true, false, null when no user), paths (path → observed), nodeLink ({exists, isSymlink, target}),
 *   authorizedKeys (text; null when missing; undefined when unreadable), gateSource and gateCommands
 *   (planGateCommands), ssh (planSshServer)
 */
export const planInstallHost = (config, facts) => {
  if (facts.platform !== "linux") return { ...emptyPlan(), stops: [`the factory runs on Linux (this is ${facts.platform})`] };
  if (!nodePlatform(facts.arch) || !QEMU_BY_ARCH[facts.arch]) return { ...emptyPlan(), stops: [`unsupported architecture: ${facts.arch} (x64 and arm64 are supported)`] };
  const kvm = facts.kvm ? emptyPlan() : { ...emptyPlan(), stops: ["/dev/kvm is missing: enable virtualization (VT-x/AMD-V) in the firmware"] };
  const gitShell = facts.commands["git-shell"] ?? DEFAULT_GIT_SHELL;
  const rootPlan = usesWorkspaces(config) ? planSplitRoot(config, facts) : planRootFolder(config.root, facts);
  return combinePlans(
    kvm,
    planPrerequisites(facts),
    planLibvirtSetup(facts),
    planPath(NODE_BASE_DESIRED, facts.paths[NODE_BASE] ?? { exists: false }),
    planNode(config, facts),
    planAccount(facts, gitShell),
    planShells(facts, gitShell),
    rootPlan,
    planAuthorizedKeys(facts),
    // Review of LAY-S2: a root that stops plans nothing inside it.
    ...managedPaths(config, facts.paths[config.root])
      .filter((desired) => !(rootPlan.stops.length && desired.path.startsWith(`${config.root}/`)))
      .map((desired) => (desired.asFactory ? planFactoryDir(desired.path, facts.paths[desired.path] ?? { exists: false }, desired.mode) : planPath(desired, facts.paths[desired.path] ?? { exists: false }))),
    // LNX-R6: labelled once managedPaths has made factory's .ssh.
    planFactorySshLabel(facts),
    planGateCommands(facts),
    planSshServer({ ...facts.ssh, debianFamily: isDebianFamily(facts.osRelease), packageManager: managerOf(facts) }),
    planUserGroup(facts),
    // HOST-R14: the config's libvirt pool, defined when missing. Its facts are read before anything is applied: on a
    // host without libvirt yet, the packages come in this run and the pool in the next.
    planPoolStep(config, facts.libvirtPool),
    // PRN-S7 review: last, being optional (its failure is a warning).
    planLinger(facts),
  );
};

const VIRT_IMAGE = "virt_image_t";

/** WS-R8 (ADR-0013): on SELinux enforcing, the pool's folder needs the VM-disk label; a stop, a label to set, or nothing. */
const selinuxNeeds = (path, facts) => {
  const selinux = facts.selinux;
  if (!selinux) return { stops: [], label: false };
  if (selinux.error) return { stops: [`SELinux's mode can't be read (${selinux.error}): check /sys/fs/selinux/enforce, then run again`], label: false };
  if (!selinux.enforcing || selinux.label?.split(":")[2] === VIRT_IMAGE) return { stops: [], label: false };
  if (!facts.semanage) return { stops: [`SELinux is enforcing and ${path} needs the label ${VIRT_IMAGE}: install semanage (package policycoreutils-python-utils), then run again`], label: false };
  return { stops: [], label: true };
};

/**
 * WS-D13, WS-S4: with the split layout, and no pool named by the host, the instance's pool, made in vms/
 * (never in libvirt's own folder); its folder labelled on SELinux before the pool is defined. A missing root
 * (the user's, never made here) stops the plan (planSplitRoot, LAY-R4). Otherwise HOST-R14 as before.
 */
const planPoolStep = (config, poolFacts) => {
  const images = instancePoolFolder(config);
  const missing = poolFacts?.virsh && !poolFacts.pool?.error && poolFacts.pool?.exists === false;
  if (images === null && usesWorkspaces(config)) {
    // WS-R4: nothing is made for a pool the host names.
    return missing
      ? { ...emptyPlan(), notes: [`libvirt pool ${config.libvirtPool} (named in the host file) doesn't exist: define it yourself (virsh pool-define-as), or remove libvirt.pool from the host file to use the instance's pool`] }
      : planLibvirtPool(config.libvirtPool, poolFacts);
  }
  if (images === null) return planLibvirtPool(config.libvirtPool, poolFacts);
  if (!poolFacts?.virsh || poolFacts.pool?.error) return planLibvirtPool(config.libvirtPool, poolFacts, images);
  // A pool found elsewhere: nothing is done in the instance folder, so its checks don't apply (S4 review).
  if (poolFacts.pool?.exists && poolFacts.pool.target !== images) return planLibvirtPool(config.libvirtPool, poolFacts, images);
  if (poolFacts.pool?.exists && poolFacts.folder?.exists === false) {
    return { ...emptyPlan(), stops: [`libvirt pool ${config.libvirtPool} is defined on ${images}, which is missing: recreate the folder (root:libvirt 2775) or undefine the pool (virsh pool-undefine ${config.libvirtPool}), then run again`] };
  }
  // WS-R6, LAY-R3: root acts in the user's root (vms/ sits in it) only once its chain can be trusted; qemu must pass
  // through it.
  const chain = poolFacts.chain ?? {};
  const trust = [
    ...checkTrustedFolder(config.root, chain),
    ...(chain[images]?.exists ? checkTrustedFolder(images, chain) : []),
    ...checkTraversable(images, chain, "qemu goes through it to the VMs' disks"),
    ...checkInstanceRecord(config, poolFacts.instanceRecord),
  ];
  if (trust.length) return { ...emptyPlan(), stops: trust };
  // A missing root stops the plan already (planSplitRoot, LAY-R4): nothing to make here then.
  if (poolFacts.instance?.exists === false) return emptyPlan();
  const plan = planLibvirtPool(config.libvirtPool, poolFacts, images);
  if (plan.stops.length) return plan;
  const selinux = selinuxNeeds(images, poolFacts);
  if (selinux.stops.length) return { ...emptyPlan(), stops: selinux.stops };
  if (!selinux.label) return plan;
  const at = plan.actions.findIndex((action) => action.type === "createDir" && action.path === images) + 1;
  return { ...plan, actions: [...plan.actions.slice(0, at), { type: "labelFolder", path: images, seType: VIRT_IMAGE }, ...plan.actions.slice(at)] };
};
