// Pure core of ops/install-host.mjs: from the config and the observed state of the machine, the plan
// that prepares it for the factory (HOST-R3 to R6, R13). The shell (install-host.mjs) observes and applies.
import { AUTHORIZED_KEYS, DEFAULT_GIT_SHELL, FACTORY, FACTORY_HOME, NODE_BASE, NODE_LINK, TOKENS_DIR, archiveRoot, factoryPaths, instanceFolder, nodePlatform, nodeReleaseFolder, usesWorkspaces } from "./layout.mjs";
import { combinePlans, emptyPlan, planPath } from "./plan.mjs";
import { planLibvirtPool } from "./libvirt-pool-plan.mjs";
import { planGateCommands, planSshServer } from "./vm-access-plan.mjs";

const QEMU_BY_ARCH = {
  x64: { command: "qemu-system-x86_64", package: "qemu-system-x86" },
  arm64: { command: "qemu-system-aarch64", package: "qemu-system-arm" },
};

/** Commands the factory needs on the host, with the Debian package that provides each (HOST-R3). */
export const requiredCommands = (arch) => [
  { command: "git", package: "git" },
  { command: "git-shell", package: "git" },
  { command: "rsync", package: "rsync" },
  { command: "virsh", package: "libvirt-clients" },
  { command: "libvirtd", package: "libvirt-daemon-system" },
  ...(QEMU_BY_ARCH[arch] ? [QEMU_BY_ARCH[arch]] : []),
  { command: "qemu-img", package: "qemu-utils" },
  { command: "tar", package: "tar" },
  { command: "xz", package: "xz-utils" },
  { command: "runuser", package: "util-linux" },
  { command: "useradd", package: "passwd" },
  { command: "usermod", package: "passwd" },
];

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
    { path: TOKENS_DIR, kind: "dir", owner: "root", group: FACTORY, mode: 0o750 },
    factoryOwned(root, 0o750),
    factoryOwned(archiveRoot(root), 0o750),
    factoryOwned(factoryPaths({ root }).index, 0o750),
  ];
};

/** paths.root's own folders, named exactly (never a text prefix: a root may be /var/lib, above factory's home). */
const rootFolders = (root) => [root, archiveRoot(root), factoryPaths({ root }).index];

/** WS-R5: with workspaces.root, the factory's state folder and its index instead of paths.root's folders. */
const statePaths = (config) => {
  const { state, index } = factoryPaths(config);
  return [state, index].map((path) => ({ path, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o750 }));
};

/** What install-host manages for this config: hostPaths, or (WS-R5) its first entries and the state folder. */
export const managedPaths = (config) =>
  usesWorkspaces(config) ? [...hostPaths(config.root).filter((desired) => !rootFolders(config.root).includes(desired.path)), ...statePaths(config)] : hostPaths(config.root);

/** Desired state of the folder of the factory's Node releases (ADR-0004): created before the download. */
export const NODE_BASE_DESIRED = { path: NODE_BASE, kind: "dir", owner: "root", group: "root", mode: 0o755 };

/** The Node release folder and its binary, for the shell to observe. */
export const nodeReleasePaths = (config, arch) => {
  const folder = nodeReleaseFolder(config.node.version, nodePlatform(arch));
  return { folder, dir: `${NODE_BASE}/${folder}`, bin: `${NODE_BASE}/${folder}/bin/node` };
};

const planPrerequisites = (facts) => {
  const missing = requiredCommands(facts.arch).filter(({ command }) => !facts.commands[command]);
  if (!missing.length) return emptyPlan();
  const packages = [...new Set(missing.map((item) => item.package))];
  if (isDebianFamily(facts.osRelease)) return { ...emptyPlan(), actions: [{ type: "installPackages", packages }] };
  return {
    ...emptyPlan(),
    stops: [`missing commands: ${missing.map((item) => item.command).join(", ")}. Install them (Debian names: ${packages.join(" ")}) and run again`],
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
 * The plan that prepares this machine (pure).
 * @param {{root: string, node: {version: string, sha256: object}}} config parsed config (ops/lib/config.mjs)
 * @param {object} facts observed by the shell: platform, arch, kvm, osRelease, commands (name → path|null),
 *   passwd, groups, shells, invokingUser, paths (path → observed), nodeLink ({exists, isSymlink, target}),
 *   authorizedKeys (text; null when missing; undefined when unreadable), gateSource and gateCommands
 *   (planGateCommands), ssh (planSshServer)
 */
export const planInstallHost = (config, facts) => {
  if (facts.platform !== "linux") return { ...emptyPlan(), stops: [`the factory runs on Linux (this is ${facts.platform})`] };
  if (!nodePlatform(facts.arch) || !QEMU_BY_ARCH[facts.arch]) return { ...emptyPlan(), stops: [`unsupported architecture: ${facts.arch} (x64 and arm64 are supported)`] };
  const kvm = facts.kvm ? emptyPlan() : { ...emptyPlan(), stops: ["/dev/kvm is missing: enable virtualization (VT-x/AMD-V) in the firmware"] };
  const gitShell = facts.commands["git-shell"] ?? DEFAULT_GIT_SHELL;
  return combinePlans(
    kvm,
    planPrerequisites(facts),
    planPath(NODE_BASE_DESIRED, facts.paths[NODE_BASE] ?? { exists: false }),
    planNode(config, facts),
    planAccount(facts, gitShell),
    planShells(facts, gitShell),
    ...(usesWorkspaces(config) ? [] : [planRootFolder(config.root, facts)]),
    planAuthorizedKeys(facts),
    ...managedPaths(config).map((desired) => planPath(desired, facts.paths[desired.path] ?? { exists: false })),
    planGateCommands(facts),
    planSshServer({ ...facts.ssh, debianFamily: isDebianFamily(facts.osRelease) }),
    planUserGroup(facts),
    // HOST-R14: the config's libvirt pool, defined when missing. Its facts are read before anything is applied: on a
    // host without libvirt yet, the packages come in this run and the pool in the next.
    planPoolStep(config, facts.libvirtPool),
  );
};

// WS-D13: with workspaces.root, a missing pool is the instance's, made in its images/ folder by the instance's setup
// (WS-S4): never defined here in libvirt's own folder, where WS-S4 would then find it and keep it.
const planPoolStep = (config, poolFacts) =>
  usesWorkspaces(config) && poolFacts?.virsh && !poolFacts.pool?.error && poolFacts.pool?.exists === false
    ? { ...emptyPlan(), notes: [`libvirt pool ${config.libvirtPool} doesn't exist: with workspaces.root it is the instance's pool, made in ${instanceFolder(config)}/images by the instance's setup (WS-S4, not built yet); create-vm stops until it exists`] }
    : planLibvirtPool(config.libvirtPool, poolFacts);
