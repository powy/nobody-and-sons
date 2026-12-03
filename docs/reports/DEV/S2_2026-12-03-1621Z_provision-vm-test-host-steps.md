# feat(devvm): make a testHost VM a test host in provision-vm

- **Task ID:** 2026-12-03-1621Z_provision-vm-test-host-steps
- **Spec / slice:** [docs/specs/DEV-test-host-profile.md](../../specs/DEV-test-host-profile.md), slice DEV-S2
- **Ticket:** none
- **PR:** (to open) · base: main
- **Feature flag:** none (`projects.<name>.testHost`, off by default)

## Context
The dev VM's checkout came from the user's interim `git push vm main`, not from the bare repo: `provision-vm` refused it (VM-R7), so the test-host steps could never run there. This slice lets them run on a test host whatever the checkout's state (DEV-D3).

## Decisions made during the work
- A checkout problem on a test host skips the checkout steps with a note; the user approved two cases at the red-test gate, the third (another key pinned for the host) follows the same rule. Promoted: DEV-D3.
- Root in the VM through `sudo -n`; the SSH drop-in is put in place, checked by `sshd -t`, and taken back if refused, before any restart. Promoted: DEV-D4.
- The inner network is redefined only when it isn't active, autostarted and on `192.168.123.1`; the probe reports its address only in that case, so one check covers all three.
- `th-own` is the address of the default route's interface: the one a DHCP lease from the host's network gives, so the one that could overlap.
- One locked test changed by one field: the VM-R7 `parseProbe` test deep-equals the whole answer, and the approved DEV-R4 contract adds `testHost: null` to it. Logged in the agent-log; the alternative (a hidden, non-enumerable field) would have satisfied both tests while hiding data.

## Findings
- `nftables` and `openssh-server` are already in the base image: the dry run against the dev VM plans only the five other packages.
- `ListenAddress 0.0.0.0` makes sshd listen on IPv4 only (no `[::]:22` any more): fine, the VMs have no IPv6 path (VM-R5).

## Review
- DEV-F1: `net-define` alone can't replace libvirt's stock `default` (same name, other UUID): the old definition is now undefined first. Nothing short of a real run would have shown it.
- DEV-F5: the clash between `0.0.0.0:22` and the copy's bridge address was first left to DEV-S3; the arbiter pointed out that S3's test would itself be the lockout. Fixed here with `ReusePort=yes` (DEV-D5).
- DEV-F3, DEV-F4 (minor, fixed): the stock network no longer starts at boot between the package and network steps; a failed `ssh.socket` restart falls back to starting `ssh.service` with `--job-mode=ignore-dependencies`: in the dev VM, `ssh.service` requires `ssh.socket` (`systemctl show`), so a plain start would fail too.
- Round 2: a socket left failed now reruns the step (the probe checks `is-failed`), the step picks the socket path by `is-enabled`, and `ReusePort` is written only after `sshd -t` accepts the config.
- Full ledger: personal archive, `feat-provision-vm-test-host-steps-review.md`.

## Open points
- libvirt from the packages first tries its stock `default` network on `192.168.122.0/24`, the VM's own subnet: libvirt refuses to start a network whose route collides with an existing one, and the next step redefines it. To confirm in the real run.
- If the SSH step ever ends in its fallback, the VM must not be rebooted before the step passes: `ssh.service` isn't enabled at boot, so after a reboot with a still-failing socket nothing would listen (the step's error says so; every later run fails until it is fixed).
- The real run restarts the dev VM's SSH server: open sessions survive (`KillMode=process`), new ones go to the new socket.

## Verification
Unit tests 247/247, integration 40/40; generated scripts parsed with `bash -n`; `provision-vm nobody-and-sons --dry-run` against the dev VM read its state and planned the five test-host steps, the checkout skipped with its note. Review: 2 rounds, blocking DEV-F1 and DEV-F5 fixed; DEV-F2 (one field in a locked test) waits for the user's approval.
