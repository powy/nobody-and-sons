// What goes into the base image (IMG-R6, R7, R8): the guest build script, the systemd unit that runs it
// and the cloud-init user-data that installs both. Pure text generation from the parsed config;
// ops/build-base-image.mjs writes the files.
import { GUARD_CHECK_COMMAND, removeBlockReadsCommand, stripIdentityCommand, trustHomeCheckCommand, trustHomeCommand } from "./vm-claude-settings.mjs";
import { AGENT, buildVmName, chezmoiUrl, claudeCodeUrl, nodePlatform, nodeReleaseFolder, nodeReleaseUrl, ubuntuArch } from "./layout.mjs";

/** Line the guest writes when the build succeeded (IMG-D1). */
export const SUCCESS_MARKER = "NBS-BUILD-OK";
/** Line the guest writes when a step failed. */
export const FAILURE_MARKER = "NBS-BUILD-FAILED";
/** Serial number of the small raw disk the guest writes its result on (IMG-D1); the guest sees it under /dev/disk/by-id. */
export const STATUS_DISK_SERIAL = "nbs-status";

export const PACKAGES = ["git", "rsync", "curl", "ca-certificates", "jq", "zstd", "python3-venv", "docker.io", "docker-compose-v2", "unattended-upgrades"];

/** Path of the dotfiles archive (the committed chezmoi source) written into the build VM by cloud-init (IMG-R9). */
const DOTFILES_ARCHIVE = "/opt/nbs/build/dotfiles.tar.gz";

/**
 * The chezmoi data of a project VM (IMG-R11), written before `chezmoi init`: the dotfiles' `promptBoolOnce`
 * questions find their answers there and ask nothing. Profile `common` only; `factoryVm` tells the dotfiles
 * they run in a factory VM (IMG-Q10).
 */
export const CHEZMOI_DATA = "[data]\n    workstation = false\n    desktop = false\n    gaming = false\n    factoryVm = true\n";

/** Line the dotfiles' install scripts print when a tool could not be installed (IMG-R11). */
export const DOTFILES_PENDING = "STILL PENDING";

/**
 * IMG-R14: factory files installed in every VM, from this repo, root-owned, after the dotfiles (so chezmoi
 * never manages them): the director skill and its launcher (VM-D8). Paths are relative to the repo root.
 */
const SKILL_FOLDER = `/home/${AGENT}/.claude/skills/director`;
/** DIR-S2b: the director's loop and its gate, run by the loop service: next to the skill, as in this repo. */
const LOOP_SCRIPTS = [
  "director-flags.mjs",
  "director-gate.mjs",
  "director-loop.mjs",
  "lib/fill.mjs",
  "lib/process.mjs",
  "lib/quota.mjs",
  "lib/roadmap.mjs",
  "lib/review.mjs",
  "lib/settings.mjs",
  "lib/status.mjs",
  "lib/tasks.mjs",
];
export const VM_LAYER = [
  { source: "skills/director/SKILL.md", target: `${SKILL_FOLDER}/SKILL.md`, mode: "644" },
  // DIR-S3: the task session's rules (DIR-D17).
  { source: "skills/director/TASK.md", target: `${SKILL_FOLDER}/TASK.md`, mode: "644" },
  ...LOOP_SCRIPTS.map((name) => ({ source: `skills/director/${name}`, target: `${SKILL_FOLDER}/${name}`, mode: "644" })),
  // DIR-S2b: the loop service's template, a user unit of agent (DIR-D15).
  { source: "skills/director/nbs-director@.service", target: "/etc/systemd/user/nbs-director@.service", mode: "644" },
  { source: "skills/director/nbs-director", target: "/usr/local/bin/nbs-director", mode: "755" },
];

/**
 * The VM's own Claude Code layer (IMG-R12, IMG-R15), root-owned, above the dotfiles' user settings: no permission
 * prompts, and unattended: env-guard answers "deny" instead of "ask" (IMG-D5: once the dotfiles' env-guard has it).
 */
