// Fixed names and paths of the factory on a host. What varies per host is in config/ (ADR-0002).

/** The service account the VMs push through (AGENTS.md invariants). */
export const FACTORY = "factory";
/** Its home: holds ~/.ssh/authorized_keys and the gate's git-shell-commands (VM-Q7). */
export const FACTORY_HOME = "/var/lib/factory";
/** The VMs' keys, each restricted to the gate (HOST-D6, VM-R4). */
export const AUTHORIZED_KEYS = `${FACTORY_HOME}/.ssh/authorized_keys`;
/** ADR-0003's GitHub tokens: no longer made or read (ADR-0015, PRM-S6); named only so add-project can say to remove it. */
export const TOKENS_DIR = "/etc/nbs/tokens";
/** Root's programs for the factory, readable by all, writable by root only. */
export const OPT_BASE = "/opt/nbs";
/** The factory's Node (ADR-0004): releases are unpacked here, `node` links to the current one. */
export const NODE_BASE = OPT_BASE;
export const NODE_LINK = `${NODE_BASE}/node`;
export const NODE_BIN = `${NODE_LINK}/bin/node`;
/** The engine the hourly service runs (HRLY-D4): `engine-<digest>` folders, this link to the current one. */
export const ENGINE_LINK = `${OPT_BASE}/engine`;
/** PRM-Q1, PRM-D12: the user's checkout of a project, in its workspace; null without the workspaces. */
export const checkoutPath = (config, project) => (usesWorkspaces(config) ? `${workspacePaths(config, project).workspace}/${project}` : null);

/** The root-owned wrappers factory runs through sudo for the user (ADR-0015, PRM-D11). */
export const WRAPPERS_DIR = `${OPT_BASE}/bin`;
/** Where git-shell lands when apt installs Git, before it can be found on the PATH. */
export const DEFAULT_GIT_SHELL = "/usr/bin/git-shell";

/** Node's name for this machine's platform, or null when the factory does not support it. */
export const nodePlatform = (arch) => ({ x64: "linux-x64", arm64: "linux-arm64" })[arch] ?? null;

/** Folder name of an unpacked Node release, as in the official tarball. */
export const nodeReleaseFolder = (version, platform) => `node-v${version}-${platform}`;

/** Download URL of an official Node release. */
export const nodeReleaseUrl = (version, platform) => `https://nodejs.org/dist/v${version}/${nodeReleaseFolder(version, platform)}.tar.xz`;

/** Paths of one project under the factory's root folder. */
export const projectPaths = (root, project) => ({
  bareRepo: `${root}/${project}.git`,
  archive: `${archiveRoot(root)}/${project}`,
  state: `${archiveRoot(root)}/${project}/state`,
});

/** Ubuntu's name for this machine's architecture, or null when unsupported. */
export const ubuntuArch = (arch) => ({ x64: "amd64", arm64: "arm64" })[arch] ?? null;

/** Download URL of a pinned Ubuntu cloud image (a dated build, never the moving "release" link). */
export const ubuntuImageUrl = (release, build, ubuntuArchName) =>
  `https://cloud-images.ubuntu.com/releases/${release}/release-${build}/ubuntu-${release}-server-cloudimg-${ubuntuArchName}.img`;

/** File name of the upstream image in the pool, with its build date so several can coexist. */
export const ubuntuImageFile = (release, build, ubuntuArchName) => `ubuntu-${release}-server-cloudimg-${ubuntuArchName}-${build}.img`;

/** Download URL of a Claude Code release binary, as Anthropic's installer uses it. */
export const claudeCodeUrl = (version, platform) => `https://downloads.claude.ai/claude-code-releases/${version}/${platform}/claude`;

/** mise's release tarball for a Node-style platform (linux-x64, linux-arm64), from GitHub (AGC-R7). */
export const miseUrl = (version, platform) => `https://github.com/jdx/mise/releases/download/v${version}/mise-v${version}-${platform}.tar.gz`;
/** The file inside Codex's release tarball for a platform (the static musl build, AGC-R7). */
export const codexAsset = (platform) => `codex-${{ "linux-x64": "x86_64", "linux-arm64": "aarch64" }[platform]}-unknown-linux-musl`;
/** Codex's release tarball for a platform, from GitHub (AGC-R7). */
export const codexUrl = (version, platform) => `https://github.com/openai/codex/releases/download/rust-v${version}/${codexAsset(platform)}.tar.gz`;

