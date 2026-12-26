# LNX: The factory on any Linux host

Scope: host
Status: done (written in a director run with the cautious default answers, 2026-12-08; spec gate: arbiter, 3 rounds; confirmed as built by the user, 2026-12-27); LNX-D15 merged (#218), its stop confirmed by the user (2026-12-10)

## Goal
The host scripts run on any Linux distribution with KVM and libvirt, as [ADR-0013](../adr/0013-any-linux-host.md) decided (accepted 2026-12-04). They check what the system offers instead of assuming Ubuntu, and stop with a clear message when something they need is missing. They are tested on Ubuntu 24.04 (today's test host) and on Fedora, the base of the next host (Bazzite). The VMs stay Ubuntu Server LTS on every host.

## Non-goals
- **VMs on another distribution:** the base image, everything inside a VM, and the nbs dev VM's test-host profile (`provision-vm`'s `dpkg`, `apt-get`, and the `ssh.socket` drop-in of DEV-R4) stay Ubuntu.
- **Hosts without systemd, or with an SELinux or AppArmor policy of the user's own:** the factory works with the distribution's default policy.
- **Rebooting a host, or layering packages on an immutable system on its own** (LNX-D2).
- **Bazzite itself in automated tests:** the user runs it by hand from a runbook (LNX-S6).
- **The scripts that run only inside the user's session or in a VM** (`provision-vm`'s VM side, the director's scripts): their host side is portable already (`ssh`, `rsync`).

## What assumes Ubuntu today (main, 2026-12-08)
Every host script was read.
- **Packages:**
  - `ops/lib/host.mjs` installs with `apt-get`, and `install-host-plan.mjs` uses Debian package names. On a non-Debian host it already stops and names the missing commands, with their Debian package names.
  - `requiredCommands` lacks `virt-install` and `xorriso`, which `create-vm` and `build-base-image` need (`REQUIRED_TOOLS` in their plans). A Fedora host would pass `install-host`, then fail at `create-vm`.
  - It asks for `libvirtd`, while `libvirt-pool-io.mjs` already accepts `virtqemud`.
- **libvirt's daemons:** the VM firewall's unit is ordered before `libvirtd.service` and required by it (`firewall-content.mjs`, `vm-firewall.mjs`), so a failed firewall stops libvirt (VM-D10: no VM ever runs unfiltered). Fedora runs libvirt as separate daemons (`virtqemud`, `virtnetworkd`…). There, the firewall's failure would no longer stop VMs from starting.
- **SSH:**
  - `install-host` and `vm-access-plan.mjs` expect Ubuntu's `ssh.socket`. They write a socket drop-in (`FreeBind`) and stop when the socket is disabled. Fedora starts `sshd.service`, with no socket.
  - **On every family:** an SSH server already in use is taken over without a word. `install-host` writes `10-nbs.conf` (`ListenAddress` on the bridge, `AllowUsers factory`) and restarts it, so any SSH access the user had to the host stops (LNX-R4).
- **SELinux:**
  - the pool is labelled on `main`: it sits inside `/var/lib/libvirt/images` (HOST-D8), and the WS stack labels the instance pool;
  - nothing labels what `sshd` reads for `factory`: its `.ssh` under `/var/lib/factory` is `var_lib_t`, not `ssh_home_t`, so key login fails where SELinux is enforcing.
- **Paths:**
  - `DEFAULT_GIT_SHELL` (`/usr/bin/git-shell`) also holds on Fedora;
  - on `rpm-ostree` systems, `/opt`, `/srv` and `/home` are links into `/var`. `NODE_BASE` (`/opt/nbs`) and `paths.root` (`/srv/nbs`) live under them. This is unchecked so far, and LNX-S6's runbook and the Fedora test check it where it applies.

## Requirements
- LNX-R1: `install-host` reads the host's facts and shows them in its plan, without changing what it does:
  - the distribution family, from `/etc/os-release`'s `ID` and `ID_LIKE`;
  - the package manager: `apt-get`, `dnf`, or `rpm-ostree` when `/run/ostree-booted` exists;
  - libvirt's daemon layout: `libvirtd`, or the separate daemons;
  - the SSH service: `ssh.socket`, `sshd.service`, or none;
  - whether an SSH server is in use (LNX-R4);
  - SELinux: enforcing, permissive, or disabled, from `/sys/fs/selinux/enforce`.
- LNX-R2: **packages.**
  - `requiredCommands` adds `virt-install` and `xorriso`, and accepts `libvirtd` or `virtqemud`.
  - **With `dnf`:** missing packages are installed under Fedora's names, from one table that gives each command's package per family.
  - **With `rpm-ostree`:** nothing is installed. The plan stops with the exact `sudo rpm-ostree install …` line, and says a reboot follows.
  - **Elsewhere:** the stop names the commands, as today.
- LNX-R3: **the VM firewall stays fail-closed with either daemon layout.** Its unit is ordered before, and required by, every daemon that can start a VM or its network on that host: `libvirtd.service`, or `virtqemud.service` and `virtnetworkd.service`. `vm-firewall`'s check reads the same list.
- LNX-R4: **an SSH server in use is never taken over, on every family.** This is a change to VM-D17, confirmed as built by the user, 2026-12-27.
  - **What "in use" means:** `sshd` is enabled or active (`ssh.socket`, `sshd.socket`, `ssh.service` or `sshd.service`), the factory's `10-nbs.conf` is absent, and no file in `sshd_config.d` sets both its own `AllowUsers` and its own `ListenAddress`.
  - **A file that sets both** is sharing set up on purpose, as DEV-R4 does for the nbs dev VM's copy (`05-nbs-dev.conf`).
  - **When it is in use,** the plan stops, says what would change and how to set it up by hand, and changes nothing.
  - **A host with `10-nbs.conf`** (today's host) is unaffected.
  - **How it's observed:** systemd's unit states, and the files of `sshd_config.d`, read as plain text. A setting counts in either form, `Keyword value` or `Keyword=value`, and only before the first `Match` block.
  - **When it can't be told** (the folder, or a drop-in, unreadable: a run without sudo), it is "unknown", never a guess. LNX-S5 decides what unknown means for the plan.
- LNX-R5: **an `sshd.service` host (no socket).** The VMs' SSH server is the same as on Ubuntu (VM-R6): `ListenAddress` on the bridge address, and only `factory` with a key may log in.
  - The configuration is written and checked (`sshd -t`) before `sshd.service` is enabled, started or restarted.
  - A drop-in for `sshd.service` orders it after the host's network daemon (`virtnetworkd.service` or `libvirtd.service`), with `Restart=on-failure`, `RestartSec=5` and `StartLimitIntervalSec=0`, so it keeps trying until the bridge exists.
  - If libvirt's network never comes up, `sshd` keeps retrying, and `systemctl status sshd` shows why.
  - There is no rollback beyond the check: the same as on Ubuntu (VM-D17).
- LNX-R6: **where SELinux is enforcing,** labels that persist across a relabel (`semanage fcontext`, then `restorecon`):
  - `ssh_home_t` on `factory`'s `.ssh`, the only thing `sshd` reads under that home;
  - the gate, `git-gate` under `factory`'s home, is run by `git-shell` as `factory`, and needs no type of its own. The Fedora test checks that a push through it works while enforcing.

  When `semanage` is missing on an enforcing host, a `dnf` host gets `policycoreutils-python-utils` with the other packages (LNX-R2). Elsewhere the plan stops and names that package. Permissive and disabled hosts get no labels.
- LNX-R7: **a Fedora test environment.** `ops/lib/fedora-host.testhost.mjs` runs only when asked by name. The variable `NBS_TEST_FEDORA=1` lets it run; without it, it skips. It runs alone: `node --test --test-concurrency=1 ops/lib/fedora-host.testhost.mjs`. The `/etc/nbs/test-host` guard applies.
  - **Before anything:**
    - it checks that no other nested VM runs;
    - it checks for free space: `/` and the test pool's filesystem need 10 GiB, plus 4 GiB for the run;
    - it checks for 2.5 GiB of memory available;
    - otherwise it stops. A lock folder (holding its pid) keeps a second run from destroying the first's VM; a killed run's lock is taken over once its process is gone, and its leftovers are removed before disk and memory are measured.
  - **The VM:**
    - It is defined by test-only code, not `create-vm`, which is Ubuntu-only: a Fedora Cloud image, pinned with its checksum in the test file, in the test pool (`nbs-test`).
    - It has 2 GiB of memory and `--cpu host-passthrough`, with its own seed.
    - The seed writes a DEV-R4-style drop-in: the test user's own `AllowUsers` and `ListenAddress` on the VM's interface. That way the test keeps its access, and LNX-R4 sees deliberate sharing.
  - **Inside the VM,** it first checks for `/dev/kvm`, since `install-host` needs it, and fails clearly without it.
  - **The code:** a `git bundle` of the dev VM's HEAD is copied in over the test's SSH, as in DEV-D6. There is no clone and no credential.
  - **What it checks:** the facts, the packages through `dnf`, the firewall's dependencies, the SSH server on `sshd.service`, and SELinux enforcing with its labels.
    - The SSH server is checked with `sshd -T` and a real connection on the bridge address, never with `ss`. The seed's sharing drop-in listens on `0.0.0.0`, which reaches the bridge: the factory adds no address beside it (LNX-D13).
  - **The test pool:** `nbs-test` is defined like any factory pool (HOST-D8: `/var/lib/libvirt/images/nbs-nbs-test`, `root:libvirt`, 2775). The test removes its overlay and seed itself. `prune --only base-images` leaves the pinned Fedora image alone, since it is no factory base image; the test deletes the old image when the pin changes.
  - **The push:** it pushes through the gate from a network namespace on the Fedora VM's bridge with a veth pair, as in DEV-D11. There is no third level of VM (DEV-Q2).
  - **Clean-up:** the overlay and the seed are removed after every run, failed or not, and only the pinned image is kept.
- LNX-R8: the host runbook gives the steps per family.
  - For Bazzite: the `rpm-ostree` line, the reboot, then `install-host` again, plus the check of `/opt` and `/srv` under `/var`.
  - Where firewalld runs (Bazzite has it): check that the factory's `nbs_vm` tables survive `firewall-cmd --reload`.

## Constraints
- ADR-0002: built-in modules only. ADR-0004: the factory's own Node (the same tarball on Fedora).
- **The invariants:**
  - the firewall is on the host, and it fails closed (LNX-R3);
  - `agent`'s SSH into the nbs dev VM is never touched: `/etc/ssh/sshd_config.d/05-nbs-dev.conf` and the `ssh.socket` drop-in in the dev VM, which is Ubuntu.
- **The open stacks:** the WS branches change `install-host`, `vm-access-plan.mjs` and the pool. A slice that touches them builds on the top of the WS stack (LNX-D5).
- **Disk:** `/` keeps 10 GB free, and the test pool is pruned before each image build (LNX-R7).

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| LNX-Q1 | On an immutable host (Bazzite), layer the missing packages, or stop with the line? | Stop with the `rpm-ostree install` line and the reboot note; never layer or reboot on its own. | A second manual step on Bazzite's first install. | by: agent, cautious default; confirmed as built by the user, 2026-12-27 | Layering changes the booted system and needs a reboot: the user's call. |
| LNX-Q2 | On an `sshd.service` host, how does `sshd` listen on the bridge address before the bridge exists? | A drop-in: after the network daemon, with endless restarts every 5 s. | `sshd` may start late after a boot; the VMs' pushes wait. | by: agent; confirmed as built by the user, 2026-12-27 | `net.ipv4.ip_nonlocal_bind=1` changes the whole host's network behaviour. |
| LNX-Q3 | An SSH server already in use on the host (any family)? | Stop and explain; never take it over. Sharing set up on purpose is recognised (LNX-R4). | The user sets the VMs' SSH server up by hand, or adds a sharing drop-in. | by: agent, cautious default; a change to VM-D17, to confirm; confirmed as built by the user, 2026-12-27 | Taking it over can lock the user out of their own machine. Today's Ubuntu code does so silently. |
| LNX-Q4 | Where is the Fedora test? | A Fedora Cloud VM started from the nbs dev VM, opt-in and alone (LNX-R7). Bazzite is run by hand. | `rpm-ostree` is tested only by hand. | by: agent; confirmed as built by the user, 2026-12-27 | No Bazzite cloud image exists; Fedora shares its packages, SSH and SELinux setup. |
| LNX-Q5 | Which Fedora release? | The current release at slice time, pinned with its checksum in the test file (not in `config/`: hosts don't use it). | A bump is a test-file change. | by: agent; confirmed as built by the user, 2026-12-27 | |

## Decisions
- LNX-D1 (by: agent): the facts come first (LNX-R1), shown in the plan before anything acts on them. ADR: none.
- LNX-D2 (by: agent, confirmed as built by the user, 2026-12-27, LNX-Q1): never layer packages or reboot an immutable host. ADR: none.
- LNX-D3 (by: agent, confirmed as built by the user, 2026-12-27, LNX-Q2): an ordering and restart drop-in for `sshd.service`. Rejected:
  - `ip_nonlocal_bind`, for the whole host;
  - a factory-owned socket unit with `FreeBind` running its own `sshd -i` with its own config. It avoids both the bind and the takeover questions, but it is a second SSH server for the factory to maintain, with its own host keys and hardening, beside the distribution's.

  ADR: none.
- LNX-D4 (by: agent, confirmed as built by the user, 2026-12-27, LNX-Q3): an SSH server in use stops the plan on every family, with sharing set up on purpose recognised. It changes VM-D17's behaviour on a host without `10-nbs.conf`. ADR: none.
- LNX-D6 (by: agent, from the S1 review): libvirt's layout, when no unit is enabled or active and both binaries are installed, is a guess (`separate`); LNX-S4 (the firewall) reads the units, never this fallback. ADR: none.
- LNX-D7 (by: agent, from the S3 gate): S3's Fedora check applies `install-host`'s own `dnf` line and checks every Fedora name of the table with `dnf repoquery`; the real `install-host` run on Fedora, `applyAction`'s `dnf` branch included, is part of S5's check (until S5 the plan stops at the SSH server on Fedora). ADR: none.
- LNX-D8 (by: agent, from the S3 review, confirmed as built by the user, 2026-12-27): left to later slices, recorded so they aren't lost.
  - **S4:** on Fedora, `libvirt-daemon-kvm` brings neither the `default` network nor the `clean-traffic` filter (Debian's `libvirt-daemon-system` pulls both). They are checked as facts (the network and the filter exist), not through a command, so a host that has the daemon without them is caught too; dnf installs units without starting them, so the daemons' sockets may need enabling. A daemon binary found doesn't prove the system units and the `libvirt` group exist: S4 reads the units.
  - **S4:** `create-vm` also needs `ebtables`, `iptables` and the ssh client tools, which `install-host` doesn't check yet.
  - **S6 (runbook):** apt-get installs Recommends (`virtinst` may bring desktop packages on a headless host).
  - **In S3 itself:** a RHEL-like host's `dnf` (ID_LIKE with rhel) gets no Fedora names: the plan stops with the commands. An ostree-booted system never gets `dnf`. Any package manager other than `apt-get` and `dnf` is refused when applying.
  ADR: none.
- LNX-D9 (by: agent, confirmed as built by the user, 2026-12-27): LNX-D8's S4 items get their own slice, LNX-S4b (after S4): libvirt's `default` network and `clean-traffic` filter checked as facts and brought on Fedora, the daemons' sockets enabled, libvirt's units read rather than its binaries, and `create-vm`'s other commands (`ebtables`, `iptables`, the ssh tools). S4 stays LNX-R3 alone, so each PR stays small; until S4b, the Fedora test sets the network up itself. ADR: none.
- LNX-D10 (by: agent, from the S4 gate, confirmed as built by the user, 2026-12-27):
  - **The layout for the firewall** comes from libvirt's units alone (LNX-D6): a unit enabled or active, never the binaries. No unit in use is "libvirt isn't installed".
  - **"libvirt isn't installed" stops `vm-firewall`** (`--remove` excepted): without a daemon to require it, the unit couldn't fail closed.
  - **Both layouts enabled** (libvirtd and the separate daemons, e.g. an upgraded Fedora): the unit is required by all three daemons, since each can start VMs at boot. Enablement decides the layout; a unit only active counts when none is enabled, so a daemon that exits when idle can't change it between runs (S4 risk review).
  - **At shutdown** the factory's tables are deleted when the unit stops, after the daemons but possibly before the VMs' QEMU processes (`machine.slice`) end: a brief unfiltered window, older than S4, wider with the separate daemons (no `libvirt-guests` by default). Left to a later slice: `Before=machine.slice`, or keeping the tables at shutdown.
  - **A layout changed after the firewall is installed** (on Fedora, `libvirtd.service` enabled later, as old guides say) isn't required by the new daemon until `vm-firewall` runs again: the rules still load at boot (`WantedBy=multi-user.target`), only the fail-closed link is missing. The runbook (S6) says to run `vm-firewall` again after changing libvirt's layout; requiring every libvirt daemon whose unit exists would change libvirtd hosts.
  - **Rules that fail to load** can't be repaired by `vm-firewall` alone on a host with the separate daemons (it reads the network through `virtqemud`, which then can't start), nor on a libvirtd host (VM-D10): the runbook (S6) says to put the file back by hand (or fix it), then start libvirt. Unlikely: `vm-firewall` writes the rules only after `nft --check` accepts them.
  - LNX-D9's "libvirt's units read rather than its binaries" is about `install-host`'s check of the daemon; the firewall's own reading is LNX-D6, bound in S4.
  ADR: none.
- LNX-D11 (by: agent, from the S4b risk review, confirmed as built by the user, 2026-12-27):
  - **virsh is read in the C locale** (its English messages are parsed), with a one-minute limit; a failed read is "unknown", never "inactive".
  - **A network or filter removed by hand** while its config package is installed stops `install-host` with the fix (`virsh net-define …`, or `dnf reinstall …`), never a reinstall that changes nothing. **A masked socket** stops too.
  - **Debian hosts** don't read these facts at all (dnf only).
  - **Left for later:** an inactive network is started but its autostart isn't turned back on (`net-autostart`); Debian's `ebtables` package name (the legacy one; whether Debian's `iptables` provides `ebtables` is to check on a Debian host); `nbs factory init` reaching `vm-firewall` while `install-host` still asks for another run (CMD).
  ADR: none.
- LNX-D12 (by: agent, from the S5 gate, confirmed as built by the user, 2026-12-27): LNX-R4's "unknown" (an sshd drop-in unreadable) stops the plan and asks for a run as root. A real run is always as root and reads every drop-in, so only a dry run without sudo meets it (on Fedora, where `sshd_config.d`'s files aren't world-readable, always). The `sshd.service` path applies outside the Debian family once the SSH service was observed; `sshd.socket` there stops (set up by hand). The drop-in's `After=` names both `libvirtd.service` and `virtnetworkd.service` (ordering against a unit not installed does nothing); the Fedora test checks it with `systemctl show`, never by a reboot. ADR: none.
- LNX-D13 (by: agent, from the S5 risk review; confirmed by the user, 2026-12-09): **sshd shared on purpose keeps the host's own login settings.** On the `sshd.service` path with sharing recognised, `10-nbs.conf` holds only `ListenAddress` (the bridge) and `AllowUsers factory`, which add up across files; VM-R6's four login settings (`AuthenticationMethods`, `PasswordAuthentication`, `KbdInteractiveAuthentication`, `PermitRootLogin`) keep the first value read, and in a 10- file they would apply to every user. `factory` stays key-only by itself: its password is locked, its shell is `git-shell`, its keys are restricted to the gate (the Fedora test checks the locked password and that the login settings don't change). Not shared, the file is VM-R6's, unchanged.
  - **`ssh.socket` shared on purpose, before `10-nbs.conf` exists, stops** (set up by hand): a wildcard `ListenAddress` beside the bridge's makes the socket fail (DEV-F5), and the login settings would apply to every user. Hosts already set up keep VM-R6's path.
  - **Not booted with systemd** (no `/run/systemd/system`): whether sshd is in use is "unknown", a stop. A masked `sshd.service` stops; `sshd-vsock.socket` counts as in use, `sshd-unix-local.socket` doesn't (local, root-only, made by systemd 256+ wherever sshd is installed).
  - **Shared on `0.0.0.0`, the factory adds no `ListenAddress`** (only `AllowUsers factory`): 0.0.0.0 reaches the bridge, and the bridge's own address beside it is bound first, so 0.0.0.0 fails (address in use) and the host's users are locked out. The Fedora run showed it: after the restart the test VM refused every connection off the bridge. With specific addresses, the bridge's is added as before.
  - **Before `sshd.service` restarts, `sshd -T` must be safe:** the factory's address on port 22, `AllowUsers factory`, and no IPv4 address beside `0.0.0.0` on the same port, whichever file sets them; otherwise nothing restarts.
  - **Answered (by: user, 2026-12-09), built (LNX-D15):** on a shared sshd, `factory` logs in from the VMs' subnet only (`AllowUsers factory@<the VMs' subnet>`), keeping it to the VMs (VM-R6's "for the VMs only"). Why: the risk is small, but nothing needs `factory` reachable from elsewhere.
  - **Sharing `sshd.service` is advised with `ListenAddress 0.0.0.0`:** sshd only logs the clash with the bridge's address, and 0.0.0.0 reaches the bridge also at boot; specific addresses would leave the bridge unbound until sshd restarts.
  - **Before `sshd.service` restarts:** `ssh-keygen -A` makes missing host keys, `sshd -t` checks, and `sshd -T` must show the bridge's `listenaddress` and `allowusers factory` (an `sshd_config` without `Include` of `sshd_config.d` would start sshd with the distribution's defaults).
  - **Left for later:** an `ssh.socket` host already set up that later gains a wildcard sharing drop-in without `ReusePort` (a later change of the factory's files would restart the socket into the clash); host keys made by `ssh-keygen -A` where `sshd-keygen.target` is missing aren't relabelled; a half-applied run (files written, restart failed) reads as converged on the next one (the same gap as on Ubuntu); `systemctl enable` makes an sshd started by hand permanent (the plan line says so).
  ADR: none.
- LNX-D14 (by: agent, LNX-S6, confirmed as built by the user, 2026-12-27): **factory's `.ssh` gets `ssh_home_t` only where SELinux enforces, and is checked through the folder and `authorized_keys`.**
  - **When:** SELinux enforcing, and the folder or `authorized_keys` (when it exists) isn't `ssh_home_t`: a local rule `semanage fcontext -a -t ssh_home_t '/var/lib/factory/\.ssh(/.*)?'`, then `restorecon -R`, after `managedPaths` made the folder. Checking the file too catches a `chcon` without `-R`.
  - **Permissive or disabled: no label** (LNX-R6 as written). Switching to enforcing later needs `install-host` again: the runbook says so. Alternative: label whenever SELinux is enabled (harmless), left for the user.
  - **Missing `semanage`:** `dnf` installs `policycoreutils-python-utils` with the other packages; `rpm-ostree` adds it to the same `rpm-ostree install` line as the missing commands (one reboot, LNX-D2); other managers stop with the package's name. An unreadable mode stops.
  - **The Fedora test's push** comes from a network namespace whose veth is a port of libvirt's bridge (LNX-R7), into a bare repo made at the forced command's path (a push needs no `add-project`, which needs GitHub). It waits for the new port to forward first: libvirt's bridge runs STP, and the first run's push failed with "No route to host" while the port was still learning.
  - **Left for later:** a rule already present with another type for the same path is replaced (`-m`); a broader local rule over `/var/lib/factory` stays, the more specific one wins for `.ssh`.
  ADR: none.
- LNX-D15 (by: user, 2026-12-09, answering LNX-D13's open point): **on a shared sshd, `factory` is allowed from the VMs' subnet only.** Why: a shared sshd serves every address of the host, and VM-R6's server is "for the VMs only": keys restricted to the gate and a locked password are not reason enough to accept factory's logins from the LAN or the internet.
  - The shared `10-nbs.conf` says `AllowUsers factory@<subnet>`, the subnet read from libvirt's network `default` (the same reading as HRLY-D10's, `vmNetwork`); the check before `sshd.service` restarts (LNX-D13) needs `sshd -T` to show that value exactly (OpenSSH prints it as written). A host shared before gets the new line, the check and a restart on the next `install-host` run.
  - **Shared, with the subnet unreadable, the plan stops** (by: agent, cautious; confirmed by the user, 2026-12-10): writing `AllowUsers factory` would allow every address again. Alternative: fall back to the bare line with a note.
  - **Not shared, unchanged** (VM-R6's `AllowUsers factory`): sshd listens on the bridge only there. Alternative, left for later: the subnet in both files, one line of code, but a change of every Ubuntu host already set up (a rewrite and a socket restart).
  - **Left for later** (from the risk review):
    - The user's own drop-in, read first, can undo the restriction: an `AllowUsers` pattern there that matches factory from anywhere (`*`, `f*`, `factory`) still lets it in, and the check still passes (it looks for the factory's value, not for the absence of a wider one). The runbook asks for the named accounts that log in today.
    - A host shared through `ssh.socket` that was set up before (VM-R6's file kept, LNX-D13) keeps the bare `AllowUsers factory`, while the user's `ListenAddress 0.0.0.0` reaches every address.
  ADR: none.
- LNX-D5 (by: agent, confirmed as built by the user, 2026-12-27): LNX-S1 and LNX-S2 build from `main`: they read facts and add a test file. The slices that change install-host's actions build on the top of the WS stack (`feat/ws-migrate-run`), or from `main` once it is merged. ADR: none.

## Rejected alternatives
- **One script per distribution:** rejected by ADR-0013, because the differences are few and local.
- **Containers on the host (toolbox, distrobox) for the factory's tools:** `libvirt` and `sshd` must run on the host itself.

## Slices
| ID | What | Requirements | Safe on main | Fedora check | Status |
|---|---|---|---|---|---|
| LNX-S1 | The host's facts read and shown in `install-host`'s plan | LNX-R1 | Usable alone: it only reads and reports | none yet | done (`feat/host-facts`) |
| LNX-S2 | The Fedora test environment; its first check: the facts on Fedora | LNX-R7 (first part) | Usable alone: an opt-in test file | the facts | done (`test/fedora-host`) |
| LNX-S3 | Packages: the commands completed, `dnf` with Fedora's names, `rpm-ostree` stops with its line | LNX-R2 | Usable alone: Debian hosts get only the added commands | `install-host`'s packages through `dnf` | done (`feat/host-packages`) |
| LNX-S4 | The firewall fail-closed with either daemon layout | LNX-R3 | Usable alone: `libvirtd` hosts unchanged | the unit required by `virtqemud` and `virtnetworkd` | done (`feat/firewall-daemons`) |
| LNX-S4b | libvirt's network, filter and units on Fedora, and `create-vm`'s other commands (LNX-D8, LNX-D9) | LNX-R2, LNX-R3 | Usable alone: Debian hosts already have them | `install-host` brings the network and the filter; the Fedora test no longer sets them up | done (`feat/fedora-libvirt-setup`) |
| LNX-S5 | The SSH server: an SSH server in use left alone on every family, and `sshd.service` hosts | LNX-R4, R5 | Usable alone: a host with `10-nbs.conf` is unchanged | `sshd -T`'s values, the unit's drop-in, a connection on the bridge address; `install-host`'s real run on Fedora, its `dnf` install included (LNX-D7) | done (`feat/ssh-server-any-host`) |
| LNX-S6 | SELinux labels for `factory`'s `.ssh`; the runbook | LNX-R6, R8 | Usable alone: no change where SELinux isn't enforcing | the labels, key login as `factory`, and the push through the gate from the namespace | done (`feat/selinux-runbook`) |

## Slicing rationale
- The facts come first: they are read-only, and each later slice acts on one of them.
- The Fedora test comes second, so each later slice is proven on Fedora in its own PR, not only by unit tests.
- The order follows what Fedora needs to get further:
  1. the packages, otherwise `install-host` stops at the missing commands;
  2. the firewall;
  3. the SSH server, otherwise the plan stops at "ssh.socket is disabled" and applies nothing;
  4. then the labels, with the key login and the push, which need all three.
- On the test VM, each slice checks only what the earlier ones make possible.

## Closing
