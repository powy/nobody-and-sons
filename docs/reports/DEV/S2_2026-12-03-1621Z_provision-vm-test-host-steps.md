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

## Open points
- For DEV-S3: the copy's `install-host` adds `ListenAddress <inner bridge>` (VM-D17). Next to `0.0.0.0` on the same port, the socket unit generated from both may fail to bind the second address. DEV-S3's "agent's SSH still works" test will show it; the fix would be on the copy's side (a single wildcard covers the bridge).
- libvirt from the packages first tries its stock `default` network on `192.168.122.0/24`, the VM's own subnet: libvirt refuses to start a network whose route collides with an existing one, and the next step redefines it. To confirm in the real run.

## Verification
Unit tests 238/238 (`node --test`); generated scripts parsed with `bash -n`; `provision-vm nobody-and-sons --dry-run` against the dev VM read its state and planned the five test-host steps, the checkout skipped with its note.
