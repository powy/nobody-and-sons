#!/bin/bash
# Base image build (docs/specs/IMG-base-image.md). Runs once, as root, in a throwaway build VM,
# after cloud-init has finished (nbs-build.service), so cleaning cloud-init's state is final.
set -euo pipefail
STATUS_DISK=/dev/disk/by-id/virtio-nbs-status
report() {
  echo "$*" > /dev/ttyS0 || true
  if [ -b "$STATUS_DISK" ]; then printf '%s\n' "$*" | dd of="$STATUS_DISK" conv=notrunc status=none || true; fi
  sync
  # The host reads the status disk's first line: a check's own failure line must not be written over by the trap.
  case "$1" in NBS-BUILD-FAILED*) REPORTED=1 ;; esac
}
# Any exit, expected or not (set -e, set -u, a signal), reports and powers off: the host never waits for nothing.
finish() {
  code=$?
  if [ "$code" -ne 0 ] && [ -z "${REPORTED:-}" ]; then report "NBS-BUILD-FAILED exit $code line ${FAILED_LINE:-unknown}$(if [ -s "${STEP_LOG:-}" ]; then printf '\n'; tail -n 30 "$STEP_LOG"; fi)"; fi
  systemctl poweroff --no-block
}
trap 'FAILED_LINE=$LINENO' ERR
trap finish EXIT
export DEBIAN_FRONTEND=noninteractive

udevadm settle
[ -b "$STATUS_DISK" ]

# Packages, and security updates applied automatically, without automatic reboot.
systemctl stop apt-daily.timer apt-daily-upgrade.timer unattended-upgrades.service || true
apt-get -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold update
apt-get -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -y upgrade
apt-get -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold install -y git rsync curl ca-certificates jq zstd python3-venv docker.io docker-buildx docker-compose-v2 unattended-upgrades tmux ripgrep fd-find wget zip unzip 7zip tree shellcheck shfmt entr lsof dnsutils openssh-client
# AGC-R7: two tools under the names agents type (Ubuntu ships fd as fdfind, 7-Zip as 7zz).
command -v fd >/dev/null || ln -s /usr/bin/fdfind /usr/local/bin/fd
command -v 7z >/dev/null || ln -s /usr/bin/7zz /usr/local/bin/7z
printf '%s\n' 'APT::Periodic::Update-Package-Lists "1";' 'APT::Periodic::Unattended-Upgrade "1";' > /etc/apt/apt.conf.d/20auto-upgrades
printf '%s\n' 'Unattended-Upgrade::Automatic-Reboot "false";' > /etc/apt/apt.conf.d/52nbs-no-automatic-reboot
systemctl enable docker
# DSK-R5: size limits (Docker's logs and build cache, the journal, the known caches in /tmp). Docker restarts
# to read its file; a bad top-level key stops it from starting (the reason goes in the failure line).
install -d -m 755 /etc/docker /etc/systemd/journald.conf.d /etc/tmpfiles.d
printf '%s' 'ewogICJsb2ctZHJpdmVyIjogImpzb24tZmlsZSIsCiAgImxvZy1vcHRzIjogewogICAgIm1heC1zaXplIjogIjEwbSIsCiAgICAibWF4LWZpbGUiOiAiMyIKICB9LAogICJidWlsZGVyIjogewogICAgImdjIjogewogICAgICAiZW5hYmxlZCI6IHRydWUsCiAgICAgICJkZWZhdWx0TWF4VXNlZFNwYWNlIjogIjVHQiIKICAgIH0KICB9Cn0K' | base64 -d > /etc/docker/daemon.json
printf '%s' 'W0pvdXJuYWxdClN5c3RlbU1heFVzZT01MDBNCg==' | base64 -d > /etc/systemd/journald.conf.d/nbs.conf
printf '%s' 'IyBLbm93biBjYWNoZXMgb25seSAoRFNLLVI1KTogbmV2ZXIgYWxsIG9mIC90bXAsIGFnZW50cyBrZWVwIHdvcmt0cmVlcyB0aGVyZS4KZSAvdG1wL3B5dGVzdC1vZi0qIC0gLSAtIDJkCmUgL3RtcC9ub2RlLWNvbXBpbGUtY2FjaGUgLSAtIC0gMmQK' | base64 -d > /etc/tmpfiles.d/nbs.conf
chmod 644 /etc/docker/daemon.json /etc/systemd/journald.conf.d/nbs.conf /etc/tmpfiles.d/nbs.conf
systemctl restart docker || { report "NBS-BUILD-FAILED docker does not start with /etc/docker/daemon.json: $(journalctl -u docker -n 5 --no-pager -o cat | tr '\n' ' ')"; exit 1; }
# What the daemon took, from a real container's settings (json-file is Docker's default, so docker info alone proves nothing).
tar -cf - --files-from /dev/null | docker import - nbs-probe >/dev/null || { report "NBS-BUILD-FAILED docker import of the probe image failed"; exit 1; }
docker create --name nbs-probe nbs-probe /nbs-probe >/dev/null || { report "NBS-BUILD-FAILED docker create of the probe container failed"; exit 1; }
[ "$(docker inspect -f '{{.HostConfig.LogConfig.Type}} {{index .HostConfig.LogConfig.Config "max-size"}} {{index .HostConfig.LogConfig.Config "max-file"}}' nbs-probe)" = "json-file 10m 3" ] || { report "NBS-BUILD-FAILED the Docker daemon did not take the log limits (json-file 10m 3)"; exit 1; }
docker rm nbs-probe >/dev/null && docker rmi nbs-probe >/dev/null || { report "NBS-BUILD-FAILED the probe container could not be removed"; exit 1; }
jq -e --arg cap '5GB' '.builder.gc.enabled == true and .builder.gc.defaultMaxUsedSpace == $cap' /etc/docker/daemon.json >/dev/null || { report "NBS-BUILD-FAILED daemon.json lacks the build cache cap"; exit 1; }
# A real clean of this file's rules only (a parse error fails it); it runs before any download into /tmp.
systemd-tmpfiles --clean /etc/tmpfiles.d/nbs.conf >/dev/null || { report "NBS-BUILD-FAILED the tmpfiles.d file is refused"; exit 1; }

