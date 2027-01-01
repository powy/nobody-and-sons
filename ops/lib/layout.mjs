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
const codexTarget = (platform) => `${{ "linux-x64": "x86_64", "linux-arm64": "aarch64" }[platform]}-unknown-linux-musl`;
const codexReleaseUrl = (version, asset) => `https://github.com/openai/codex/releases/download/rust-v${version}/${asset}.tar.gz`;
/** The file inside Codex's release tarball for a platform (the static musl build, AGC-R7). */
export const codexAsset = (platform) => `codex-${codexTarget(platform)}`;
/** Codex's release tarball for a platform, from GitHub (AGC-R7). */
export const codexUrl = (version, platform) => codexReleaseUrl(version, codexAsset(platform));

/** The file inside the release tarball of Codex's helper, the program it runs a model's commands through (CUT-R8). */
export const codexHelperAsset = (platform) => `codex-code-mode-host-${codexTarget(platform)}`;
/** The helper's release tarball, from the same release as Codex (CUT-R8). */
export const codexHelperUrl = (version, platform) => codexReleaseUrl(version, codexHelperAsset(platform));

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

/** LAY-R1 (ADR-0023): the factory root's default with the split layout (nbs-root); the old layout keeps the defaults'. */
export const SPLIT_ROOT_DEFAULT = "/srv/nobody-and-sons";

/**
 * LAY-R7, LAY-Q1: the split layout (ADR-0023) is used once the host file sets layout: "split"; until then, the old one.
 * The name is WS's (LAY-S1: same functions, new values); the WS target layout (workspaces.root) is gone (LAY-D3).
 */
export const usesWorkspaces = (config) => config.layout === "split";

/** LAY-R7: what a script says once while the host has not moved to the split layout. */
export const oldLayoutNote = (config) =>
  usesWorkspaces(config) ? null : `layout is not "split": this host still uses the old layout under ${config.root} (the move, LAY-S5, brings it to the split layout)`;

// LAY-R7 (review of LAY-S1): the scripts whose split side comes in a later slice; none since LAY-S5a (the move's
// pieces take the old root from --from).
const SPLIT_LATER = {};

/** LAY-R7: why a script must not act yet with the split layout (its slice not built), or null. */
export const splitNotBuilt = (config, script) =>
  usesWorkspaces(config) && SPLIT_LATER[script]
    ? `${script} doesn't handle the split layout yet (${SPLIT_LATER[script]}): remove layout from the host file to keep the old layout until then`
    : null;

/** LAY-R2: the root's folders, by owner: the user's projects and instance, factory's exchange, the VMs' pool. */
export const splitFolders = (root) => ({ projects: `${root}/projects`, instance: `${root}/nbs-instance`, exchange: `${root}/exchange`, vms: `${root}/vms` });

/** LAY-R2: a project's workspace folder (the user's), under projects/. */
const workspaceFolder = (root, project) => `${splitFolders(root).projects}/${project}-ws`;

/** A project's paths: with the split layout (LAY-R2), its workspace under projects/ and what passes between the VM and
 * the user under exchange/<project>/; without, the old layout (WS-D8). The VM's files are in the instance's pool in
 * both (WS-D13). */