export const MANAGED_SETTINGS = `${JSON.stringify({ permissions: { defaultMode: "bypassPermissions" }, env: { AGENT_WORKFLOW_UNATTENDED: "1" } }, null, 2)}\n`;

/** apt-get's options in a VM: never wait on another apt run's lock, never stop on a config-file question. */
export const APT_OPTIONS = "-o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold";
const APT = `apt-get ${APT_OPTIONS}`;

const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));

// The folders between the agent's home and a file's own folder: they stay the agent's (it adds its own skills
// next to the factory's), only the files' own folders are root's, and every folder under one of them (DIR-S2b: the
// skill's lib/): `rootFolders`. Empty outside the agent's home (/usr/local/bin and /etc/systemd/user exist).
const agentOwnedParents = (agentHome, target, rootFolders) => {
  if (!target.startsWith(`${agentHome}/`)) return [];
  const parts = parentOf(target).slice(agentHome.length + 1).split("/").slice(0, -1);
  const underRoot = (dir) => rootFolders.some((root) => dir === root || dir.startsWith(`${root}/`));
  return parts.map((_, index) => `${agentHome}/${parts.slice(0, index + 1).join("/")}`).filter((dir) => !underRoot(dir));
};

/**
 * The bash script the build VM runs once as root (IMG-R6, R7), from nbs-build.service. It stops at the
 * first error; whatever happens, it reports on the status disk and the serial console, then powers off.
 * @param {{arch: string, node: {version, sha256}, claudeCode: {version, sha256}, ccusage: {version}, chezmoi: {version, sha256},
 *   vmLayer?: Array<{target: string, mode: string, base64: string}>}} inputs vmLayer: VM_LAYER with each file's content (IMG-R14)
 */