# The agent's account: no password; sudo without a password (IMG-Q4): Docker already makes it root in its VM,
# and agents install APT packages with sudo. The VM and the host firewall are the boundary.
useradd --create-home --shell /bin/bash --groups docker agent
passwd --lock agent
printf '%s\n' 'agent ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/90-nbs-agent
chmod 440 /etc/sudoers.d/90-nbs-agent
visudo -cf /etc/sudoers.d/90-nbs-agent

# The factory's Node (ADR-0004), on every login shell's PATH.
mkdir -p /opt/nbs
curl -fsSL --retry 3 -o /tmp/node.tar.xz https://nodejs.org/dist/v24.23.0/node-v24.23.0-linux-x64.tar.xz
echo "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  /tmp/node.tar.xz" | sha256sum --check --strict
tar -xJf /tmp/node.tar.xz -C /opt/nbs --no-same-owner
ln -sfn node-v24.23.0-linux-x64 /opt/nbs/node
rm -f /tmp/node.tar.xz
# Appended: a project's own Node (mise's shims, AGC-R11) comes first; the factory's answers everywhere else.
echo 'export PATH="$PATH:/opt/nbs/node/bin"' > /etc/profile.d/nbs-node.sh

# Claude Code, pinned and checked, installed for the agent; the installed version must be the pinned one.
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'mkdir -p ~/.claude/downloads ~/.local/bin; curl -fsSL --retry 3 -o ~/.claude/downloads/claude-2.1.330 https://downloads.claude.ai/claude-code-releases/2.1.330/linux-x64/claude; echo "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb  $HOME/.claude/downloads/claude-2.1.330" | sha256sum --check --strict; chmod +x ~/.claude/downloads/claude-2.1.330; ~/.claude/downloads/claude-2.1.330 install 2.1.330; ~/.local/bin/claude --version | grep -F 2.1.330; rm -rf ~/.claude/downloads'

# ccusage, pinned, in its own folder (no global npm install), without running package scripts.
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'npm install --no-fund --no-audit --ignore-scripts --prefix ~/.local/share/nbs/ccusage ccusage@20.1.2; ln -sfn ~/.local/share/nbs/ccusage/node_modules/.bin/ccusage ~/.local/bin/ccusage'

# A failed agent step (uv, Codex, the kit's install) reports the end of its output (STEP_LOG).
install -d -o agent -g agent /home/agent/.local /home/agent/.local/share /home/agent/.local/share/nbs
STEP_LOG=/home/agent/.local/share/nbs/tools.log

# mise (AGC-R7), pinned and checked, for every account (root-owned); uv through it, for the agent, at its pin.
curl -fsSL --retry 3 -o /tmp/mise.tar.gz https://github.com/jdx/mise/releases/download/v2026.12.5/mise-v2026.12.5-linux-x64.tar.gz
echo "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff  /tmp/mise.tar.gz" | sha256sum --check --strict
mkdir -p /tmp/mise
tar -xzf /tmp/mise.tar.gz -C /tmp/mise --no-same-owner
install -m 755 /tmp/mise/mise/bin/mise /usr/local/bin/mise
rm -rf /tmp/mise /tmp/mise.tar.gz
HOME=/root mise --version | grep -F 2026.12.5
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'mise use --global uv@0.13.13 >> ~/.local/share/nbs/tools.log 2>&1'

# Codex (AGC-R7): the pinned release binary, checked, in the agent's own bin (never a global npm install).
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c '{ mkdir -p ~/.local/bin ~/.local/share/nbs; curl -fsSL --retry 3 -o ~/.local/share/nbs/codex.tar.gz https://github.com/openai/codex/releases/download/rust-v0.174.0/codex-x86_64-unknown-linux-musl.tar.gz; echo "1111111111111111111111111111111111111111111111111111111111111111  $HOME/.local/share/nbs/codex.tar.gz" | sha256sum --check --strict; tar -xzf ~/.local/share/nbs/codex.tar.gz -C ~/.local/share/nbs; install -m 755 ~/.local/share/nbs/codex-x86_64-unknown-linux-musl ~/.local/bin/codex; rm -f ~/.local/share/nbs/codex.tar.gz ~/.local/share/nbs/codex-x86_64-unknown-linux-musl; ~/.local/bin/codex --version | grep -F 0.174.0; } >> ~/.local/share/nbs/tools.log 2>&1'