/** The account the agents run as inside every VM (IMG-Q4). */
export const AGENT = "agent";

/** Written by provision-vm in a test-host VM only (DEV-R4); the destructive tests refuse to run without it (DEV-R6, DEV-D1). */
export const TEST_HOST_MARKER = "/etc/nbs/test-host";

/** libvirt's system connection, the one every script uses (moved here so host.mjs and libvirt.mjs share it). */
export const LIBVIRT_URI = "qemu:///system";

/** HRLY-R8: one SSH key per project VM, for factory only, to copy the VM's logs: `<project>/` folders here. */
export const VM_KEYS_DIR = `${FACTORY_HOME}/vm-keys`;
/** HRLY-D5: the public halves of those keys, readable by provision-vm (run as the user). */
export const PUBLISHED_KEYS_DIR = "/etc/nbs/vm-keys";

// ---- WS-R2, WS-S1: every path of the layout, built here (today's layout; WS-D8). ----

/** HOST-F3's example of a root folder, in messages. */
export const ROOT_EXAMPLE = "/srv/nbs";

/** WS-R9: the new layout is used once the host file sets workspaces.root; until then, today's. */
export const usesWorkspaces = (config) => typeof config.workspacesRoot === "string";

/** WS-R9: what a script says once while the host has not moved to the workspaces. */
export const oldLayoutNote = (config) =>
  usesWorkspaces(config) ? null : `workspaces.root is not set: this host still uses the old layout under ${config.root} (the workspaces migration, WS-S5, moves it)`;

/** WS-R3: a project's workspace folder, under the workspaces' root. */
const workspaceFolder = (workspacesRoot, project) => `${workspacesRoot}/${project}-ws`;

/** A project's paths (WS-R3): with workspaces.root, its workspace; without, today's layout (WS-D8). The VM's files are
 * in the instance's pool in both (WS-D13). */
export const workspacePaths = (config, project) => {
  if (!usesWorkspaces(config)) {
    const paths = projectPaths(config.root, project);
    return { mailbox: paths.bareRepo, logs: paths.archive, state: paths.state, vmPool: config.libvirtPool };
  }
  const workspace = workspaceFolder(config.workspacesRoot, project);
  const logs = `${workspace}/development-logs`;
  // ADR-0015, PRM-D11: one writer per drop: the user's (main.bundle, read by factory), factory's (branches.bundle).
  const userDrop = `${workspace}/drop`;
  const factoryDrop = `${workspace}/development-buffer-drop`;
  return {
    workspace,
    worktrees: `${workspace}/worktrees`,
    mailbox: `${workspace}/development-buffer.git`,
    logs,
    state: `${logs}/state`,
    vmPool: config.libvirtPool,
    userDrop,
    mainBundle: `${userDrop}/main.bundle`,
    factoryDrop,
    branchesBundle: `${factoryDrop}/branches.bundle`,
    staging: `${workspace}/staging.git`,
  };
};

/** INST-R3: the root-owned file naming the instance checkout. */
export const INSTANCE_RECORD = "/etc/nbs/instance.json";

/** WS-D13 (by: user, 2026-12-08): the instance's one pool (base images, every VM's files), unless the host names one. */
export const INSTANCE_POOL = "nbs";

/** WS-R4: the instance pool's folder, when this instance makes its pool (workspaces.root, the host naming none), else null. */
export const instancePoolFolder = (config) => (usesWorkspaces(config) && config.libvirtPool === INSTANCE_POOL ? `${instanceFolder(config)}/images` : null);

/** WS-R4: the running factory's folder, next to the workspaces; null in today's layout. */
export const instanceFolder = (config) => (usesWorkspaces(config) ? `${config.workspacesRoot}/nobody-and-sons-instance` : null);