export const guestBuildScript = ({ arch, node, claudeCode, ccusage, chezmoi, vmLayer = [] }) => {
  const platform = nodePlatform(arch);
  const nodeFolder = nodeReleaseFolder(node.version, platform);
  const agentHome = `/home/${AGENT}`;
  const asAgent = (command) => `runuser -u ${AGENT} -- env HOME=${agentHome} PATH=/opt/nbs/node/bin:${agentHome}/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c '${command}'`;
  const chezmoiArch = ubuntuArch(arch);
  const rootFolders = vmLayer.map((file) => parentOf(file.target)).filter((dir) => dir.startsWith(`${agentHome}/`));
  const layerWrites = vmLayer.flatMap((file) => [
    ...agentOwnedParents(agentHome, file.target, rootFolders).map((dir) => `install -d -o ${AGENT} -g ${AGENT} ${dir}`),
    ...(file.target.startsWith(`${agentHome}/`) ? [`install -d -m 755 -o root -g root ${parentOf(file.target)}`] : []),
    `printf '%s' '${file.base64}' | base64 -d > ${file.target}`,
    `chown root:root ${file.target}`,
    `chmod ${file.mode} ${file.target}`,
  ]);
  // Every file has content; every executable is valid bash; every script is valid for the image's Node (DIR-S2b).
  const layerChecks = vmLayer.flatMap((file) => [
    `test -s ${file.target}`,
    ...(file.mode === "755" ? [`bash -n ${file.target}`] : []),
    ...(file.target.endsWith(".mjs") ? [`/opt/nbs/node/bin/node --check ${file.target}`] : []),
  ]);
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
  if [ "$code" -ne 0 ]; then report "${FAILURE_MARKER} exit $code line \${FAILED_LINE:-unknown}\$(if [ -s "\${STEP_LOG:-}" ]; then printf '\\n'; tail -n 30 "$STEP_LOG"; fi)"; fi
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

# The agent's account: no password; sudo without a password (IMG-Q4): Docker already makes it root in its VM,
# and the dotfiles install their APT packages with sudo. The VM and the host firewall are the boundary.
useradd --create-home --shell /bin/bash --groups docker ${AGENT}
passwd --lock ${AGENT}
printf '%s\\n' '${AGENT} ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/90-nbs-agent
chmod 440 /etc/sudoers.d/90-nbs-agent
visudo -cf /etc/sudoers.d/90-nbs-agent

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

# The user's dotfiles (IMG-R9–R11): chezmoi pinned and checked, the committed source unpacked for the agent,
# profiles given on the command line, nothing prompts. They bring the shared tools (mise) and the agent
# configuration (~/.claude, ~/.agent-workflow, ~/.codex); Node and Claude Code above are found and skipped.
curl -fsSL --retry 3 -o /tmp/chezmoi.tar.gz ${chezmoiUrl(chezmoi.version, chezmoiArch)}
echo "${chezmoi.sha256[chezmoiArch]}  /tmp/chezmoi.tar.gz" | sha256sum --check --strict
mkdir -p /tmp/chezmoi
tar -xzf /tmp/chezmoi.tar.gz -C /tmp/chezmoi --no-same-owner chezmoi
install -m 755 /tmp/chezmoi/chezmoi /usr/local/bin/chezmoi
rm -rf /tmp/chezmoi /tmp/chezmoi.tar.gz
HOME=/root chezmoi --version | grep -F ${chezmoi.version}  # chezmoi refuses to start without HOME, which systemd leaves unset for root
install -d -o ${AGENT} -g ${AGENT} ${agentHome}/.local ${agentHome}/.local/share ${agentHome}/.local/share/chezmoi
# The archive is root-only (0600): unpacked by root, then given to the agent.
tar -xzf ${DOTFILES_ARCHIVE} -C ${agentHome}/.local/share/chezmoi --no-same-owner
chown -R ${AGENT}:${AGENT} ${agentHome}/.local
install -d -o ${AGENT} -g ${AGENT} ${agentHome}/.config ${agentHome}/.config/chezmoi ${agentHome}/.local/share/nbs
printf '%s' '${CHEZMOI_DATA}' > ${agentHome}/.config/chezmoi/chezmoi.toml
chown ${AGENT}:${AGENT} ${agentHome}/.config/chezmoi/chezmoi.toml
# A failure in the next two steps reports the end of their output (STEP_LOG).
STEP_LOG=${agentHome}/.local/share/nbs/dotfiles-apply.log
${asAgent(`{ chezmoi init --no-tty </dev/null && chezmoi apply --no-tty </dev/null; } > ~/.local/share/nbs/dotfiles-apply.log 2>&1`)}
STEP_LOG=
if grep -qF "${DOTFILES_PENDING}" ${agentHome}/.local/share/nbs/dotfiles-apply.log; then
  report "${FAILURE_MARKER} dotfiles: $(grep -A20 -F "${DOTFILES_PENDING}" ${agentHome}/.local/share/nbs/dotfiles-apply.log | tr '\\n' ' ')"
  exit 1
fi
# The dotfiles fully applied (IMG-R13), checked before the factory changes one of their files (IMG-R15).
${asAgent('test -z "$(chezmoi diff --exclude=scripts)"')}

# IMG-R15: the dotfiles' read restriction out of the agent's settings (a managed false doesn't override it).
${asAgent(removeBlockReadsCommand(`${agentHome}/.claude/settings.json`))}

# The factory's files (IMG-R14): from the repo, root-owned, after the dotfiles so chezmoi never manages them.
${layerWrites.join("\n")}
# DIR-S2b: agent lingers, so its user units (the director's loop service) run from boot without a login.
install -d -m 755 /var/lib/systemd/linger
touch /var/lib/systemd/linger/${AGENT}

# The VM's own Claude Code layer (IMG-R12): no permission prompts; root-owned, above the dotfiles.
install -d -m 755 /etc/claude-code
printf '%s' '${MANAGED_SETTINGS.trim()}' > /etc/claude-code/managed-settings.json
chmod 644 /etc/claude-code/managed-settings.json

# IMG-R19: the agent's whole home trusted in its ~/.claude.json, as agent (only that key: no login, no identity), so
# no folder of a VM (a checkout, a scratch clone) stops an unattended Claude on the folder-trust prompt.
${asAgent(trustHomeCommand(agentHome))}

# The shared Python venv of the agent workflow, created here, never copied.
${asAgent("python3 -m venv ~/.agent-workflow/venv")}

# Proof the tools work, not just exist (IMG-R13): versions, no missing mise tool, the dotfiles fully applied.
${asAgent(`claude --version | grep -F ${claudeCode.version}; codex --version; mise --version; test -z "$(mise ls --missing)"; node -e "process.exit(require(process.argv[1]).permissions?.ask?.length ? 1 : 0)" ~/.claude/settings.json; mise ls > ~/.local/share/nbs/mise-tools.txt`)}

# The factory's Claude settings (IMG-R15): the managed file as written, no read restriction; env-guard's answer,
# unattended, reported (IMG-D5: not a failure).
cmp -s /etc/claude-code/managed-settings.json <(printf '%s' '${MANAGED_SETTINGS.trim()}')
! grep -q blockReadsOutsideWorkingDirectories ${agentHome}/.claude/settings.json || { report "${FAILURE_MARKER} the read restriction is still in ${agentHome}/.claude/settings.json"; exit 1; }
${asAgent(`${GUARD_CHECK_COMMAND} > ~/.local/share/nbs/env-guard-unattended.txt`)}
# No Claude identity in the image (IMG-R7): claude install writes one, which every VM made from the image would share.
${asAgent(`${stripIdentityCommand(agentHome)}; chmod 600 ~/.claude.json`)}
trust=$(${asAgent(trustHomeCheckCommand(agentHome))})
[ "$trust" = yes ] || { report "${FAILURE_MARKER} ${agentHome} is not trusted in ${agentHome}/.claude.json ($trust)"; exit 1; }
[ "$(stat -c '%U %a' ${agentHome}/.claude.json)" = "agent 600" ] || { report "${FAILURE_MARKER} ${agentHome}/.claude.json is not the agent's, mode 600"; exit 1; }
! grep -q -e '"userID"' -e '"machineID"' ${agentHome}/.claude.json || { report "${FAILURE_MARKER} a Claude identity is in ${agentHome}/.claude.json"; exit 1; }

${layerChecks.length ? `# The factory's files are in place and usable (IMG-R14).\n${layerChecks.join("\n")}\n` : ""}
# No credential, no cache and no identity left behind (IMG-R7).
rm -rf ${agentHome}/.npm ${agentHome}/.cache /opt/nbs/build /etc/systemd/system/nbs-build.service
${APT} clean
rm -f /etc/ssh/ssh_host_*
rm -rf /var/log/journal/*
cloud-init clean --logs --machine-id

report "${SUCCESS_MARKER} node=${node.version} claude-code=${claudeCode.version} ccusage=${ccusage.version} chezmoi=${chezmoi.version} env-guard-unattended=$(cat ${agentHome}/.local/share/nbs/env-guard-unattended.txt)
$(cat ${agentHome}/.local/share/nbs/mise-tools.txt)"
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
 * script, its unit and the dotfiles archive, then queues the unit to start after cloud-init.
 * @param {string} script from guestBuildScript
 * @param {string} dotfilesArchiveBase64 the committed chezmoi source as a .tar.gz, base64-encoded (IMG-R9)
 */
export const buildUserData = (script, dotfilesArchiveBase64) => `#cloud-config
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
  - path: ${DOTFILES_ARCHIVE}
    permissions: "0600"
    encoding: b64
    content: ${dotfilesArchiveBase64}
runcmd:
  - [systemctl, daemon-reload]
  - [systemctl, start, --no-block, nbs-build.service]
`;

/** The cloud-init meta-data: a fixed instance ID for the one-off build. */
export const buildMetaData = (stamp) => `instance-id: ${buildVmName(stamp)}\nlocal-hostname: nbs-build\n`;
