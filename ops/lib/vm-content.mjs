// What a project VM receives at first boot (VM-R3): its cloud-init seed. Pure text generation;
// ops/create-vm.mjs writes the files.
import { AGENT, vmName } from "./layout.mjs";

/** Name of the libvirt domain (and the hostname) of a project's VM (built in layout.mjs, WS-R2). */
export { vmName };

/** The VM's push key, generated inside the VM (VM-D1); only its public half leaves it. */
export const PUSH_KEY = `/home/${AGENT}/.ssh/nbs_push`;

/** The SSH host alias, inside the VM, for the factory's bare repos on the host (VM-R7). */
export const HOST_ALIAS = "nbs-host";

const base64 = (text) => Buffer.from(text, "utf8").toString("base64");

/**
 * The script the VM runs once as root at first boot: the user's public key on `agent` (VM-Q5),
 * the push key generated in the VM, and the SSH alias of the host. Each step is skipped when done.
 * @param {{project: string, userPublicKey: string, hostAddress: string}} inputs
 */
export const firstBootScript = ({ project, userPublicKey, hostAddress }) => `#!/bin/bash
# First boot of project VM ${vmName(project)} (docs/specs/VM-project-vm.md, VM-R3). Runs once, as root.
set -euo pipefail
home=/home/${AGENT}
install -d -m 700 -o ${AGENT} -g ${AGENT} "$home/.ssh"
# Your own public key, for you to log in as ${AGENT} (VM-Q5). The VM never holds a private key of yours.
printf '%s\\n' '${userPublicKey}' > "$home/.ssh/authorized_keys"
chown ${AGENT}:${AGENT} "$home/.ssh/authorized_keys"
chmod 600 "$home/.ssh/authorized_keys"
# The VM's own push key (VM-D1): generated here, its private half never leaves the VM.
if [ ! -f ${PUSH_KEY} ]; then
  runuser -u ${AGENT} -- ssh-keygen -q -t ed25519 -N '' -C '${vmName(project)}-push' -f ${PUSH_KEY}
fi
# The host's bare repos, through the factory account and the VM's push key only.
cat > "$home/.ssh/config" <<'CONFIG'
Host ${HOST_ALIAS}
  HostName ${hostAddress}
  User factory
  IdentityFile ${PUSH_KEY}
  IdentitiesOnly yes
CONFIG
chown ${AGENT}:${AGENT} "$home/.ssh/config"
chmod 600 "$home/.ssh/config"
`;

/**
 * The cloud-init user-data of a project VM: no new user, no password; it writes and runs the first-boot script.
 * keepHostKeys (a re-seed, VM-R17, VM-Q13): cloud-init keeps the VM's SSH host keys on the new instance, so the
 * recorded ones keep checking it; a new VM gets cloud-init's default (new host keys).
 * @param {{project: string, userPublicKey: string, hostAddress: string, keepHostKeys?: boolean}} inputs
 */
export const vmUserData = (inputs) => `#cloud-config
# Project VM ${vmName(inputs.project)} (docs/specs/VM-project-vm.md). Holds no private key, token or password.
users: []
ssh_pwauth: false
disable_root: true
${inputs.keepHostKeys ? "ssh_deletekeys: false\n" : ""}write_files:
  - path: /var/lib/nbs/first-boot.sh
    permissions: "0700"
    encoding: b64
    content: ${base64(firstBootScript(inputs))}
runcmd:
  - [bash, /var/lib/nbs/first-boot.sh]
`;

/** The cloud-init meta-data: the instance ID changes with each VM created, so a new VM gets a new identity. */
export const vmMetaData = (project, stamp) => `instance-id: ${vmName(project)}-${stamp}\nlocal-hostname: ${vmName(project)}\n`;

/**
 * VM-D5: options of every ssh the host scripts run to a VM: no terminal, a recorded host key only,
 * nothing forwarded (the agent is root in the VM), and a stalled VM ends the connection.
 */
export const VM_SSH_OPTIONS = [
  "-o", "BatchMode=yes",
  "-o", "ConnectTimeout=5",
  "-o", "ServerAliveInterval=15",
  "-o", "ServerAliveCountMax=4",
  "-o", "StrictHostKeyChecking=yes",
  // Review of VM-S10 (M3): the user's ~/.ssh/config can't add keys to a recorded known_hosts file.
  "-o", "UpdateHostKeys=no",
  "-o", "ForwardAgent=no",
  "-o", "ClearAllForwardings=yes",
];

/**
 * VM-D16: text that came from a VM, made safe for the user's terminal and logs. The agent is root in the VM (VM-D9),
 * so its output could carry escape sequences (clipboard writes, rewritten lines). Control characters other than
 * newline and tab, including carriage return, become "?".
 * @param {string} text
 */
export const printable = (text) => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "?");

/** Text for one line of a terminal or log (VM-D16): printable, with newlines and tabs as "?" too. */
export const printableLine = (text) => printable(String(text)).replace(/[\n\t]/g, "?");

/** VM_SSH_OPTIONS with the VM's recorded host key: the options of every ssh to a VM, without the command name. */
export const vmSshOptions = (knownHostsFile) => [...VM_SSH_OPTIONS, "-o", `UserKnownHostsFile=${knownHostsFile}`];

/**
 * VM-D5: what an SSH error means while create-vm waits for a new VM, for the user; null when there is nothing to add.
 * A refused key is normal for a moment (sshd answers before the first-boot script installs your key), so waiting goes on.
 * @param {string} stderr ssh's error output
 */
export const sshWaitHint = (stderr) => {
  if (/Permission denied \(publickey/.test(stderr)) return "your key is refused for now (normal until the first-boot script has run; if it lasts, check ssh-add -l)";
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/.test(stderr)) return "its host key differs from the recorded one (known_hosts file)";
  return null;
};

/** The entry to add to your ~/.ssh/config to reach the VM as `ssh nbs-<project>` (written by create-vm into ~/.ssh/config.d/, VM-R16). */
export const userSshEntry = (project, address, knownHostsFile) =>
  [`Host ${vmName(project)}`, `  HostName ${address}`, `  User ${AGENT}`, `  UserKnownHostsFile ${knownHostsFile}`, "  ForwardAgent no"].join("\n");
