// What goes into the base image (IMG-R6, R7, R8): the guest build script, the systemd unit that runs it
// and the cloud-init user-data that installs both. Pure text generation from the parsed config;
// ops/build-base-image.mjs writes the files.
import { GUARD_CHECK_COMMAND, stripIdentityCommand, trustHomeCheckCommand, trustHomeCommand } from "./vm-claude-settings.mjs";
import { sandboxInstallLines, sandboxProofLines } from "./general-review-image.ts";
import { AGENT, buildVmName, claudeCodeUrl, codexAsset, codexUrl, miseUrl, nodePlatform, nodeReleaseFolder, nodeReleaseUrl } from "./layout.mjs";

/** Line the guest writes when the build succeeded (IMG-D1). */
export const SUCCESS_MARKER = "NBS-BUILD-OK";
/** Line the guest writes when a step failed. */
export const FAILURE_MARKER = "NBS-BUILD-FAILED";
/** Serial number of the small raw disk the guest writes its result on (IMG-D1); the guest sees it under /dev/disk/by-id. */
export const STATUS_DISK_SERIAL = "nbs-status";

/**
 * AGC-R7: the command-line tools agents use, from apt: the factory's own list (no `gh`: VMs hold no GitHub
 * credential; no shell niceties). A human who wants more copies their dotfiles by hand (AGC-R10).
 */
export const AGENT_APT_TOOLS = ["git", "tmux", "ripgrep", "fd-find", "jq", "curl", "wget", "rsync", "zip", "unzip", "7zip", "tree", "shellcheck", "shfmt", "entr", "lsof", "dnsutils", "openssh-client"];

// docker-buildx: without it `docker build` uses Docker's deprecated legacy builder, not BuildKit; docker.io doesn't pull it in.
const BASE_PACKAGES = ["git", "rsync", "curl", "ca-certificates", "jq", "zstd", "python3-venv", "docker.io", "docker-buildx", "docker-compose-v2", "unattended-upgrades"];
export const PACKAGES = [...BASE_PACKAGES, ...AGENT_APT_TOOLS.filter((name) => !BASE_PACKAGES.includes(name))];

/** The kit tree's archive (git archive of kit/agent-setup at the manifest's commit), written by cloud-init (AGC-R7). */
const KIT_ARCHIVE = "/opt/nbs/build/kit.tar.gz";
/** Where the image keeps the kit, root-owned and readable: `install.mjs --vm` runs from there (AGC-R7, AGC-R8). */
export const KIT_DIR = "/opt/nbs/kit";

/**
 * AGC-R11: every login shell's PATH finds the agents' tools: their own ~/.local/bin (Claude Code, Codex) and mise's
 * shims (uv, a project's runtimes). Written to /etc/profile.d/nbs-agent.sh.
 */
export const AGENT_PROFILE = `# The agents' tools on every login shell's PATH (AGC-R11): their own bin, and mise's shims.
export PATH="$HOME/.local/bin:$PATH"
if command -v mise >/dev/null 2>&1; then eval "$(mise activate bash --shims)"; fi
`;

/**
 * IMG-R14: factory files installed in every VM, from this repo, root-owned, after the kit's install (which never
 * touches a skill it didn't ship): the director skill and its launcher (VM-D8). Paths are relative to the repo root.
 */