/** The folder of every project's logs (the archive's root), created by install-host. */
export const archiveRoot = (root) => `${root}/archive`;

/**
 * LOGS-R4, R8 (LOGS-Q3, Q4): in a log destination (a project's archive), the staging folders of the passes
 * (`incoming/<stamp>/<to>/`), the destination's one lock, and where an archive copy waits while a grown copy replaces
 * it (LOGS-D5): `incoming/.replaced/<to>/<path>`, never a stamp's name.
 */
export const incomingPaths = (dest) => ({
  incoming: `${dest}/incoming`,
  lock: `${dest}/incoming.lock`,
  replaced: `${dest}/incoming/.replaced`,
});

/** Review: rsync's temporary files during a copy, never a stamp's name (so never promoted). */
export const partialDir = (dest) => `${incomingPaths(dest).incoming}/.partial`;

/** LOGS-R4: one pass's staging folder, `<dest>/incoming/<stamp>` (the stamp to the second, runStamp). */
export const stagingDir = (dest, stamp) => `${incomingPaths(dest).incoming}/${stamp}`;

/** WS-R5 (WS-Q3, ADR-0014): the factory's own state with workspaces.root, never /var/lib/factory itself. */
export const FACTORY_STATE = `${FACTORY_HOME}/state`;

/** The factory's own paths: the images' pool, the hourly pass's lock and the review queue (WS-R5: in the state folder). */
export const factoryPaths = (config) => {
  if (!usesWorkspaces(config)) {
    return { imagesPool: config.libvirtPool, hourlyLock: `${config.root}/hourly.lock`, index: `${config.root}/index`, toReview: `${config.root}/index/to-review.md` };
  }
  return { imagesPool: config.libvirtPool, state: FACTORY_STATE, hourlyLock: `${FACTORY_STATE}/hourly.lock`, index: `${FACTORY_STATE}/index`, toReview: `${FACTORY_STATE}/index/to-review.md` };
};

/** Name of the libvirt domain (and the hostname) of a project's VM. */
export const vmName = (project) => `nbs-${project}`;

/** A project VM's files in its folder (today: the pool's folder). */
export const vmFiles = (folder, project) => {
  const name = vmName(project);
  return {
    name,
    disk: `${folder}/${name}.qcow2`,
    seedDir: `${folder}/${name}.seed`,
    seedIso: `${folder}/${name}.seed.iso`,
    pushKey: `${folder}/${name}.push.pub`,
    knownHosts: `${folder}/${name}.known_hosts`,
  };
};

/** The build VM's domain name, from its stamp (IMG-R18). */
export const buildVmName = (stamp) => `nbs-build-${stamp}`;
/** A build VM's domain name: its stamp in group 1. */
export const BUILD_VM_NAME = /^nbs-build-(\d{8}T\d{4}Z)$/;

/** A base image's name, from its build stamp (IMG-R4). */
export const baseImageName = (stamp) => `nbs-base-${stamp}`;
/** A published base image's file (IMG-R4): its stamp in group 1. */
export const BASE_IMAGE_FILE = /^nbs-base-(\d{8}T\d{4}Z)\.qcow2$/;
/** Every file a build leaves in the pool (IMG-R4): its stamp in group 1. */
export const BUILD_FILE = /^nbs-base-(\d{8}T\d{4}Z)\..+$/;
/** A file of the base images (any build's), by its name. */
export const isBaseImageFile = (name) => name.startsWith("nbs-base-");

/** One build's files, all in the images' folder (today: the pool's folder). */
export const baseImageFiles = (folder, stamp) => {
  const name = baseImageName(stamp);
  return {
    name,
    image: `${folder}/${name}.qcow2`,
    manifest: `${folder}/${name}.json`,
    overlay: `${folder}/${name}.build.qcow2`,
    seedDir: `${folder}/${name}.seed`,
    seedIso: `${folder}/${name}.seed.iso`,
    consoleLog: `${folder}/${name}.console.log`,
    statusDisk: `${folder}/${name}.status.raw`,
  };
};
