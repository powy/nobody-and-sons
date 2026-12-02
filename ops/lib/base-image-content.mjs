// What goes into the base image (IMG-R6, R7, R8): the guest build script, the systemd unit that runs it
// and the cloud-init user-data that installs both. Pure text generation from the parsed config;
// ops/build-base-image.mjs writes the files.
import { AGENT, claudeCodeUrl, nodePlatform, nodeReleaseFolder, nodeReleaseUrl } from "./layout.mjs";

/** Line the guest writes when the build succeeded (IMG-D1). */
export const SUCCESS_MARKER = "NBS-BUILD-OK";
/** Line the guest writes when a step failed. */
export const FAILURE_MARKER = "NBS-BUILD-FAILED";
/** Serial number of the small raw disk the guest writes its result on (IMG-D1); the guest sees it under /dev/disk/by-id. */
export const STATUS_DISK_SERIAL = "nbs-status";

export const PACKAGES = ["git", "rsync", "curl", "ca-certificates", "jq", "zstd", "python3-venv", "docker.io", "docker-compose-v2", "unattended-upgrades"];

/** Path of the agent-setup archive written into the build VM by cloud-init. */
const AGENT_SETUP_ARCHIVE = "/opt/nbs/build/agent-setup.tar.gz";

// Never wait on another apt run's lock, never stop on a config-file question.
const APT = "apt-get -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold";

/**
 * The bash script the build VM runs once as root (IMG-R6, R7), from nbs-build.service. It stops at the
 * first error; whatever happens, it reports on the status disk and the serial console, then powers off.
 * @param {{arch: string, node: {version, sha256}, claudeCode: {version, sha256}, ccusage: {version}}} inputs
 */
export const guestBuildScript = ({ arch, node, claudeCode, ccusage }) => {
  const platform = nodePlatform(arch);
  const nodeFolder = nodeReleaseFolder(node.version, platform);
  const agentHome = `/home/${AGENT}`;
  const asAgent = (command) => `runuser -u ${AGENT} -- env HOME=${agentHome} PATH=/opt/nbs/node/bin:${agentHome}/.local/bin:/usr/bin:/bin bash -euo pipefail -c '${command}'`;
  return `#!/bin/bash
# Base image build (docs/specs/IMG-base-image.md). Runs once, as root, in a throwaway build VM,
# after cloud-init has finished (nbs-build.service), so cleaning cloud-init's state is final.
set -euo pipefail
STATUS_DISK=/dev/disk/by-id/virtio-${STATUS_DISK_SERIAL}
report() {
  echo "$*" > /dev/ttyS0 || true
  if [ -b "$STATUS_DISK" ]; then printf '%s\\n' "$*" | dd of="$STATUS_DISK" conv=notrunc status=none || true; fi
  sync
}
# Any exit, expected or not (set -e, set -u, a signal), reports and powers off: the host never waits for nothing.
finish() {
  code=$?
  if [ "$code" -ne 0 ]; then report "${FAILURE_MARKER} exit $code line \${FAILED_LINE:-unknown}"; fi
  systemctl poweroff --no-block
}
trap 'FAILED_LINE=$LINENO' ERR
trap finish EXIT
export DEBIAN_FRONTEND=noninteractive

udevadm settle
[ -b "$STATUS_DISK" ]

# Packages, and security updates applied automatically, without automatic reboot.
systemctl stop apt-daily.timer apt-daily-upgrade.timer unattended-upgrades.service || true
${APT} update
${APT} -y upgrade
${APT} install -y ${PACKAGES.join(" ")}
printf '%s\\n' 'APT::Periodic::Update-Package-Lists "1";' 'APT::Periodic::Unattended-Upgrade "1";' > /etc/apt/apt.conf.d/20auto-upgrades
printf '%s\\n' 'Unattended-Upgrade::Automatic-Reboot "false";' > /etc/apt/apt.conf.d/52nbs-no-automatic-reboot
systemctl enable docker

# The agent's account: no password, no sudo; root through Docker, as design.md accepts.
useradd --create-home --shell /bin/bash --groups docker ${AGENT}
passwd --lock ${AGENT}

# The factory's Node (ADR-0004), on every login shell's PATH.
mkdir -p /opt/nbs
curl -fsSL --retry 3 -o /tmp/node.tar.xz ${nodeReleaseUrl(node.version, platform)}
echo "${node.sha256[platform]}  /tmp/node.tar.xz" | sha256sum --check --strict
tar -xJf /tmp/node.tar.xz -C /opt/nbs --no-same-owner
ln -sfn ${nodeFolder} /opt/nbs/node
rm -f /tmp/node.tar.xz
echo 'export PATH="/opt/nbs/node/bin:$PATH"' > /etc/profile.d/nbs-node.sh

# Claude Code, pinned and checked, installed for the agent; the installed version must be the pinned one.
${asAgent(`mkdir -p ~/.claude/downloads ~/.local/bin; curl -fsSL --retry 3 -o ~/.claude/downloads/claude-${claudeCode.version} ${claudeCodeUrl(claudeCode.version, platform)}; echo "${claudeCode.sha256[platform]}  $HOME/.claude/downloads/claude-${claudeCode.version}" | sha256sum --check --strict; chmod +x ~/.claude/downloads/claude-${claudeCode.version}; ~/.claude/downloads/claude-${claudeCode.version} install ${claudeCode.version}; ~/.local/bin/claude --version | grep -F ${claudeCode.version}; rm -rf ~/.claude/downloads`)}

# ccusage, pinned, in its own folder (no global npm install), without running package scripts.
${asAgent(`npm install --no-fund --no-audit --ignore-scripts --prefix ~/.local/share/nbs/ccusage ccusage@${ccusage.version}; ln -sfn ~/.local/share/nbs/ccusage/node_modules/.bin/ccusage ~/.local/bin/ccusage`)}

# agent-setup for Claude, from this repo's kit (committed files only), and the shared Python venv.
mkdir -p /opt/nbs/kit
tar -xzf ${AGENT_SETUP_ARCHIVE} -C /opt/nbs/kit --no-same-owner
${asAgent("python3 -m venv ~/.agent-workflow/venv; node /opt/nbs/kit/agent-setup/install.mjs --tool claude")}

# No credential, no cache and no identity left behind (IMG-R7).
rm -rf ${agentHome}/.npm ${agentHome}/.cache /opt/nbs/build /etc/systemd/system/nbs-build.service
${APT} clean
rm -f /etc/ssh/ssh_host_*
rm -rf /var/log/journal/*
cloud-init clean --logs --machine-id

report "${SUCCESS_MARKER} node=${node.version} claude-code=${claudeCode.version} ccusage=${ccusage.version}"
`;
};