const SKILL_FOLDER = `/home/${AGENT}/.claude/skills/director`;
/** DIR-S2b: the director's loop and its gate, run by the loop service: next to the skill, as in this repo. */
const LOOP_SCRIPTS = [
  "director-check.mjs",
  "director-checks-at-once.mjs",
  "director-flags.mjs",
  "director-full-check.mjs",
  "director-gate.mjs",
  "director-loop.mjs",
  "director-prove-builders.mjs",
  "director-suite.mjs",
  "director-watched-check.mjs",
  "lib/builders-proof.mjs",
  "lib/check-passes.mjs",
  "lib/check-runs.mjs",
  "lib/checks-record.mjs",
  "lib/clean-copy.mjs",
  "lib/corrections.mjs",
  "lib/disk.mjs",
  "lib/documents.mjs",
  "lib/files.mjs",
  "lib/fill.mjs",
  "lib/folder-check.mjs",
  "lib/follow.mjs",
  "lib/full-check.mjs",
  "lib/general-review.mjs",
  "lib/git.mjs",
  "lib/impact.mjs",
  "lib/interruptions.mjs",
  "lib/lock.mjs",
  "lib/merged.mjs",
  "lib/pause.mjs",
  "lib/proc.mjs",
  "lib/process.mjs",
  "lib/quota.mjs",
  "lib/delivered.mjs",
  "lib/recheck.mjs",
  "lib/retire.mjs",
  "lib/review-ran.mjs",
  "lib/roadmap.mjs",
  "lib/review.mjs",
  "lib/settings.mjs",
  "lib/small-conflict.mjs",
  "lib/stack-check.mjs",
  "lib/stack-read.mjs",
  "lib/stack-walk.mjs",
  "lib/stack.mjs",
  "lib/status.mjs",
  "lib/suite-correction.mjs",
  "lib/suite-request.mjs",
  "lib/suite-run.mjs",
  "lib/suite.mjs",
  "lib/tasks.mjs",
  "lib/upkeep.mjs",
  "lib/turns.mjs",
  "lib/work-in-progress.mjs",
];
export const VM_LAYER = [
  { source: "skills/director/SKILL.md", target: `${SKILL_FOLDER}/SKILL.md`, mode: "644" },
  // DIR-S3: the task session's rules (DIR-D17).
  { source: "skills/director/TASK.md", target: `${SKILL_FOLDER}/TASK.md`, mode: "644" },
  // FLW-S4: the correction session's rules (FLW-R9).
  { source: "skills/director/CORRECTION.md", target: `${SKILL_FOLDER}/CORRECTION.md`, mode: "644" },
  ...LOOP_SCRIPTS.map((name) => ({ source: `skills/director/${name}`, target: `${SKILL_FOLDER}/${name}`, mode: "644" })),
  // DIR-S2b: the loop service's template, a user unit of agent (DIR-D15).
  { source: "skills/director/nbs-director@.service", target: "/etc/systemd/user/nbs-director@.service", mode: "644" },
  { source: "skills/director/nbs-director", target: "/usr/local/bin/nbs-director", mode: "755" },
];

/**
 * The VM's own Claude Code layer (IMG-R12, IMG-R15), root-owned, above the agent's user settings: no permission
 * prompts, and unattended: env-guard answers "deny" instead of "ask". AGC-D12: no permission rule but these (none):
 * the allow, ask and deny rules of the user's and the project's settings are ignored, so a project kit's deny list
 * (.env, secrets/) doesn't apply in a VM; hooks are another key and still run (env-guard).
 */
export const MANAGED_SETTINGS = `${JSON.stringify({ permissions: { defaultMode: "bypassPermissions" }, allowManagedPermissionRulesOnly: true, env: { AGENT_WORKFLOW_UNATTENDED: "1" } }, null, 2)}\n`;

/**
 * DSK-R5: size limits written into the image so no VM fills its disk with logs and caches. Docker (the Ubuntu
 * `docker.io` package, 29.x): the json-file driver rotates each container's log (10m x 3), and BuildKit's cache
 * garbage collection is capped at 5GB of used space (DSK-Q2): the bound while a task runs; between tasks the loop's
 * `docker builder prune` goes lower (DSK-D5, `skills/director/lib/disk.mjs`). Docker 28 and later read the older
 * `defaultKeepStorage` as a reserved floor, not a cap, so the cap is `defaultMaxUsedSpace`. dockerd does not reject
 * an unknown key inside `builder`, so the build can't count on a refusal to catch a wrong name.
 */
