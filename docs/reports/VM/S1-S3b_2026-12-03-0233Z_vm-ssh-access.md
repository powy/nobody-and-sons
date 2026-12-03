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
- **HOST-R6 amended** (from the review): the gate's two files and the two `10-nbs.conf` files are managed, like the `pre-receive` hook, and are put back when changed. Your own sshd settings go in another file.
- The red-test gate was not reviewed (the user was away and asked to continue): to confirm in the PR.

## Findings
- On Ubuntu 24.04, sshd is socket-activated: `ListenAddress` in `sshd_config` only takes effect through systemd's generator, after `daemon-reload` and a restart of `ssh.socket`. A running `ssh.service` keeps the settings it started with, so it is stopped first (found in review).
- A socket bound to the bridge address fails at boot without `FreeBind`: libvirt creates `virbr0` later.
- `sshd -t` needs `/run/sshd`, which `ssh.service` creates only at its first start: under socket activation it is missing right after the install (found in review, not checked on the host). The check creates it first.
- `appendLine` followed symlinks. It now opens with `O_NOFOLLOW` (HOST-F4), since it writes into a folder `factory` owns.

## Open points
- Not run on the host: `install-host` and `add-project` are the user's steps. The dry run plans the gate's folder and files, both sshd files, `openssh-server`, a daemon reload and the socket restart, as expected.
- No integration test of the whole path (VM → sshd → `git-shell` → gate → bare repo): the first real push from a VM plays that role.
- `/etc/ssh/sshd_config.d` is created with a plain `mkdir`: on a host without `openssh-client` (no `/etc/ssh`), that step fails and a rerun is needed after installing it.
- Debian without socket activation isn't handled (VM-D17).
- **The gate doesn't log refusals on the host** (VM-R4 requires it): it prints the reason on the VM's terminal only. To add in the gate (journal), next slice.
- **`factory` owns its home**, so it could swap the root-owned `git-shell-commands` for its own (review, defense in depth: it needs code already running as `factory`). Fix: give the home to root, `.ssh` alone to `factory`. That changes HOST-R4 again: your decision. The same cause leaves a small gap in `authorize-vm`, which appends as root in a folder `factory` owns; appending as `factory` would close both.
- **LAN access to sshd:** `ListenAddress` limits the socket, but a LAN machine that routes `192.168.122.0/24` through the host still reaches `192.168.122.1:22` (keys only, `factory` only). A drop rule in the VM firewall (VM-S3a) would close it.
- **Resume after a failed restart:** if `sshd -t`, the reload or the restart fails after the files were written, the next run sees the files in place and plans nothing. Run `sshd -t`, `systemctl daemon-reload`, `systemctl stop ssh.service` and `systemctl restart ssh.socket` by hand.

## Verification
`node --test`: 198 pass; `ops/lib/host.integration.mjs`: 11 pass (scratch folder). Dry runs of `install-host` and `authorize-vm` on the host read as planned. Review: 2 rounds, 25 findings; 2 blocking, both fixed (managed files in HOST-R6; `/run/sshd`); 3 left to you (above).
