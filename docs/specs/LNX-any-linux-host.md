# LNX: The factory on any Linux host

Scope: host
Status: draft (director run, 2026-12-08: written with the cautious default answers; nothing parked)

## Goal
The host scripts run on any Linux distribution with KVM and libvirt, as [ADR-0013](../adr/0013-any-linux-host.md) decided (accepted 2026-12-04). They check what the system offers instead of assuming Ubuntu, and stop with a clear message when something they need is missing. They are tested on Ubuntu 24.04 (today's test host) and on Fedora, the base of the next host (Bazzite). The VMs stay Ubuntu Server LTS on every host.

## Non-goals
- **VMs on another distribution.** The base image, the dev VM's test-host profile (`provision-vm`'s `dpkg`, `apt-get`, the `ssh.socket` drop-in of DEV-R4) and everything inside a VM stay Ubuntu.
- **Distributions without systemd, or with an SELinux or AppArmor policy of the user's own:** the factory works with the distribution's default policy.
- **Rebooting a host, or layering packages on an immutable system on its own** (LNX-D2).
- **Bazzite itself in automated tests:** the user runs it by hand from a runbook (LNX-S6).

## What assumes Ubuntu today (main, 2026-12-08)
- **Packages:** `ops/lib/host.mjs` installs with `apt-get`, and `install-host-plan.mjs` uses Debian package names. On a non-Debian host it already stops and names the missing commands, with their Debian package names.
- **SSH:**
  - `install-host` and `vm-access-plan.mjs` expect Ubuntu's `ssh.socket`. They write a socket drop-in (`FreeBind`) and stop when the socket is disabled.
  - Fedora starts `sshd.service`, with no socket.
- **SELinux:**
  - the WS stack labels the instance pool and runs `restorecon` after a move (WS-S4, WS-S5c);
  - nothing labels what `sshd` reads for `factory` (its `authorized_keys`) or the gate it runs.
- **Paths:** `DEFAULT_GIT_SHELL` (`/usr/bin/git-shell`) holds on Fedora too, but it is never checked there.

## Requirements
- LNX-R1: `install-host` reads the host's facts and shows them in its plan, without changing what it does:
  - the distribution family, from `/etc/os-release`'s `ID` and `ID_LIKE`;
  - the package manager: `apt-get`, `dnf`, or `rpm-ostree` when the system is immutable (`/run/ostree-booted`);
  - the SSH service: `ssh.socket` (socket activation), `sshd.service`, or none;
  - SELinux: `enforcing`, `permissive` or disabled (`getenforce`, or `/sys/fs/selinux/enforce`).
- LNX-R2: **missing packages.**
  - **With `dnf`:** they are installed under Fedora's names. These come from one table beside the Debian names, with each command's package per family.
  - **With `rpm-ostree`:** nothing is installed. The plan stops with the exact `sudo rpm-ostree install …` line and says a reboot follows (LNX-D2).
  - **Elsewhere:** the stop names the commands, as today.
- LNX-R3: **an `sshd.service` host (no socket).** The VMs' SSH server works as on Ubuntu (VM-R6): `ListenAddress` is the bridge address, and only `factory` with a key may log in.
  - `sshd` starts after libvirt's network, and is restarted until the bridge exists. This uses a drop-in for `sshd.service`, the counterpart of the socket's `FreeBind` (LNX-D3).
  - The configuration is checked (`sshd -t`) before any restart, and a failed restart starts the old configuration again, as on Ubuntu (VM-D17).
- LNX-R4: **an SSH server already in use for something else is never taken over.** This means `sshd` already enabled with no factory drop-in and listening on another address, which on a desktop host may be the user's own access. The plan stops, says what would change and how to set it up by hand, and changes nothing (LNX-D4).
- LNX-R5: **where SELinux is enforcing,** these get labels that persist across a relabel: `semanage fcontext`, then `restorecon`:
  - what `sshd` reads or runs for `factory`: its `.ssh`, `ssh_home_t`;
  - the gate under its home.

  When `semanage` is missing, the plan stops and names its package (`policycoreutils-python-utils`). Permissive and disabled hosts get no labels.
- LNX-R6: **a Fedora test environment.** A second test-host file, `ops/lib/fedora-host.testhost.mjs`, runs only when asked by name (`NBS_TEST_FEDORA=1`), like WS-D15.
  - From the nbs dev VM (DEV), it starts a Fedora Cloud VM from a pinned image with a checksum, clones the repo into it, runs `install-host` there, and checks the result.
  - It checks the packages with `dnf`, the SSH server with `sshd.service`, SELinux enforcing with its labels, and a `git push` from a test VM's address through the gate, if nested KVM allows it; otherwise it checks the SSH login only.
- LNX-R7: the host runbook (`docs/` install steps) gives the steps per distribution family, and the Bazzite steps: the `rpm-ostree` line, the reboot, then `install-host` again.