export const BUILD_CACHE_CAP = "5GB";
export const DOCKER_DAEMON_JSON = `${JSON.stringify({ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" }, builder: { gc: { enabled: true, defaultMaxUsedSpace: BUILD_CACHE_CAP } } }, null, 2)}\n`;
/** DSK-R5: the journal stays under 500M. No raw log the host pulls lives only in the journal (they are files under ~/.agent-workflow/logs). */
export const JOURNALD_CONF = "[Journal]\nSystemMaxUse=500M\n";
/** DSK-R5: only the known caches age (2 days), run by systemd-tmpfiles-clean.timer; never all of /tmp, where agents keep worktrees. */
export const TMPFILES_CONF = "# Known caches only (DSK-R5): never all of /tmp, agents keep worktrees there.\ne /tmp/pytest-of-* - - - 2d\ne /tmp/node-compile-cache - - - 2d\n";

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
 * @param {{arch: string, node: {version, sha256}, claudeCode: {version, sha256}, ccusage: {version}, mise: {version, sha256},
 *   codex: {version, sha256, helperSha256?}, uv: {version}, kitTree: string, gitIdentity: {name, email}, vmLayer?: Array<{target: string, mode: string, base64: string}>,
 *   generalReview?: {proofBase64: string} | null}} inputs
 *   kitTree: the kit tree's digest (AGC-R7); gitIdentity: the agents' commit identity (AGC-D10); vmLayer: VM_LAYER with
 *   each file's content (IMG-R14); generalReview: the sandbox's proof when the host asks for the general review (CUT-R8),
 *   which needs codex.helperSha256; without it the script says nothing of it
 */