export const workspacePaths = (config, project) => {
  if (!usesWorkspaces(config)) {
    const paths = projectPaths(config.root, project);
    return { mailbox: paths.bareRepo, logs: paths.archive, state: paths.state, vmPool: config.libvirtPool };
  }
  const workspace = workspaceFolder(config.root, project);
  const exchange = `${splitFolders(config.root).exchange}/${project}`;
  const logs = `${exchange}/logs`;
  // ADR-0015, PRM-D11, LAY-Q2, Q3: one writer per drop: the user's (to-vm/: main.bundle, read by factory), factory's
  // (from-vm/: branches.bundle).
  const userDrop = `${exchange}/to-vm`;
  const factoryDrop = `${exchange}/from-vm`;
  return {
    workspace,
    worktrees: `${workspace}/worktrees`,
    exchange,
    mailbox: `${exchange}/mailbox.git`,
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

/** LAY-R2: the instance pool's folder, vms/, when this instance makes its pool (the split layout, the host naming none), else null. */
export const instancePoolFolder = (config) => (usesWorkspaces(config) && config.libvirtPool === INSTANCE_POOL ? splitFolders(config.root).vms : null);

/** LAY-R2: the running factory's folder (INST: sources/, data/), nbs-instance/; null in the old layout. */
export const instanceFolder = (config) => (usesWorkspaces(config) ? splitFolders(config.root).instance : null);

/**
 * LAY-R6: the user's run logs and state. With the split layout, in nbs-instance/state/ (outside data/, a Git repo),
 * whatever XDG_STATE_HOME says. Without, each where it was, by its own rule as built (until LAY-S7): the interface's
 * runs and prune's report under $XDG_STATE_HOME/nbs when it is absolute, else ~/.local/state/nbs (UI-R10, PRN-R7);
 * provision-vm's logs under $XDG_STATE_HOME as given, else ~/.local/state; the review reports always under
 * ~/.local/state/nbs/meetings (PRM-Q5). The review reports are reviews/ in the split layout (PRV-R9).
 * sent (what nbs pr prepared and sent), ui (the interface's own files, RMT-R1) and board (where each project's branches
 * stand) sit under the state folder itself in both layouts. nbs pr --prepare makes sent, the interface's service makes
 * ui; board is named before its first writer, so nothing makes it yet.
 */
export const userStatePaths = (config, env, home) => {
  if (usesWorkspaces(config)) {
    const state = `${splitFolders(config.root).instance}/state`;
    // PRV-R9, PRV-D9: reviewsBeforeRename is the reports' folder before PRV-S4, renamed once to reviews/.
    return {
      state,
      uiRuns: `${state}/ui-runs`,
      provisionLogs: `${state}/provision-vm`,
      prune: `${state}/prune`,
      reviews: `${state}/reviews`,
      reviewsBeforeRename: `${state}/meetings`,
      sent: `${state}/pr`,
      ui: `${state}/ui`,
      board: `${state}/board`,
    };
  }
  const homeState = `${home}/.local/state`;
  const xdg = env.XDG_STATE_HOME;
  const state = `${xdg?.startsWith("/") ? xdg : homeState}/nbs`;
  return {
    state,
    uiRuns: `${state}/ui-runs`,
    provisionLogs: `${xdg || homeState}/nbs/provision-vm`,
    prune: `${state}/prune`,
    reviews: `${homeState}/nbs/meetings`,
    sent: `${state}/pr`,
    ui: `${state}/ui`,
    board: `${state}/board`,
  };
};

/**
 * LAY-R8, D8, D9: the move's record, written by the user's migrate-layout: the old root and each finished move's
 * target; null in the old layout.
 */
export const movedFromRecord = (config) => (usesWorkspaces(config) ? `${splitFolders(config.root).instance}/state/moved-from.json` : null);

/** The folder of every project's logs (the archive's root), created by install-host. */
export const archiveRoot = (root) => `${root}/archive`;

/**
 * LOGS-R4, R8 (LOGS-Q3, Q4): in a log destination (a project's archive), the staging folders of the passes
 * (`incoming/<stamp>/<to>/`) and the destination's one lock.
 */
export const incomingPaths = (dest) => ({
  incoming: `${dest}/incoming`,
  lock: `${dest}/incoming.lock`,
});

/** Review: rsync's temporary files during a copy, never a stamp's name (so never promoted). */
export const partialDir = (dest) => `${incomingPaths(dest).incoming}/.partial`;

/** LOGS-R4: one pass's staging folder, `<dest>/incoming/<stamp>` (the stamp to the second, runStamp). */
export const stagingDir = (dest, stamp) => `${incomingPaths(dest).incoming}/${stamp}`;

/** The factory's own paths: the images' pool, the hourly pass's lock and the review queue (LAY-R2, ADR-0014: with the
 * split layout in exchange/state/, never factory's home). */
export const factoryPaths = (config) => {
  if (!usesWorkspaces(config)) {
    return { imagesPool: config.libvirtPool, hourlyLock: `${config.root}/hourly.lock`, index: `${config.root}/index`, toReview: `${config.root}/index/to-review.md` };
  }
  const state = `${splitFolders(config.root).exchange}/state`;
  return { imagesPool: config.libvirtPool, state, hourlyLock: `${state}/hourly.lock`, index: `${state}/index`, toReview: `${state}/index/to-review.md` };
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

/** VM-R17: a seed folder or ISO a re-seed kept aside: the VM's name in group 1. */
export const KEPT_SEED_FILE = /^(nbs-[a-z][a-z0-9-]*)\.seed(?:\.iso)?\.bak-\d{8}T\d{4}Z$/;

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