## Constraints
- ADR-0002: built-in modules only. ADR-0004: the factory's own Node, which on Fedora is the same tarball.
- **The invariants:** the host firewall stays on the host, and `agent`'s SSH into the nbs dev VM is never touched. That means `/etc/ssh/sshd_config.d/05-nbs-dev.conf` and the `ssh.socket` drop-in inside the dev VM: these belong to the dev VM, an Ubuntu VM, and are out of scope.
- **The open stacks:** the WS branches change `install-host`, `vm-access-plan.mjs` and the pool. A slice that touches them builds on the top of the WS stack (LNX-D5).
- **Disk:** a Fedora Cloud image is about 500 MB. The test pool is pruned before each test-host build, and `/` keeps 10 GB free.

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| LNX-Q1 | On an immutable host (Bazzite, `rpm-ostree`), install the missing packages by layering them, or stop with the line? | Stop with the exact `rpm-ostree install` line and the reboot note; never layer or reboot on its own. | A second manual step on Bazzite's first install. | by: agent, cautious default | A layering changes the booted system and needs a reboot: the user's call. |
| LNX-Q2 | On an `sshd.service` host, how does `sshd` listen on the bridge address before the bridge exists? | A drop-in: `After=` libvirt's network service, `Restart=on-failure` with a short delay. | `sshd` may start late after a boot; the VMs' pushes wait. | by: agent | The other way, `net.ipv4.ip_nonlocal_bind=1`, changes the whole host's network behaviour. |
| LNX-Q3 | An `sshd` already enabled on the host for something else? | Stop and explain; never take it over. | The user sets the VMs' SSH server up by hand, or answers to share it. | by: agent, cautious default | Taking it over could lock the user out of their own machine. |
| LNX-Q4 | Where is the Fedora test? | A Fedora Cloud VM started from the nbs dev VM (nested), opt-in by name. Bazzite is run by hand from the runbook. | The Bazzite-only parts (`rpm-ostree`) are tested only by hand. | by: agent | No Bazzite cloud image exists; Fedora shares its packages, SSH and SELinux setup. |
| LNX-Q5 | Which Fedora release? | The current release at slice time, pinned with its checksum in the test file (not in `config/`: hosts don't use it). | A bump is a test-file change. | by: agent | |

## Decisions
- LNX-D1 (by: agent): the facts first (LNX-R1). They are shown in the plan before anything acts on them. Why: the first slice is safe everywhere, and the others read the same facts. ADR: none.
- LNX-D2 (by: agent, to confirm, LNX-Q1): never layer packages or reboot on an immutable host. ADR: none.
- LNX-D3 (by: agent, to confirm, LNX-Q2): `sshd.service` gets an ordering and restart drop-in, not `ip_nonlocal_bind`. ADR: none.
- LNX-D4 (by: agent, to confirm, LNX-Q3): an `sshd` in use for something else stops the plan. ADR: none.
- LNX-D5 (by: agent, to confirm): LNX-S1 and LNX-S2 build from `main`; they read facts and add a test file. LNX-S3 to LNX-S5 build on the top of the WS stack (`feat/ws-migrate-run`), or on `main` once it is merged. Why: they change files the WS branches change. ADR: none.

## Rejected alternatives
- **One script per distribution:** rejected by ADR-0013, because the differences are few and local.
- **Containers on the host (toolbox, distrobox) for the factory's tools:** `libvirt` and `sshd` must run on the host itself.

## Slices
| ID | What | Requirements | Safe on main | Status |
|---|---|---|---|---|
| LNX-S1 | The host's facts read and shown in `install-host`'s plan | LNX-R1 | Usable alone: it only reads and reports | todo |
| LNX-S2 | The Fedora test environment, with a first check: the facts read on Fedora | LNX-R6 (first part) | Usable alone: a test file, opt-in | todo |
| LNX-S3 | Packages: `dnf` with Fedora's names, `rpm-ostree` stops with its line | LNX-R2 | Usable alone: Debian hosts unchanged | todo (LNX-D5) |
| LNX-S4 | The SSH server on `sshd.service` hosts, an SSH server in use left alone | LNX-R3, R4 | Usable alone: `ssh.socket` hosts unchanged | todo (LNX-D5) |
| LNX-S5 | SELinux labels for `factory`'s SSH files and the gate | LNX-R5 | Usable alone: no change where SELinux isn't enforcing | todo (LNX-D5) |
| LNX-S6 | The runbook per family, Bazzite's steps; the Fedora test's full chain | LNX-R6, R7 | Docs and a test | todo |

## Slicing rationale
- The facts come first: they are read-only, and each later slice acts on one of them.
- The Fedora test environment comes second, so each later slice is proven on Fedora in its own PR, not only by unit tests. This matters most for SSH, where a mistake locks the VMs out.
- Packages, SSH and SELinux are independent of each other, one per slice.

## Closing