# The agents' tools on every login shell's PATH (AGC-R11).
printf '%s' 'IyBUaGUgYWdlbnRzJyB0b29scyBvbiBldmVyeSBsb2dpbiBzaGVsbCdzIFBBVEggKEFHQy1SMTEpOiB0aGVpciBvd24gYmluLCBhbmQgbWlzZSdzIHNoaW1zLgpleHBvcnQgUEFUSD0iJEhPTUUvLmxvY2FsL2JpbjokUEFUSCIKaWYgY29tbWFuZCAtdiBtaXNlID4vZGV2L251bGwgMj4mMTsgdGhlbiBldmFsICIkKG1pc2UgYWN0aXZhdGUgYmFzaCAtLXNoaW1zKSI7IGZpCg==' | base64 -d > /etc/profile.d/nbs-agent.sh
chmod 644 /etc/profile.d/nbs-agent.sh

# The factory's agent configuration (AGC-R7): the kit tree at the manifest's commit, kept root-owned and readable,
# installed as the agent with the VM profile (AGC-R6) for Claude Code and Codex; a second run must plan nothing.
install -d -m 755 /opt/nbs/kit
tar -xzf /opt/nbs/build/kit.tar.gz -C /opt/nbs/kit --no-same-owner
chown -R root:root /opt/nbs/kit
chmod -R u=rwX,go=rX /opt/nbs/kit
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'node /opt/nbs/kit/install.mjs --tool claude --vm >> ~/.local/share/nbs/tools.log 2>&1'
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'node /opt/nbs/kit/install.mjs --tool codex --vm >> ~/.local/share/nbs/tools.log 2>&1'
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin node /opt/nbs/kit/install.mjs --tool claude --vm --dry-run | grep -qx 'Nothing to do.' || { report "NBS-BUILD-FAILED install.mjs --tool claude --vm plans changes on a second run"; exit 1; }
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin node /opt/nbs/kit/install.mjs --tool codex --vm --dry-run | grep -qx 'Nothing to do.' || { report "NBS-BUILD-FAILED install.mjs --tool codex --vm plans changes on a second run"; exit 1; }
STEP_LOG=

# The agents' git identity (AGC-D10, IMG-Q9): written as a file (any name is safe), the agent's own.
printf '%s' 'W3VzZXJdCgluYW1lID0gQWRhIE8nTG92ZWxhY2UKCWVtYWlsID0gYWRhQHVzZXJzLm5vcmVwbHkuZ2l0aHViLmNvbQo=' | base64 -d > /home/agent/.gitconfig
chown agent:agent /home/agent/.gitconfig
[ "$(runuser -u agent -- env HOME=/home/agent git config --global user.email)" = "ada@users.noreply.github.com" ] || { report "NBS-BUILD-FAILED the agent's git identity is not set"; exit 1; }

# The factory's files (IMG-R14): from the repo, root-owned, after the kit's install.

# DIR-S2b: agent lingers, so its user units (the director's loop service) run from boot without a login.
install -d -m 755 /var/lib/systemd/linger
touch /var/lib/systemd/linger/agent

# The VM's own Claude Code layer (IMG-R12): no permission prompts; root-owned, above the agent's settings.
install -d -m 755 /etc/claude-code
printf '%s' '{
  "permissions": {
    "defaultMode": "bypassPermissions"
  },
  "allowManagedPermissionRulesOnly": true,
  "env": {
    "AGENT_WORKFLOW_UNATTENDED": "1"
  }
}' > /etc/claude-code/managed-settings.json
chmod 644 /etc/claude-code/managed-settings.json

