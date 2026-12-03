# feat(vm): let the VMs reach their bare repo through the gate

- **Task ID:** 2026-12-03-0233Z_vm-ssh-access
- **Spec / slice:** [docs/specs/VM-project-vm.md](../../specs/VM-project-vm.md), slices VM-S1 (rest: `authorize-vm`, the gate's install) and VM-S3b
- **Ticket:** none
- **PR:** to come · base: main
- **Feature flag:** none

## Context
The gate (`ops/gate/git-gate.mjs`) was merged but could never run: `factory`'s login shell is `git-shell`, which runs only commands from `~factory/git-shell-commands/`, a folder HOST-R4 forbade. The host had no SSH server at all. Both were needed before `provision-vm` (PR #17) can clone anything.

## Decisions made during the work
- **VM-Q7** (user): the folder is allowed, root-owned, with exactly `git-gate` and `no-interactive-login`. HOST-R4 and its approved test changed accordingly.
- **VM-Q2** (default taken, to confirm): sshd on the bridge address only, `factory` only, keys only.
- **VM-D17**: how `install-host` sets up sshd (config before the package, `FreeBind` on `ssh.socket`, waits for libvirt's network).
- **VM-D18**: `authorize-vm` never removes or replaces a key.
- The red-test gate was not reviewed (the user was away and asked to continue): to confirm in the PR.

## Findings
- On Ubuntu 24.04, sshd is socket-activated: `ListenAddress` in `sshd_config` only takes effect through systemd's generator, after `daemon-reload` and a restart of `ssh.socket`, not of `ssh.service`.
- A socket bound to the bridge address fails at boot without `FreeBind`: libvirt creates `virbr0` later.
- `appendLine` followed symlinks. It now opens with `O_NOFOLLOW` (HOST-F4), since it writes into a folder `factory` owns.

## Open points
- Not run on the host: `install-host` and `add-project` are the user's steps. The dry run plans the gate's folder and files, both sshd files, `openssh-server`, a daemon reload and the socket restart, as expected.
- No integration test of the whole path (VM → sshd → `git-shell` → gate → bare repo): the first real push from a VM plays that role.
- `/etc/ssh/sshd_config.d` is created with a plain `mkdir`: on a host without `openssh-client` (no `/etc/ssh`), that step fails and a rerun is needed after installing it.
- Debian without socket activation isn't handled (VM-D17).

## Verification
`node --test`: 196 pass. Dry runs of `install-host` and `authorize-vm` on the host read as planned.