export const guestBuildScript = ({ arch, node, claudeCode, ccusage, mise, codex, uv, kitTree, gitIdentity, vmLayer = [], generalReview = null }) => {
  const platform = nodePlatform(arch);
  const nodeFolder = nodeReleaseFolder(node.version, platform);
  const agentHome = `/home/${AGENT}`;
  const agentEnv = `runuser -u ${AGENT} -- env HOME=${agentHome} PATH=/opt/nbs/node/bin:${agentHome}/.local/bin:/usr/local/bin:/usr/bin:/bin`;
  const asAgent = (command) => `${agentEnv} bash -euo pipefail -c '${command}'`;
  const fail = (what) => `{ report "${FAILURE_MARKER} ${what}"; exit 1; }`;
  const writers = { apt: APT, agentEnv, asAgent, fail };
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
  # The host reads the status disk's first line: a check's own failure line must not be written over by the trap.
  case "$1" in ${FAILURE_MARKER}*) REPORTED=1 ;; esac
}
# Any exit, expected or not (set -e, set -u, a signal), reports and powers off: the host never waits for nothing.
finish() {
  code=$?
  if [ "$code" -ne 0 ] && [ -z "\${REPORTED:-}" ]; then report "${FAILURE_MARKER} exit $code line \${FAILED_LINE:-unknown}\$(if [ -s "\${STEP_LOG:-}" ]; then printf '\\n'; tail -n 30 "$STEP_LOG"; fi)"; fi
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
# AGC-R7: two tools under the names agents type (Ubuntu ships fd as fdfind, 7-Zip as 7zz).
command -v fd >/dev/null || ln -s /usr/bin/fdfind /usr/local/bin/fd
command -v 7z >/dev/null || ln -s /usr/bin/7zz /usr/local/bin/7z
printf '%s\\n' 'APT::Periodic::Update-Package-Lists "1";' 'APT::Periodic::Unattended-Upgrade "1";' > /etc/apt/apt.conf.d/20auto-upgrades
printf '%s\\n' 'Unattended-Upgrade::Automatic-Reboot "false";' > /etc/apt/apt.conf.d/52nbs-no-automatic-reboot
systemctl enable docker
# DSK-R5: size limits (Docker's logs and build cache, the journal, the known caches in /tmp). Docker restarts
# to read its file; a bad top-level key stops it from starting (the reason goes in the failure line).
install -d -m 755 /etc/docker /etc/systemd/journald.conf.d /etc/tmpfiles.d
printf '%s' '${Buffer.from(DOCKER_DAEMON_JSON, "utf8").toString("base64")}' | base64 -d > /etc/docker/daemon.json
printf '%s' '${Buffer.from(JOURNALD_CONF, "utf8").toString("base64")}' | base64 -d > /etc/systemd/journald.conf.d/nbs.conf
printf '%s' '${Buffer.from(TMPFILES_CONF, "utf8").toString("base64")}' | base64 -d > /etc/tmpfiles.d/nbs.conf
chmod 644 /etc/docker/daemon.json /etc/systemd/journald.conf.d/nbs.conf /etc/tmpfiles.d/nbs.conf
systemctl restart docker || ${fail("docker does not start with /etc/docker/daemon.json: $(journalctl -u docker -n 5 --no-pager -o cat | tr '\\n' ' ')")}
# What the daemon took, from a real container's settings (json-file is Docker's default, so docker info alone proves nothing).
tar -cf - --files-from /dev/null | docker import - nbs-probe >/dev/null || ${fail("docker import of the probe image failed")}
docker create --name nbs-probe nbs-probe /nbs-probe >/dev/null || ${fail("docker create of the probe container failed")}
[ "$(docker inspect -f '{{.HostConfig.LogConfig.Type}} {{index .HostConfig.LogConfig.Config "max-size"}} {{index .HostConfig.LogConfig.Config "max-file"}}' nbs-probe)" = "json-file 10m 3" ] || ${fail("the Docker daemon did not take the log limits (json-file 10m 3)")}
docker rm nbs-probe >/dev/null && docker rmi nbs-probe >/dev/null || ${fail("the probe container could not be removed")}
jq -e --arg cap '${BUILD_CACHE_CAP}' '.builder.gc.enabled == true and .builder.gc.defaultMaxUsedSpace == $cap' /etc/docker/daemon.json >/dev/null || ${fail("daemon.json lacks the build cache cap")}
# A real clean of this file's rules only (a parse error fails it); it runs before any download into /tmp.
systemd-tmpfiles --clean /etc/tmpfiles.d/nbs.conf >/dev/null || ${fail("the tmpfiles.d file is refused")}

# The agent's account: no password; sudo without a password (IMG-Q4): Docker already makes it root in its VM,
# and agents install APT packages with sudo. The VM and the host firewall are the boundary.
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
# Appended: a project's own Node (mise's shims, AGC-R11) comes first; the factory's answers everywhere else.
echo 'export PATH="$PATH:/opt/nbs/node/bin"' > /etc/profile.d/nbs-node.sh

# Claude Code, pinned and checked, installed for the agent; the installed version must be the pinned one.
${asAgent(`mkdir -p ~/.claude/downloads ~/.local/bin; curl -fsSL --retry 3 -o ~/.claude/downloads/claude-${claudeCode.version} ${claudeCodeUrl(claudeCode.version, platform)}; echo "${claudeCode.sha256[platform]}  $HOME/.claude/downloads/claude-${claudeCode.version}" | sha256sum --check --strict; chmod +x ~/.claude/downloads/claude-${claudeCode.version}; ~/.claude/downloads/claude-${claudeCode.version} install ${claudeCode.version}; ~/.local/bin/claude --version | grep -F ${claudeCode.version}; rm -rf ~/.claude/downloads`)}

# ccusage, pinned, in its own folder (no global npm install), without running package scripts.
${asAgent(`npm install --no-fund --no-audit --ignore-scripts --prefix ~/.local/share/nbs/ccusage ccusage@${ccusage.version}; ln -sfn ~/.local/share/nbs/ccusage/node_modules/.bin/ccusage ~/.local/bin/ccusage`)}

# A failed agent step (uv, Codex, the kit's install) reports the end of its output (STEP_LOG).
install -d -o ${AGENT} -g ${AGENT} ${agentHome}/.local ${agentHome}/.local/share ${agentHome}/.local/share/nbs
STEP_LOG=${agentHome}/.local/share/nbs/tools.log

# mise (AGC-R7), pinned and checked, for every account (root-owned); uv through it, for the agent, at its pin.
curl -fsSL --retry 3 -o /tmp/mise.tar.gz ${miseUrl(mise.version, platform)}
echo "${mise.sha256[platform]}  /tmp/mise.tar.gz" | sha256sum --check --strict
mkdir -p /tmp/mise
tar -xzf /tmp/mise.tar.gz -C /tmp/mise --no-same-owner
install -m 755 /tmp/mise/mise/bin/mise /usr/local/bin/mise
rm -rf /tmp/mise /tmp/mise.tar.gz
HOME=/root mise --version | grep -F ${mise.version}
${asAgent(`mise use --global uv@${uv.version} >> ~/.local/share/nbs/tools.log 2>&1`)}

# Codex (AGC-R7): the pinned release binary, checked, in the agent's own bin (never a global npm install).
${asAgent(`{ mkdir -p ~/.local/bin ~/.local/share/nbs; curl -fsSL --retry 3 -o ~/.local/share/nbs/codex.tar.gz ${codexUrl(codex.version, platform)}; echo "${codex.sha256[platform]}  $HOME/.local/share/nbs/codex.tar.gz" | sha256sum --check --strict; tar -xzf ~/.local/share/nbs/codex.tar.gz -C ~/.local/share/nbs; install -m 755 ~/.local/share/nbs/${codexAsset(platform)} ~/.local/bin/codex; rm -f ~/.local/share/nbs/codex.tar.gz ~/.local/share/nbs/${codexAsset(platform)}; ~/.local/bin/codex --version | grep -F ${codex.version}; } >> ~/.local/share/nbs/tools.log 2>&1`)}
${generalReview ? sandboxInstallLines(codex, platform, writers) : ""}
# The agents' tools on every login shell's PATH (AGC-R11).
printf '%s' '${Buffer.from(AGENT_PROFILE, "utf8").toString("base64")}' | base64 -d > /etc/profile.d/nbs-agent.sh
chmod 644 /etc/profile.d/nbs-agent.sh

# The factory's agent configuration (AGC-R7): the kit tree at the manifest's commit, kept root-owned and readable,
# installed as the agent with the VM profile (AGC-R6) for Claude Code and Codex; a second run must plan nothing.
install -d -m 755 ${KIT_DIR}
tar -xzf ${KIT_ARCHIVE} -C ${KIT_DIR} --no-same-owner
chown -R root:root ${KIT_DIR}
chmod -R u=rwX,go=rX ${KIT_DIR}
${asAgent(`node ${KIT_DIR}/install.mjs --tool claude --vm >> ~/.local/share/nbs/tools.log 2>&1`)}
${asAgent(`node ${KIT_DIR}/install.mjs --tool codex --vm >> ~/.local/share/nbs/tools.log 2>&1`)}
${agentEnv} node ${KIT_DIR}/install.mjs --tool claude --vm --dry-run | grep -qx 'Nothing to do.' || ${fail("install.mjs --tool claude --vm plans changes on a second run")}
${agentEnv} node ${KIT_DIR}/install.mjs --tool codex --vm --dry-run | grep -qx 'Nothing to do.' || ${fail("install.mjs --tool codex --vm plans changes on a second run")}
STEP_LOG=

# The agents' git identity (AGC-D10, IMG-Q9): written as a file (any name is safe), the agent's own.
printf '%s' '${Buffer.from(`[user]\n\tname = ${gitIdentity.name}\n\temail = ${gitIdentity.email}\n`, "utf8").toString("base64")}' | base64 -d > ${agentHome}/.gitconfig
chown ${AGENT}:${AGENT} ${agentHome}/.gitconfig
[ "$(runuser -u ${AGENT} -- env HOME=${agentHome} git config --global user.email)" = "${gitIdentity.email}" ] || ${fail("the agent's git identity is not set")}

# The factory's files (IMG-R14): from the repo, root-owned, after the kit's install.
${layerWrites.join("\n")}
# DIR-S2b: agent lingers, so its user units (the director's loop service) run from boot without a login.
install -d -m 755 /var/lib/systemd/linger
touch /var/lib/systemd/linger/${AGENT}

# The VM's own Claude Code layer (IMG-R12): no permission prompts; root-owned, above the agent's settings.
install -d -m 755 /etc/claude-code
printf '%s' '${MANAGED_SETTINGS.trim()}' > /etc/claude-code/managed-settings.json
chmod 644 /etc/claude-code/managed-settings.json

# IMG-R19: the agent's whole home trusted in its ~/.claude.json, as agent (only that key: no login, no identity), so
# no folder of a VM (a checkout, a scratch clone) stops an unattended Claude on the folder-trust prompt.
${asAgent(trustHomeCommand(agentHome))}

# The shared Python venv of the agent workflow, created here, never copied.
${asAgent("python3 -m venv ~/.agent-workflow/venv")}

# Proof the tools work, not just exist (IMG-R13): versions, no missing mise tool, no ask list.
${asAgent(`claude --version | grep -F ${claudeCode.version}; codex --version; mise --version; mise ls --missing >/dev/null; test -z "$(mise ls --missing)"; node -e "process.exit(require(process.argv[1]).permissions?.ask?.length ? 1 : 0)" ~/.claude/settings.json; mise ls > ~/.local/share/nbs/mise-tools.txt; sha256sum "$(mise which uv)" >> ~/.local/share/nbs/mise-tools.txt`)}

# The agent's docker finds buildx, so its builds use BuildKit (IMG-R13); its version goes in the proof line.
buildx=$(${asAgent("docker buildx version")} | cut -d' ' -f2) && [ -n "$buildx" ] || ${fail("the agent's docker has no buildx (package docker-buildx)")}
${generalReview ? sandboxProofLines(generalReview.proofBase64, writers) : ""}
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

# AGC-R11: the login shell finds every tool. AGC-R5: no effort level forced (it overrides every agent's own).
# AGC-R13: the pinned Claude Code offers the flags the director passes.
runuser -l ${AGENT} -c 'bash -ic "claude --version && codex --version && mise --version && uv --version | grep -F ${uv.version} && command -v fd && command -v 7z"'
! grep -q CLAUDE_CODE_EFFORT_LEVEL /etc/claude-code/managed-settings.json ${agentHome}/.claude/settings.json || ${fail("CLAUDE_CODE_EFFORT_LEVEL is set in the Claude settings")}
envs=$(runuser -l ${AGENT} -c 'bash -ic env')
! grep -q '^CLAUDE_CODE_EFFORT_LEVEL=' <<<"$envs" || ${fail("CLAUDE_CODE_EFFORT_LEVEL is set in the agent's login environment")}
help=$(runuser -l ${AGENT} -c 'bash -ic "claude --help"')
grep -q -e '--model' <<<"$help" || ${fail("the pinned Claude Code has no --model")}
grep -q -e '--effort' <<<"$help" || ${fail("the pinned Claude Code has no --effort")}

${layerChecks.length ? `# The factory's files are in place and usable (IMG-R14).\n${layerChecks.join("\n")}\n` : ""}
# No credential, no cache and no identity left behind (IMG-R7).
rm -rf ${agentHome}/.npm ${agentHome}/.cache /opt/nbs/build /etc/systemd/system/nbs-build.service
${APT} clean
rm -f /etc/ssh/ssh_host_*
rm -rf /var/log/journal/*
cloud-init clean --logs --machine-id

report "${SUCCESS_MARKER} node=${node.version} claude-code=${claudeCode.version} ccusage=${ccusage.version} mise=${mise.version} codex=${codex.version} uv=${uv.version} kit=${kitTree} docker-buildx=$buildx${generalReview ? " bubblewrap=$(bwrap --version | cut -d' ' -f2)" : ""} env-guard-unattended=$(cat ${agentHome}/.local/share/nbs/env-guard-unattended.txt)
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
 * script, its unit and the kit's archive, then queues the unit to start after cloud-init.
 * @param {string} script from guestBuildScript
 * @param {string} kitArchiveBase64 the kit tree (kit/agent-setup at the manifest's commit) as a .tar.gz, base64-encoded (AGC-R7)
 */
export const buildUserData = (script, kitArchiveBase64) => `#cloud-config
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
  - path: ${KIT_ARCHIVE}
    permissions: "0600"
    encoding: b64
    content: ${kitArchiveBase64}
runcmd:
  - [systemctl, daemon-reload]
  - [systemctl, start, --no-block, nbs-build.service]
`;

/** The cloud-init meta-data: a fixed instance ID for the one-off build. */
export const buildMetaData = (stamp) => `instance-id: ${buildVmName(stamp)}\nlocal-hostname: nbs-build\n`;