# IMG-R19: the agent's whole home trusted in its ~/.claude.json, as agent (only that key: no login, no identity), so
# no folder of a VM (a checkout, a scratch clone) stops an unattended Claude on the folder-trust prompt.
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'printf %s Y29uc3QgZnMgPSByZXF1aXJlKCJmcyIpOwpjb25zdCBmYXVsdCA9IChraW5kLCB0ZXh0KSA9PiBPYmplY3QuYXNzaWduKG5ldyBFcnJvcih0ZXh0KSwgeyBraW5kIH0pOwpjb25zdCBpc09iamVjdCA9ICh2YWx1ZSkgPT4gQm9vbGVhbih2YWx1ZSkgJiYgdHlwZW9mIHZhbHVlID09PSAib2JqZWN0IiAmJiAhQXJyYXkuaXNBcnJheSh2YWx1ZSk7CmNvbnN0IGlkZW50aXR5ID0gKHBhdGgpID0+IHsKICB0cnkgewogICAgY29uc3Qgc3RhdCA9IGZzLmxzdGF0U3luYyhwYXRoKTsKICAgIHJldHVybiBbc3RhdC5pbm8sIHN0YXQuc2l6ZSwgc3RhdC5tdGltZU1zXS5qb2luKCI6Iik7CiAgfSBjYXRjaCAoZXJyb3IpIHsKICAgIGlmIChlcnJvci5jb2RlID09PSAiRU5PRU5UIikgcmV0dXJuICIiOwogICAgdGhyb3cgZXJyb3I7CiAgfQp9Owpjb25zdCBbcGF0aCwgLi4uZm9sZGVyc10gPSBwcm9jZXNzLmFyZ3Yuc2xpY2UoMik7CmNvbnN0IHJlYWRTdGF0ZSA9ICgpID0+IHsKICBsZXQgdGV4dDsKICB0cnkgewogICAgaWYgKCFmcy5sc3RhdFN5bmMocGF0aCkuaXNGaWxlKCkpIHRocm93IGZhdWx0KCJsaW5rIiwgcGF0aCArICIgaXMgbm90IGEgcGxhaW4gZmlsZSAoYSBsaW5rPyk6IG5ldmVyIHdyaXR0ZW4gdGhyb3VnaCIpOwogICAgdGV4dCA9IGZzLnJlYWRGaWxlU3luYyhwYXRoLCAidXRmOCIpOwogIH0gY2F0Y2ggKGVycm9yKSB7CiAgICBpZiAoZXJyb3IuY29kZSA9PT0gIkVOT0VOVCIpIHJldHVybiBudWxsOwogICAgdGhyb3cgZXJyb3Iua2luZCA/IGVycm9yIDogZmF1bHQoInJlYWQiLCBwYXRoICsgIjogIiArIGVycm9yLm1lc3NhZ2UpOwogIH0KICBsZXQgc3RhdGU7CiAgdHJ5IHsKICAgIHN0YXRlID0gSlNPTi5wYXJzZSh0ZXh0KTsKICB9IGNhdGNoIChlcnJvcikgewogICAgdGhyb3cgZmF1bHQoImpzb24iLCBwYXRoICsgIiBpcyBub3QgSlNPTjogIiArIGVycm9yLm1lc3NhZ2UpOwogIH0KICBpZiAoIWlzT2JqZWN0KHN0YXRlKSkgdGhyb3cgZmF1bHQoImpzb24iLCBwYXRoICsgIiBpcyBub3QgYSBKU09OIG9iamVjdCIpOwogIC8vIEFueXRoaW5nIGJ1dCBvYmplY3RzIHdoZXJlIHRoZSBmb2xkZXJzJyBlbnRyaWVzIGdvIHdvdWxkIGJlIG1hbmdsZWQgYnkgYSByZXdyaXRlOiBmaXhlZCBieSBoYW5kIGluc3RlYWQuCiAgaWYgKHN0YXRlLnByb2plY3RzICE9IG51bGwgJiYgIWlzT2JqZWN0KHN0YXRlLnByb2plY3RzKSkgdGhyb3cgZmF1bHQoInByb2plY3RzIiwgcGF0aCArICI6IHByb2plY3RzIGlzIG5vdCBhbiBvYmplY3QiKTsKICBjb25zdCBvZGQgPSBmb2xkZXJzLmZpbmQoKGZvbGRlcikgPT4gc3RhdGUucHJvamVjdHM/Lltmb2xkZXJdICE9IG51bGwgJiYgIWlzT2JqZWN0KHN0YXRlLnByb2plY3RzW2ZvbGRlcl0pKTsKICBpZiAob2RkKSB0aHJvdyBmYXVsdCgiZW50cnkiLCBwYXRoICsgIjogdGhlIGVudHJ5IG9mICIgKyBvZGQgKyAiIGlzIG5vdCBhbiBvYmplY3QiKTsKICByZXR1cm4gc3RhdGU7Cn07CmNvbnN0IHRydXN0c0ZvbGRlcnMgPSAoc3RhdGUsIGZvbGRlcnMpID0+IGZvbGRlcnMuZXZlcnkoKGZvbGRlcikgPT4gc3RhdGU/LnByb2plY3RzPy5bZm9sZGVyXT8uaGFzVHJ1c3REaWFsb2dBY2NlcHRlZCA9PT0gdHJ1ZSk7CmNvbnN0IHdpdGhUcnVzdGVkRm9sZGVycyA9IChzdGF0ZSwgZm9sZGVycykgPT4gKHsKICAuLi5zdGF0ZSwKICBwcm9qZWN0czogewogICAgLi4uc3RhdGUucHJvamVjdHMsCiAgICAuLi5PYmplY3QuZnJvbUVudHJpZXMoZm9sZGVycy5tYXAoKGZvbGRlcikgPT4gW2ZvbGRlciwgeyAuLi5zdGF0ZS5wcm9qZWN0cz8uW2ZvbGRlcl0sIGhhc1RydXN0RGlhbG9nQWNjZXB0ZWQ6IHRydWUgfV0pKSwKICB9LAp9KTsKY29uc3QgZmFpbCA9ICh0ZXh0KSA9PiB7CiAgY29uc29sZS5lcnJvcih0ZXh0KTsKICBwcm9jZXNzLmV4aXQoMSk7Cn07CmNvbnN0IGJlZm9yZSA9IGlkZW50aXR5KHBhdGgpOwpsZXQgc3RhdGU7CnRyeSB7CiAgc3RhdGUgPSByZWFkU3RhdGUoKSA/PyB7fTsKfSBjYXRjaCAoZXJyb3IpIHsKICBmYWlsKCJjYW4ndCB1c2UgIiArIGVycm9yLm1lc3NhZ2UucmVwbGFjZShwYXRoICsgIjogIiwgcGF0aCArICIgKCIpICsgKGVycm9yLm1lc3NhZ2Uuc3RhcnRzV2l0aChwYXRoICsgIjogIikgPyAiKSIgOiAiIikgKyAiOiBmaXggaXQgYnkgaGFuZCIpOwp9CmlmICh0cnVzdHNGb2xkZXJzKHN0YXRlLCBmb2xkZXJzKSkgcHJvY2Vzcy5leGl0KDApOwpjb25zdCBtb2RlID0gYmVmb3JlID8gZnMubHN0YXRTeW5jKHBhdGgpLm1vZGUgJiAwbzc3NyA6IDBvNjAwOwpjb25zdCB0ZW1wb3JhcnkgPSBwYXRoICsgIi5uYnMtdG1wIjsKZnMucm1TeW5jKHRlbXBvcmFyeSwgeyBmb3JjZTogdHJ1ZSB9KTsKY29uc3QgZmQgPSBmcy5vcGVuU3luYyh0ZW1wb3JhcnksICJ3eCIsIG1vZGUpOwpmcy53cml0ZVN5bmMoZmQsIEpTT04uc3RyaW5naWZ5KHdpdGhUcnVzdGVkRm9sZGVycyhzdGF0ZSwgZm9sZGVycyksIG51bGwsIDIpICsgIlxuIik7CmZzLmZzeW5jU3luYyhmZCk7CmZzLmNsb3NlU3luYyhmZCk7CmZzLmNobW9kU3luYyh0ZW1wb3JhcnksIG1vZGUpOwppZiAoaWRlbnRpdHkocGF0aCkgIT09IGJlZm9yZSkgewogIGZzLnJtU3luYyh0ZW1wb3JhcnksIHsgZm9yY2U6IHRydWUgfSk7CiAgZmFpbChwYXRoICsgIiBjaGFuZ2VkIHdoaWxlIGl0IHdhcyBiZWluZyB3cml0dGVuIChhIHJ1bm5pbmcgY2xhdWRlPyk6IGxlZnQgYXMgaXQgaXM7IHJ1biBwcm92aXNpb24tdm0gYWdhaW4iKTsKfQpmcy5yZW5hbWVTeW5jKHRlbXBvcmFyeSwgcGF0aCk7Cg== | base64 -d | /opt/nbs/node/bin/node - /home/agent/.claude.json /home/agent'

