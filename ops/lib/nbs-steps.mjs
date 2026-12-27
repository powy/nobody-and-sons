// The scripts nbs composes, and the command line each one runs with (spec docs/specs/CMD-user-commands.md).
import { shellQuote } from "./provision-vm-plan.mjs";

// CMD-R9: the one table of the scripts' names and whether they need root; nbs builds no host path itself.

/**
 * Each step: its script (relative to ops/), whether it needs root, whether it takes --host.
 * vm-firewall reads no config, so it has no --host.
 */
export const STEPS = {
  "install-host": { script: "install-host.mjs", root: true, takesHost: true },
  "vm-firewall": { script: "vm-firewall.mjs", root: true, takesHost: false },
  "build-base-image": { script: "build-base-image.mjs", root: false, takesHost: true },
  "add-project": { script: "add-project.mjs", root: true, takesHost: true },
  "create-vm": { script: "create-vm.mjs", root: false, takesHost: true },
  "authorize-vm": { script: "authorize-vm.mjs", root: true, takesHost: true },
  "vm-log-key": { script: "vm-log-key.mjs", root: true, takesHost: true },
  "provision-vm": { script: "provision-vm.mjs", root: false, takesHost: true },
  "move-workspace": { script: "move-workspace.mjs", root: true, takesHost: true },
  // LAY-S5b: the VM files into vms/ (root); the same script drops libvirt.pool from the host file as the user (LAY-D12).
  "move-vm-files": { script: "move-vm-files.mjs", root: true, takesHost: true },
  "drop-pool-key": { script: "move-vm-files.mjs", root: false, takesHost: true },
  "rewrite-gate-keys": { script: "rewrite-gate-keys.mjs", root: true, takesHost: true },
  // LAY-R8: the user's run logs and the move's record, as the user.
  "move-user-state": { script: "move-user-state.mjs", root: false, takesHost: true },
  // LAY-S5c, LAY-D18: the user's checkouts, as the user.
  "move-checkouts": { script: "move-checkouts.mjs", root: false, takesHost: true },
  // PRN-R12: the daily prune timer, a user unit (linger is install-host's).
  "prune-timer": { script: "prune-timer.mjs", root: false, takesHost: true },
  // PRM-S5, PRV-R9: the hourly review job's user timer (was meeting-timer).
  "review-timer": { script: "review-timer.mjs", root: false, takesHost: true },
  // FLW-R1: the user timer that brings GitHub's main into each mailbox.
  "sync-main-timer": { script: "sync-main-timer.mjs", root: false, takesHost: true },
  // RMT-R1: the interface as the user's own service.
  "ui-service": { script: "ui-service.mjs", root: false, takesHost: true },
};

/**
 * The command that runs one step (pure).
 * CMD-R3: a root step runs as `sudo <node> ops/<script>`, with the factory's Node once it exists.
 * CMD-R4: with dryRun, every step runs as the user with its own --dry-run, never through sudo.
 * @param {{step: string, args?: string[]}} step a step of a command's sequence (args: its own positional arguments)
 * @param {{repoDir: string, userNode: string, factoryNode: string|null, host?: string, dryRun: boolean}} context
 * @returns {{name: string, command: string, args: string[]}}
 */
export const stepInvocation = ({ step, args = [] }, { repoDir, userNode, factoryNode, host, dryRun }) => {
  const { script, root, takesHost } = STEPS[step];
  const scriptArgs = [`${repoDir}/ops/${script}`, ...args, ...(takesHost && host ? ["--host", host] : []), ...(dryRun ? ["--dry-run"] : [])];
  return root && !dryRun
    ? { name: step, command: "sudo", args: [factoryNode ?? userNode, ...scriptArgs] }
    : { name: step, command: userNode, args: scriptArgs };
};

const PLAIN_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;
const shellWord = (word) => (PLAIN_WORD.test(word) ? word : shellQuote(word));

/** Words joined as they could be typed in a shell: quoted only when they need it. */
export const shellLine = (words) => words.map(shellWord).join(" ");

/** CMD-R2: the line printed before a command runs, as it could be typed in a shell. */
export const formatCommand = ({ command, args }) => `+ ${shellLine([command, ...args])}`;
