// Fixed names and paths of the factory on a host. What varies per host is in config/ (ADR-0002).

/** The service account the VMs push through (AGENTS.md invariants). */
export const FACTORY = "factory";
/** Its home: holds ~/.ssh/authorized_keys and the gate's git-shell-commands (VM-Q7). */
export const FACTORY_HOME = "/var/lib/factory";
/** The VMs' keys, each restricted to the gate (HOST-D6, VM-R4). */
export const AUTHORIZED_KEYS = `${FACTORY_HOME}/.ssh/authorized_keys`;
/** GitHub tokens, one file per project and use (ADR-0003). */
export const TOKENS_DIR = "/etc/nbs/tokens";
/** Root's programs for the factory, readable by all, writable by root only. */
export const OPT_BASE = "/opt/nbs";
/** The factory's Node (ADR-0004): releases are unpacked here, `node` links to the current one. */
export const NODE_BASE = OPT_BASE;
export const NODE_LINK = `${NODE_BASE}/node`;
export const NODE_BIN = `${NODE_LINK}/bin/node`;
/** The engine the hourly service runs (HRLY-D4): `engine-<digest>` folders, this link to the current one. */
export const ENGINE_LINK = `${OPT_BASE}/engine`;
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
  archive: `${root}/archive/${project}`,
  state: `${root}/archive/${project}/state`,
  projectToken: `${TOKENS_DIR}/${project}-project`,
  backupToken: `${TOKENS_DIR}/${project}-backup`,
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