# The shared Python venv of the agent workflow, created here, never copied.
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'python3 -m venv ~/.agent-workflow/venv'

# Proof the tools work, not just exist (IMG-R13): versions, no missing mise tool, no ask list.
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'claude --version | grep -F 2.1.330; codex --version; mise --version; mise ls --missing >/dev/null; test -z "$(mise ls --missing)"; node -e "process.exit(require(process.argv[1]).permissions?.ask?.length ? 1 : 0)" ~/.claude/settings.json; mise ls > ~/.local/share/nbs/mise-tools.txt; sha256sum "$(mise which uv)" >> ~/.local/share/nbs/mise-tools.txt'

# The agent's docker finds buildx, so its builds use BuildKit (IMG-R13); its version goes in the proof line.
buildx=$(runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'docker buildx version' | cut -d' ' -f2) && [ -n "$buildx" ] || { report "NBS-BUILD-FAILED the agent's docker has no buildx (package docker-buildx)"; exit 1; }

# The factory's Claude settings (IMG-R15): the managed file as written, no read restriction; env-guard's answer,
# unattended, reported (IMG-D5: not a failure).
cmp -s /etc/claude-code/managed-settings.json <(printf '%s' '{
  "permissions": {
    "defaultMode": "bypassPermissions"
  },
  "allowManagedPermissionRulesOnly": true,
  "env": {
    "AGENT_WORKFLOW_UNATTENDED": "1"
  }
}')
! grep -q blockReadsOutsideWorkingDirectories /home/agent/.claude/settings.json || { report "NBS-BUILD-FAILED the read restriction is still in /home/agent/.claude/settings.json"; exit 1; }
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'printf %s Y29uc3QgeyBzcGF3blN5bmMgfSA9IHJlcXVpcmUoImNoaWxkX3Byb2Nlc3MiKTsKY29uc3QgZnMgPSByZXF1aXJlKCJmcyIpOwpjb25zdCBvcyA9IHJlcXVpcmUoIm9zIik7CmNvbnN0IGd1YXJkID0gb3MuaG9tZWRpcigpICsgIi8uYWdlbnQtd29ya2Zsb3cvYmluL2Vudi1ndWFyZC5tanMiOwpjb25zdCBzYXkgPSAod29yZCkgPT4geyBjb25zb2xlLmxvZyh3b3JkKTsgcHJvY2Vzcy5leGl0KDApOyB9OwppZiAoIWZzLmV4aXN0c1N5bmMoZ3VhcmQpKSBzYXkoIm1pc3NpbmciKTsKY29uc3QgaW5wdXQgPSBKU09OLnN0cmluZ2lmeSh7IHRvb2xfbmFtZTogIkJhc2giLCB0b29sX2lucHV0OiB7IGNvbW1hbmQ6ICJucG0gY29uZmlnIHNldCByZWdpc3RyeSBodHRwczovL3JlZ2lzdHJ5LmludmFsaWQiIH0sIGN3ZDogb3MuaG9tZWRpcigpIH0pOwpjb25zdCByZXN1bHQgPSBzcGF3blN5bmMocHJvY2Vzcy5leGVjUGF0aCwgW2d1YXJkLCAiLS10b29sIiwgImNsYXVkZSJdLCB7IGlucHV0LCBlbmNvZGluZzogInV0ZjgiLCB0aW1lb3V0OiAyMDAwMCwgZW52OiB7IC4uLnByb2Nlc3MuZW52LCBBR0VOVF9XT1JLRkxPV19VTkFUVEVOREVEOiAiMSIgfSB9KTsKaWYgKHJlc3VsdC5zdGF0dXMgIT09IDApIHNheSgiZXJyb3IiKTsKaWYgKCFyZXN1bHQuc3Rkb3V0LnRyaW0oKSkgc2F5KCJhbGxvdyIpOwp0cnkgewogIGNvbnN0IGRlY2lzaW9uID0gSlNPTi5wYXJzZShyZXN1bHQuc3Rkb3V0KS5ob29rU3BlY2lmaWNPdXRwdXQ/LnBlcm1pc3Npb25EZWNpc2lvbjsKICBzYXkoWyJkZW55IiwgImFzayIsICJhbGxvdyJdLmluY2x1ZGVzKGRlY2lzaW9uKSA/IGRlY2lzaW9uIDogImVycm9yIik7Cn0gY2F0Y2ggewogIHNheSgiZXJyb3IiKTsKfQo= | base64 -d | /opt/nbs/node/bin/node - > ~/.local/share/nbs/env-guard-unattended.txt'
# No Claude identity in the image (IMG-R7): claude install writes one, which every VM made from the image would share.
runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'printf %s Y29uc3QgZnMgPSByZXF1aXJlKCJmcyIpOwpjb25zdCBmYXVsdCA9IChraW5kLCB0ZXh0KSA9PiBPYmplY3QuYXNzaWduKG5ldyBFcnJvcih0ZXh0KSwgeyBraW5kIH0pOwpjb25zdCBpc09iamVjdCA9ICh2YWx1ZSkgPT4gQm9vbGVhbih2YWx1ZSkgJiYgdHlwZW9mIHZhbHVlID09PSAib2JqZWN0IiAmJiAhQXJyYXkuaXNBcnJheSh2YWx1ZSk7CmNvbnN0IGlkZW50aXR5ID0gKHBhdGgpID0+IHsKICB0cnkgewogICAgY29uc3Qgc3RhdCA9IGZzLmxzdGF0U3luYyhwYXRoKTsKICAgIHJldHVybiBbc3RhdC5pbm8sIHN0YXQuc2l6ZSwgc3RhdC5tdGltZU1zXS5qb2luKCI6Iik7CiAgfSBjYXRjaCAoZXJyb3IpIHsKICAgIGlmIChlcnJvci5jb2RlID09PSAiRU5PRU5UIikgcmV0dXJuICIiOwogICAgdGhyb3cgZXJyb3I7CiAgfQp9Owpjb25zdCBbcGF0aCwgLi4uZm9sZGVyc10gPSBwcm9jZXNzLmFyZ3Yuc2xpY2UoMik7CmNvbnN0IHJlYWRTdGF0ZSA9ICgpID0+IHsKICBsZXQgdGV4dDsKICB0cnkgewogICAgaWYgKCFmcy5sc3RhdFN5bmMocGF0aCkuaXNGaWxlKCkpIHRocm93IGZhdWx0KCJsaW5rIiwgcGF0aCArICIgaXMgbm90IGEgcGxhaW4gZmlsZSAoYSBsaW5rPyk6IG5ldmVyIHdyaXR0ZW4gdGhyb3VnaCIpOwogICAgdGV4dCA9IGZzLnJlYWRGaWxlU3luYyhwYXRoLCAidXRmOCIpOwogIH0gY2F0Y2ggKGVycm9yKSB7CiAgICBpZiAoZXJyb3IuY29kZSA9PT0gIkVOT0VOVCIpIHJldHVybiBudWxsOwogICAgdGhyb3cgZXJyb3Iua2luZCA/IGVycm9yIDogZmF1bHQoInJlYWQiLCBwYXRoICsgIjogIiArIGVycm9yLm1lc3NhZ2UpOwogIH0KICBsZXQgc3RhdGU7CiAgdHJ5IHsKICAgIHN0YXRlID0gSlNPTi5wYXJzZSh0ZXh0KTsKICB9IGNhdGNoIChlcnJvcikgewogICAgdGhyb3cgZmF1bHQoImpzb24iLCBwYXRoICsgIiBpcyBub3QgSlNPTjogIiArIGVycm9yLm1lc3NhZ2UpOwogIH0KICBpZiAoIWlzT2JqZWN0KHN0YXRlKSkgdGhyb3cgZmF1bHQoImpzb24iLCBwYXRoICsgIiBpcyBub3QgYSBKU09OIG9iamVjdCIpOwogIC8vIEFueXRoaW5nIGJ1dCBvYmplY3RzIHdoZXJlIHRoZSBmb2xkZXJzJyBlbnRyaWVzIGdvIHdvdWxkIGJlIG1hbmdsZWQgYnkgYSByZXdyaXRlOiBmaXhlZCBieSBoYW5kIGluc3RlYWQuCiAgaWYgKHN0YXRlLnByb2plY3RzICE9IG51bGwgJiYgIWlzT2JqZWN0KHN0YXRlLnByb2plY3RzKSkgdGhyb3cgZmF1bHQoInByb2plY3RzIiwgcGF0aCArICI6IHByb2plY3RzIGlzIG5vdCBhbiBvYmplY3QiKTsKICBjb25zdCBvZGQgPSBmb2xkZXJzLmZpbmQoKGZvbGRlcikgPT4gc3RhdGUucHJvamVjdHM/Lltmb2xkZXJdICE9IG51bGwgJiYgIWlzT2JqZWN0KHN0YXRlLnByb2plY3RzW2ZvbGRlcl0pKTsKICBpZiAob2RkKSB0aHJvdyBmYXVsdCgiZW50cnkiLCBwYXRoICsgIjogdGhlIGVudHJ5IG9mICIgKyBvZGQgKyAiIGlzIG5vdCBhbiBvYmplY3QiKTsKICByZXR1cm4gc3RhdGU7Cn07CmNvbnN0IHRydXN0c0ZvbGRlcnMgPSAoc3RhdGUsIGZvbGRlcnMpID0+IGZvbGRlcnMuZXZlcnkoKGZvbGRlcikgPT4gc3RhdGU/LnByb2plY3RzPy5bZm9sZGVyXT8uaGFzVHJ1c3REaWFsb2dBY2NlcHRlZCA9PT0gdHJ1ZSk7CmNvbnN0IElERU5USVRZX0tFWVMgPSBbInVzZXJJRCIsIm1hY2hpbmVJRCJdOwpjb25zdCB3aXRob3V0SWRlbnRpdHkgPSAoc3RhdGUpID0+IE9iamVjdC5mcm9tRW50cmllcyhPYmplY3QuZW50cmllcyhzdGF0ZSkuZmlsdGVyKChba2V5XSkgPT4gIUlERU5USVRZX0tFWVMuaW5jbHVkZXMoa2V5KSkpOwpjb25zdCBzdGF0ZSA9IHJlYWRTdGF0ZSgpOwppZiAoc3RhdGUgJiYgSURFTlRJVFlfS0VZUy5zb21lKChrZXkpID0+IGtleSBpbiBzdGF0ZSkpIHsKICBjb25zdCB0ZW1wb3JhcnkgPSBwYXRoICsgIi5uYnMtdG1wIjsKICBmcy5ybVN5bmModGVtcG9yYXJ5LCB7IGZvcmNlOiB0cnVlIH0pOwogIGNvbnN0IGZkID0gZnMub3BlblN5bmModGVtcG9yYXJ5LCAid3giLCAwbzYwMCk7CiAgZnMud3JpdGVTeW5jKGZkLCBKU09OLnN0cmluZ2lmeSh3aXRob3V0SWRlbnRpdHkoc3RhdGUpLCBudWxsLCAyKSArICJcbiIpOwogIGZzLmZzeW5jU3luYyhmZCk7CiAgZnMuY2xvc2VTeW5jKGZkKTsKICBmcy5yZW5hbWVTeW5jKHRlbXBvcmFyeSwgcGF0aCk7Cn0K | base64 -d | /opt/nbs/node/bin/node - /home/agent/.claude.json /home/agent; chmod 600 ~/.claude.json'
trust=$(runuser -u agent -- env HOME=/home/agent PATH=/opt/nbs/node/bin:/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin bash -euo pipefail -c 'printf %s Y29uc3QgZnMgPSByZXF1aXJlKCJmcyIpOwpjb25zdCBmYXVsdCA9IChraW5kLCB0ZXh0KSA9PiBPYmplY3QuYXNzaWduKG5ldyBFcnJvcih0ZXh0KSwgeyBraW5kIH0pOwpjb25zdCBpc09iamVjdCA9ICh2YWx1ZSkgPT4gQm9vbGVhbih2YWx1ZSkgJiYgdHlwZW9mIHZhbHVlID09PSAib2JqZWN0IiAmJiAhQXJyYXkuaXNBcnJheSh2YWx1ZSk7CmNvbnN0IGlkZW50aXR5ID0gKHBhdGgpID0+IHsKICB0cnkgewogICAgY29uc3Qgc3RhdCA9IGZzLmxzdGF0U3luYyhwYXRoKTsKICAgIHJldHVybiBbc3RhdC5pbm8sIHN0YXQuc2l6ZSwgc3RhdC5tdGltZU1zXS5qb2luKCI6Iik7CiAgfSBjYXRjaCAoZXJyb3IpIHsKICAgIGlmIChlcnJvci5jb2RlID09PSAiRU5PRU5UIikgcmV0dXJuICIiOwogICAgdGhyb3cgZXJyb3I7CiAgfQp9Owpjb25zdCBbcGF0aCwgLi4uZm9sZGVyc10gPSBwcm9jZXNzLmFyZ3Yuc2xpY2UoMik7CmNvbnN0IHJlYWRTdGF0ZSA9ICgpID0+IHsKICBsZXQgdGV4dDsKICB0cnkgewogICAgaWYgKCFmcy5sc3RhdFN5bmMocGF0aCkuaXNGaWxlKCkpIHRocm93IGZhdWx0KCJsaW5rIiwgcGF0aCArICIgaXMgbm90IGEgcGxhaW4gZmlsZSAoYSBsaW5rPyk6IG5ldmVyIHdyaXR0ZW4gdGhyb3VnaCIpOwogICAgdGV4dCA9IGZzLnJlYWRGaWxlU3luYyhwYXRoLCAidXRmOCIpOwogIH0gY2F0Y2ggKGVycm9yKSB7CiAgICBpZiAoZXJyb3IuY29kZSA9PT0gIkVOT0VOVCIpIHJldHVybiBudWxsOwogICAgdGhyb3cgZXJyb3Iua2luZCA/IGVycm9yIDogZmF1bHQoInJlYWQiLCBwYXRoICsgIjogIiArIGVycm9yLm1lc3NhZ2UpOwogIH0KICBsZXQgc3RhdGU7CiAgdHJ5IHsKICAgIHN0YXRlID0gSlNPTi5wYXJzZSh0ZXh0KTsKICB9IGNhdGNoIChlcnJvcikgewogICAgdGhyb3cgZmF1bHQoImpzb24iLCBwYXRoICsgIiBpcyBub3QgSlNPTjogIiArIGVycm9yLm1lc3NhZ2UpOwogIH0KICBpZiAoIWlzT2JqZWN0KHN0YXRlKSkgdGhyb3cgZmF1bHQoImpzb24iLCBwYXRoICsgIiBpcyBub3QgYSBKU09OIG9iamVjdCIpOwogIC8vIEFueXRoaW5nIGJ1dCBvYmplY3RzIHdoZXJlIHRoZSBmb2xkZXJzJyBlbnRyaWVzIGdvIHdvdWxkIGJlIG1hbmdsZWQgYnkgYSByZXdyaXRlOiBmaXhlZCBieSBoYW5kIGluc3RlYWQuCiAgaWYgKHN0YXRlLnByb2plY3RzICE9IG51bGwgJiYgIWlzT2JqZWN0KHN0YXRlLnByb2plY3RzKSkgdGhyb3cgZmF1bHQoInByb2plY3RzIiwgcGF0aCArICI6IHByb2plY3RzIGlzIG5vdCBhbiBvYmplY3QiKTsKICBjb25zdCBvZGQgPSBmb2xkZXJzLmZpbmQoKGZvbGRlcikgPT4gc3RhdGUucHJvamVjdHM/Lltmb2xkZXJdICE9IG51bGwgJiYgIWlzT2JqZWN0KHN0YXRlLnByb2plY3RzW2ZvbGRlcl0pKTsKICBpZiAob2RkKSB0aHJvdyBmYXVsdCgiZW50cnkiLCBwYXRoICsgIjogdGhlIGVudHJ5IG9mICIgKyBvZGQgKyAiIGlzIG5vdCBhbiBvYmplY3QiKTsKICByZXR1cm4gc3RhdGU7Cn07CmNvbnN0IHRydXN0c0ZvbGRlcnMgPSAoc3RhdGUsIGZvbGRlcnMpID0+IGZvbGRlcnMuZXZlcnkoKGZvbGRlcikgPT4gc3RhdGU/LnByb2plY3RzPy5bZm9sZGVyXT8uaGFzVHJ1c3REaWFsb2dBY2NlcHRlZCA9PT0gdHJ1ZSk7CmxldCBhbnN3ZXI7CnRyeSB7CiAgY29uc3Qgc3RhdGUgPSByZWFkU3RhdGUoKTsKICBhbnN3ZXIgPSBzdGF0ZSAmJiB0cnVzdHNGb2xkZXJzKHN0YXRlLCBmb2xkZXJzKSA/ICJ5ZXMiIDogIm5vIjsKfSBjYXRjaCAoZXJyb3IpIHsKICBhbnN3ZXIgPSAiZXJyb3ItIiArIChlcnJvci5raW5kID8/ICJyZWFkIik7Cn0KY29uc29sZS5sb2coYW5zd2VyKTsK | base64 -d | /opt/nbs/node/bin/node - /home/agent/.claude.json /home/agent')
[ "$trust" = yes ] || { report "NBS-BUILD-FAILED /home/agent is not trusted in /home/agent/.claude.json ($trust)"; exit 1; }
[ "$(stat -c '%U %a' /home/agent/.claude.json)" = "agent 600" ] || { report "NBS-BUILD-FAILED /home/agent/.claude.json is not the agent's, mode 600"; exit 1; }
! grep -q -e '"userID"' -e '"machineID"' /home/agent/.claude.json || { report "NBS-BUILD-FAILED a Claude identity is in /home/agent/.claude.json"; exit 1; }