/** The unit that runs the build once cloud-init is done (so `cloud-init clean` is not undone by cloud-init itself). */
export const BUILD_UNIT = `[Unit]
Description=Factory base image build (runs once, then powers off)
After=cloud-final.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash /opt/nbs/build/build.sh
StandardOutput=journal+console
TimeoutStartSec=infinity
`;

const base64 = (text) => Buffer.from(text, "utf8").toString("base64");

/**
 * The cloud-init user-data of the build VM (IMG-R8): no user, no key, no password; it writes the build
 * script, its unit and the agent-setup archive, then queues the unit to start after cloud-init.
 * @param {string} script from guestBuildScript
 * @param {string} agentSetupArchiveBase64 kit/agent-setup as a .tar.gz, base64-encoded
 */
export const buildUserData = (script, agentSetupArchiveBase64) => `#cloud-config
# Build VM of the factory's base image (docs/specs/IMG-base-image.md). Holds no credential.
users: []
ssh_pwauth: false
disable_root: true
write_files:
  - path: /opt/nbs/build/build.sh
    permissions: "0700"
    encoding: b64
    content: ${base64(script)}
  - path: /etc/systemd/system/nbs-build.service
    permissions: "0644"
    encoding: b64
    content: ${base64(BUILD_UNIT)}
  - path: ${AGENT_SETUP_ARCHIVE}
    permissions: "0600"
    encoding: b64
    content: ${agentSetupArchiveBase64}
runcmd:
  - [systemctl, daemon-reload]
  - [systemctl, start, --no-block, nbs-build.service]
`;

/** The cloud-init meta-data: a fixed instance ID for the one-off build. */
export const buildMetaData = (stamp) => `instance-id: nbs-build-${stamp}\nlocal-hostname: nbs-build\n`;