# AGC-R11: the login shell finds every tool. AGC-R5: no effort level forced (it overrides every agent's own).
# AGC-R13: the pinned Claude Code offers the flags the director passes.
runuser -l agent -c 'bash -ic "claude --version && codex --version && mise --version && uv --version | grep -F 0.13.13 && command -v fd && command -v 7z"'
! grep -q CLAUDE_CODE_EFFORT_LEVEL /etc/claude-code/managed-settings.json /home/agent/.claude/settings.json || { report "NBS-BUILD-FAILED CLAUDE_CODE_EFFORT_LEVEL is set in the Claude settings"; exit 1; }
envs=$(runuser -l agent -c 'bash -ic env')
! grep -q '^CLAUDE_CODE_EFFORT_LEVEL=' <<<"$envs" || { report "NBS-BUILD-FAILED CLAUDE_CODE_EFFORT_LEVEL is set in the agent's login environment"; exit 1; }
help=$(runuser -l agent -c 'bash -ic "claude --help"')
grep -q -e '--model' <<<"$help" || { report "NBS-BUILD-FAILED the pinned Claude Code has no --model"; exit 1; }
grep -q -e '--effort' <<<"$help" || { report "NBS-BUILD-FAILED the pinned Claude Code has no --effort"; exit 1; }


# No credential, no cache and no identity left behind (IMG-R7).
rm -rf /home/agent/.npm /home/agent/.cache /opt/nbs/build /etc/systemd/system/nbs-build.service
apt-get -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold clean
rm -f /etc/ssh/ssh_host_*
rm -rf /var/log/journal/*
cloud-init clean --logs --machine-id

report "NBS-BUILD-OK node=24.23.0 claude-code=2.1.330 ccusage=20.1.2 mise=2026.12.5 codex=0.174.0 uv=0.13.13 kit=0123456789abcdef0123456789abcdef01234567 docker-buildx=$buildx env-guard-unattended=$(cat /home/agent/.local/share/nbs/env-guard-unattended.txt)
$(cat /home/agent/.local/share/nbs/mise-tools.txt)"
