# VM: The first project VM

Scope: vm
Status: draft (questions open, written overnight without the user)

## Goal
Create, with a few commands, the VM where one project's agents work, from the latest base image: its capped disk, its identity, its only way out (Claude API, package registries, `git` to the host), its push access restricted to its own project's bare repo, and the project checked out with the project kit installed. Step 4 of `docs/todo.md`.

## Non-goals
- The director, the hourly service, log pulling (steps 6 and 7).
- Several VMs per project, or VM migration between hosts (`design.md`: a project lives on one host).
- Automating the Claude login: done once by hand per VM (`design.md`).

## Requirements (draft)
- VM-R1: `ops/create-vm.mjs <project> [--image <file>] [--dry-run]` runs as the user (group `libvirt`). It creates `nbs-<project>` from the newest `nbs-base-*.qcow2` of the pool (or `--image`): a qcow2 overlay with that image as backing file, capped at the project's disk size, with discard enabled. It never changes the base image and never recreates an existing VM.
- VM-R2: Sizes come from the config, per project with host defaults: vCPUs, memory, disk cap. ~~Autostart on host boot (`design.md`).~~ (removed: the host can't hold all VMs at once, VM-D19.) No autostart: the user starts the VM.
- VM-R3: The VM's cloud-init seed sets its hostname, puts the user's own SSH *public* key on `agent` for the by-hand steps (Claude login), and generates the VM's push key inside the VM: the private key never leaves the VM. `create-vm` waits until the VM answers over SSH, records its host key in `<pool>/nbs-<project>.known_hosts` and copies the push key's public half to `<pool>/nbs-<project>.push.pub` (VM-D4).
- VM-R4: `ops/authorize-vm.mjs <project>` (root) adds that public key to `factory`'s `authorized_keys` as `restrict,command="git-gate <project> <root>" <key>` (HOST-D6). `git-shell` runs `git-gate` from `~factory/git-shell-commands/` (VM-Q7), installed by `install-host`. The gate accepts only `git-receive-pack` and `git-upload-pack` on `<root>/<project>.git`, then runs `git-shell -c`; anything else is refused and logged. (The merged gate prints the reason on the VM's terminal only: logging refusals on the host is still to do.)
- VM-R5: The host firewall (invariant: the firewall is on the host) lets the VM reach the internet freely (VM-Q1, ADR-0005) and blocks the rest: to the host, only DNS and DHCP from libvirt and SSH to the host's bridge address; nothing to the LAN; nothing to the other VMs.
- VM-R6: An SSH server on the host accepts the VMs on the libvirt bridge only (VM-Q2), with `factory` as the only user they can reach. `install-host` sets it up once libvirt's network exists (VM-D17).
- VM-R7: `ops/provision-vm.mjs <project> [--dry-run]` runs on the host as the user, over SSH to `agent@<vm>` (VM-Q5), once the VM's key is authorized (VM-R4): it clones the project from the bare repo (`nbs-host:<root>/<project>.git`: the alias `create-vm` writes in the VM for `factory@<host bridge>` with the push key), runs `mise trust` and `mise install` in it (the project declares its own runtimes; the dotfiles give only the shared tools, IMG-R9; commands run through an interactive login shell, `bash -lic`, because the dotfiles put `claude`, `mise` and `node` on the PATH only there), installs the project kit if the repo lacks it, and checks the result. Each step is skipped when already done, so a run after a partial failure resumes. Its output is kept in a log file on the host. Test keys only, by hand (`design.md`).
- VM-R9: Claude login is done once by hand per VM (`ssh agent@<vm>`, then `claude`, `/login`; `design.md`). `provision-vm` then proves Claude works with one tiny headless call (`claude -p`), not just that the command exists; before the login it reports the login as the remaining manual step.
- VM-R8: Everything idempotent with `--dry-run`, plan and apply split, like HOST and IMG.
- VM-R10: `ops/pull-vm-logs.mjs <project> [--dest <folder>] [--dry-run]` runs on the host as the user, by hand, until the hourly service exists (step 6). It copies from the running VM, over SSH as `agent`, into `<root>/archive/<project>/` (or `--dest`):
- VM-R11 (draft, IMG-S5): `provision-vm` puts the factory's Claude settings (IMG-R15) in an existing VM: its probe reads the managed settings' hash, whether `~/.claude/settings.json` holds `blockReadsOutsideWorkingDirectories`, and env-guard's unattended answer; a different file is replaced (root, 644, with `sudo -n`), the key is removed as agent, both before the Claude check; an answer other than `deny` is a note naming the kit's env-guard to bring into the dotfiles (IMG-D5). Done, a second run plans nothing for them.
- VM-R12 (draft, VM-S5, goal of 2026-12-06): `provision-vm` writes a default `~/director/<project>/goals.md` in the VM when there is none (`docs/todo.md`): the folder made if missing, never over a file or through a link (a temporary file linked into place with `ln -T`); it names the project, says the file is the user's, holds the two sections the director reads (goals in priority order, the project's rules) and no goal, so the director has nothing to start until the user writes one (the director reads the raw file: no example goal either, even in a comment); before the Claude check (which fails until the login); written as agent, private (folder 700, file 600, like nbs-log-serve's, HRLY-D7), whole or not at all; a note says where to write the goals. A goals.md already there is never touched. The director, finding no goal, writes so in `progress.md` and stops the loop (`skills/director/SKILL.md`, Start step 4).
- VM-R13 (draft, VM-S6, goal of 2026-12-06, from the VM-S3a review): `create-vm` puts libvirt's `clean-traffic` network filter on each new VM's interface (`filterref`): no forged MAC, IP or ARP toward the host or another VM. Without the filter in libvirt (its nwfilter driver) or when it can't be read, nothing is created. An existing VM is never changed (VM-R1): one without the filter gets a note with the way to add it (`virsh edit`, then a restart of the VM). Its address is learned only from a DHCP answer of libvirt's own server (`CTRL_IP_LEARNING=dhcp`, `DHCPSERVER` = the host's address), never from the first packet the VM sends (libvirt's default, which a root in the VM could forge before its DHCP). libvirt applies the filter with `ebtables` and `iptables`: without them nothing is created. The test host checks a forged source address doesn't reach the host. The build VM stays unfiltered: transient, it runs only the factory's cloud-init, with no agent and no project (the host firewall still applies). Static addresses in a VM are blocked (nothing in the factory uses them). Known limits: (1) a VM still chooses among libvirt's DHCP leases: a root in it can ask for any free address, or another VM's (dnsmasq knows clients by client-id), and hold several; impact: denial of service between VMs only, since nothing on the host trusts a VM's address (keys, pinned host keys, `domifaddr` by MAC); each VM has its own machine-id (the image clears it), so no shared DUID. An unfiltered guest on the network (the build VM, or a VM made before VM-R13 that only got the note) could answer DHCP in the host's place. (2) Where iptables and ebtables are the nft versions, a restart of the distribution's nftables service (its config starts with `flush ruleset`) removes libvirt's filter rules: the VM runs unfiltered until libvirt (libvirtd or virtnwfilterd) restarts or the VM is shut down and started again (a reboot from inside isn't enough). (3) libvirt keeps the learned addresses across its own restart (`/run/libvirt/network/nwfilter.leases`); a lease that expired meanwhile blocks the VM's traffic until its next DHCP exchange (within the hour). Not checked on the test host: the test checks the domain's parameters and a forged source address, not that learning comes from DHCP.
- VM-R14 (draft, VM-S7, goal 2b of 2026-12-07): the director's folder `~/director/<project>/` in the VM is a git repo of its own, so its timeline is readable (`git log`: when each task started, how its lists changed). `provision-vm` makes it when the folder has no `.git`, as agent, after the default goals.md (VM-R12): its own identity (`director (nbs-<project>)`, `director@nbs-<project>.invalid`; never the user's, which the dotfiles may set globally) and a first commit of what the folder holds; made whole or not at all (built in a temporary git folder renamed to `.git` last; a cut-off run's leftover is removed first); no remote. A `.git` already there (made here, or the user's own) is never touched, and `provision-vm` never commits after the first. The director commits the folder at every loop (`skills/director/SKILL.md`), and first commits a change it didn't make (the user's, over SSH) with a message saying so. It reaches the host with the hourly copy, `.git` included (the folder is one of the modules it serves, HRLY-R6), never through the gate.
  - `~/.agent-workflow/logs/` into `vm-logs/agent-workflow/`;
  - `~/.claude/projects/` (Claude Code's raw transcripts) into `vm-logs/claude/`;
  - `~/director/<project>/` into `state/`.

  The plan prints the exact `rsync` commands, and `--dry-run` doesn't contact the VM. Rules: VM-D9.

## Open questions
Ordered by cost of being wrong.

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| VM-Q1 | How to limit HTTPS to an allowlist of domains (Claude API, Ubuntu, npm, PyPI, Docker Hub, nodejs.org, downloads.claude.ai)? Firewalls see IP addresses, and these services sit behind CDNs whose addresses change. | An HTTP(S) proxy on the host with a domain allowlist (CONNECT to port 443 only; e.g. tinyproxy, packaged in Ubuntu), and a host firewall that drops everything else from the VMs. Tools in the VM get `HTTPS_PROXY`. Needs an ADR. | Alternative: nftables sets filled by resolving the domains periodically: no proxy, but CDN addresses drift and some tools ignore it badly. Changing later means a new firewall and proxy setup: medium. | Open internet, no allowlist; host, LAN and other VMs blocked (VM-D3, ADR-0005). | User: an allowlist restricts the agent too much for current use; it is for sensitive projects, not a priority. |
| VM-Q2 | The host has no SSH server today (`sshd` not installed). Installing it opens port 22. | Install `openssh-server` through `install-host`, listening only on the libvirt bridge address (`ListenAddress 192.168.122.1`), `AllowUsers factory`, no password authentication. Your own access to the host is unchanged (no SSH from the LAN). | If you want SSH from the LAN to the host for yourself too: a second `ListenAddress` and `AllowUsers` entry, small. | Default taken in VM-S1/S3b (VM-D17). To confirm. | Default: the host had no SSH server, so nothing the user relies on changes. |
| VM-Q3 | `ufw` is active on the host and libvirt adds its own NAT rules. Where do the VM rules go? | A dedicated nftables table (`inet nbs`) with a forward chain on the bridge, loaded by a systemd unit after libvirt; `ufw` is left alone. Needs a careful test on a throwaway VM. | If the two interfere: move the rules into `ufw`'s before-rules, or switch libvirt to its nftables backend. | Own nftables tables (`inet nbs_vm`, `bridge nbs_vm`) loaded by `nbs-vm-firewall.service` before the network and libvirt (VM-D10) | Checked on the host (2026-12-02): `ufw` is installed but disabled (`ENABLED=no`); libvirt and Docker keep their own rules. VM-to-VM traffic is bridged, not routed, so it needs a bridge-family table. Approved by the user at the VM-S3a gate (2026-12-02). |
| VM-Q4 | VM sizes for the first project on this host (11 GiB RAM, i7 920)? | 2 vCPU, 4 GiB RAM, 40 GiB disk cap. | Too small for a project's Docker tests: change three numbers. | 4 vCPU, 4 GiB RAM, 40 GiB disk, configurable per project | User's original VM plan. Two VMs use 8 of the host's 11 GiB. |
| VM-Q5 | How does the user reach the VM for the Claude login? | `ssh agent@<vm address>` from the host with the user's own key (VM-R3); no password anywhere. | If you prefer `virsh console`: a temporary password through the seed, removed after. | `ssh agent@<vm>` with the user's key | Default, used for the first VM (2026-12-02). |
| VM-Q7 | `factory`'s login shell is `git-shell`, so sshd runs a key's forced command as `git-shell -c "git-gate <project>"`. `git-shell` runs only Git commands, or custom ones from `~factory/git-shell-commands/`, a folder HOST-R4 forbids today. | Allow that folder, owned by root, holding exactly `git-gate` and `no-interactive-login` (which makes `git-shell` refuse interactive use, as `git-shell`'s manual describes); HOST-R4 and `install-host` check for exactly these two files instead of the folder's absence. Keeps `git-shell` as the shell, so a key without `command=` still gets nothing but Git. | Alternative: give `factory` `/bin/sh` and rely on `restrict,command=` alone: simpler, but a key added by mistake without `command=` would get a shell. | Default: the root-owned folder with exactly these two files (HOST-R4 changed). | User (2026-12-03): a key added without `command=` still gets nothing but Git. |
| VM-Q6 | Which repo is the first project? (`todo.md`: still to be chosen.) | None yet: the scripts take any project declared in `config/hosts/<host>.json`. | Nothing to change. | picaron-website | User (2026-12-02): the first real project. Declared in the host file outside the engine repo (INST). |

## Decisions (draft)
- VM-D1 (by: agent): The VM's push key is generated inside the VM and only its public half comes out (status disk, as IMG-D1). Why: no private key ever exists on the host or in a seed file. ADR: none.
- VM-D4 (by: agent, from S2): The push key's public half is read over SSH with the user's own key, not from a status disk. Why: the VM keeps running (a status disk is read back only once the VM stops), and SSH to the VM is needed anyway for the user. The VM's host key is trusted on first contact, on the host's own libvirt bridge. ADR: none.
- VM-D2 (by: agent): VM disks are overlays on a base image file that is never changed (`design.md`), so several VMs share it and a new base image never affects existing VMs. Why: disk space and the "new file, never in place" rule. ADR: none.
- VM-D3 (by: user, VM-Q1): VMs have open internet access; the host firewall blocks the host (except SSH to `factory`), the LAN and the other VMs. Why: an allowlist restricts the agent too much for current use; it stays the option for a sensitive project. ADR: [ADR-0005](../adr/0005-vm-open-internet.md).

- VM-D5 (by: agent, from the first VM): `create-vm` logs in with `BatchMode`, so a key with a passphrase must already be in ssh-agent. When it isn't, `create-vm` stops before creating anything and says to run `ssh-add`. `SSH_AUTH_SOCK` is passed to the tools it runs, and its ssh calls never forward the agent (`ForwardAgent=no`, also in the printed `~/.ssh/config` entry).
  While it waits, each kind of SSH error is explained once (a refused key, a changed host key), and the wait goes on. A refused key is normal for a moment: sshd answers before the first-boot script installs the user's key.
  Why: the first run waited silently on an empty agent, and the cleaned tool environment hid the agent anyway. ADR: none.
- VM-D6 (by: user, 2026-12-02): To change the user's key on an existing VM, re-seed it rather than recreate it:
  1. shut the VM down;
  2. write a new seed with the new key and a new instance ID;
  3. start it: cloud-init sees a new instance and reruns the first-boot script, which rewrites `authorized_keys` and keeps the push key;
  4. the VM's SSH host keys change, so record them again with `ssh-keyscan`.

  Why: no deletion, and the VM keeps its work. Done by hand on the first VM; a script option is in `todo.md`. ADR: none.
- VM-D7 (by: agent, 2026-12-02): Until the gate, the host's SSH server and `provision-vm` exist (VM-S1, S3, S4), the first VM gets its code by a push from the user's checkout over SSH: `vm` remote, `receive.denyCurrentBranch updateInstead` in the VM. Work comes back by `git fetch vm` on the host. The director never commits on the VM's `main`, so the user's push to it never lands in the middle of its work. Why: the VM still holds no GitHub credential and pushes nowhere; it starts the first project today. The bare repo replaces it. ADR: none.
- VM-D8 (by: user, 2026-12-02): The project director is a skill (`skills/director/`) started by `nbs-director` in tmux (`claude '/loop /director'`). The launcher prints each command it runs.
  - It never stops to wait: gates are pre-approved, decisions are logged as "to confirm", and a stuck task is parked with a question while the director moves on.
  - The user interrupts it by hand for meetings.
  - Its files (the user's `goals.md`, its `progress.md`) live in `~/director/<repo>/` in the VM, never in the project repo.

  - It follows the feature agent autonomy rules of `design.md`, applied without waiting: reversible choices take the most cautious option; high-impact ones (data model, security, major dependency, contract) are parked; red tests are approved by the `arbiter` agent. The personal "When to stop" list becomes "never, without asking", where a task is parked instead of waiting.
  - **V1 interim:** `design.md` describes a service relaunching the director headless, with a fresh context each turn. Until the hourly service exists, one interactive session runs `/loop` in tmux (`todo.md`: "V1 works without a host orchestrator").
  - **No quota is enforced by a script yet:** usage is bounded only by the Claude subscription. This is an open point against the invariant "quota rules are enforced by the loop script".
  - `nbs-director` is bash, not Node, because it is a tmux launcher that runs only inside the Linux VM.

  Why: the user wants it to keep working unattended, and the brief and the director's state are not part of the project. ADR: none.

- VM-D9 (by: agent, 2026-12-02, after review): `pull-vm-logs` copies only, from the host side ("raw logs are never deleted or rewritten"; "VMs never write to the archive"). The VM is treated as hostile.
  - No `--delete`, on either side.
  - A file that changed on the VM is copied again. The archive's previous copy moves to `history/<UTC stamp to the second>/`, outside the trees the VM writes into, so the VM can't choose or forge backup names. A run stops if its history folder already exists.
  - Symbolic links are skipped, and files over 200 MB are skipped and named. `--no-inc-recursive` and `--timeout=120` are set.
  - SSH options are shared with `create-vm` (VM-D5): batch mode, the recorded host key, nothing forwarded, keep-alives so a stalled VM ends the run.
  - rsync exits 23 and 24 (unreadable or vanished files) don't stop the other copies; the run ends with exit 1 after a 23.
  - **Trust assumption:** the host's rsync has the January 2025 fixes for malicious servers (CVE-2024-12084–12088, 12747). Ubuntu 24.04's `3.2.8-0ubuntu0.24.04.1` has them (its changelog lists them).
  - **Disk:** a VM can still fill the archive with many files under the cap, or by touching files so that each run keeps one more copy. Today the run only stops below 5 GiB free. A separate filesystem or a quota for `<root>/archive` belongs to step 6.
  - **Layout:** `archive/<project>/` gets `vm-logs/agent-workflow/`, `vm-logs/claude/`, `state/` and `history/`. `design.md` shows `state/` only; its layout is updated with an ADR when step 6 settles the final archive layout.
  - It runs as the user, not `factory`, until the hourly service exists. `--dest` works before `install-host` has made `<root>/archive/`.

  Why: the user wants a log backup before step 6, and nothing in the VM is backed up today. ADR: none.

- VM-D10 (by: agent, approved by the user at the VM-S3a gate, 2026-12-02): The VM firewall is two nftables tables owned by the factory, written by `sudo node ops/vm-firewall.mjs` to `/etc/nbs/vm-firewall.nft` and loaded by `nbs-vm-firewall.service`. The unit is a oneshot ordered before `network-pre.target` and `libvirtd`, after `nftables.service`, and required by `libvirtd`. It fails closed: when the rules can't be loaded, libvirt doesn't start, so no VM runs unfiltered.
  - `inet nbs_vm`: from `virbr0`, the host accepts replies to its own connections, then only its bridge address (and the DHCP broadcast) for DNS, DHCP and SSH. Through the host, private and reserved IPv4 ranges (the LAN, Docker's networks) and all IPv6 are dropped.
  - `bridge nbs_vm`: frames from one VM to another on `virbr0` are dropped.
  - The chains only drop, with `policy accept`. The `inet` chains run at `filter - 10`, the bridge chain at `filter`; a drop is final at any priority. What they don't drop is still decided by libvirt's NAT rules and Docker's, which stay untouched; nothing flushes the ruleset.
  - The file declares, deletes and re-creates the factory's tables in one `nft -f` transaction, so a reload (`ExecReload`) never leaves a gap, and a failed load keeps the old rules. New rules are checked with `nft --check` before they reach their path. `--remove` stops the unit alone (libvirt keeps running), which deletes the tables.

  Why: ADR-0005 (open internet, nothing else); `ufw` is disabled on this host; a table of its own is independent of the firewall backend libvirt uses. ADR: [ADR-0005](../adr/0005-vm-open-internet.md).

- VM-D11 (by: user, 2026-12-02, from the VM-S3a review): The firewall also drops VM traffic to the network's own public address. The home router serves its admin page to traffic that comes back in through NAT hairpin; VM traffic is masqueraded as the host, so the private-range drop can't see it.
  - `vm-firewall` looks the address up at each run (one DNS query to OpenDNS) and writes it into the rules file, which only root reads.
  - If the ISP changes the address, run `vm-firewall` again (a timer can come later). When the lookup fails, the plan says the hairpin stays open.

  Why: probed from the first VM, the router's admin page answered on the public address. ADR: none.

- VM-D12 (by: agent, from S4, to confirm): Before its first clone, the VM gets the host's SSH key pinned in `~/.ssh/known_hosts` at the bridge address, read by `provision-vm` from `/etc/ssh/ssh_host_ed25519_key.pub` on the host. Never trust on first use: the VM is the less trusted side, and the host's key is right there. Until the host's SSH server exists (VM-S3b), that file is missing and `provision-vm` stops before the clone, saying so. ADR: none.
- VM-D13 (by: agent, from S4, to confirm): `provision-vm` reads the VM's state with one read-only SSH call, also with `--dry-run`, and plans only what is missing. Unlike `pull-vm-logs`, whose dry run doesn't contact the VM: here the plan depends on the VM's state, and a dry run that can't say what it would do is of no use. ADR: none.
- VM-D14 (by: agent, from S4, to confirm): The project kit counts as installed when the checkout has `AGENTS.md`. The kit's installer never overwrites a file; the files it adds are left uncommitted in the VM's checkout, for a branch (the director never commits on `main`, VM-D7). The project's runtimes are installed by `mise` only once the checkout exists, so a fresh VM needs a second run for them. ADR: none.
- VM-D15 (by: agent, from S4, to confirm): The log of each run is `~/.local/state/nbs/provision-vm/<project>-<UTC stamp>.log` on the host (`$XDG_STATE_HOME` when set). The project's archive folder belongs to `factory` and isn't writable by the user. ADR: none.

- VM-D16 (by: agent, from the S4 review, to confirm): Text that comes from a VM is made printable before it reaches the user's terminal or a log: control characters other than newline and tab, carriage return included, become `?` (`printable` in `ops/lib/vm-content.mjs`). Values the probe reads are accepted only as short printable ASCII. Each step that runs in the VM has a time limit and an output cap of 10 MiB, past which it is stopped. Why: the agent is root in the VM (VM-D9), so its output could carry escape sequences that write to the user's clipboard or rewrite printed lines, and the log replays them later. ADR: none.

- VM-D17 (by: agent, from VM-S1/S3b, to confirm): `install-host` sets up the VMs' SSH server (VM-R6, VM-Q2):
  - `/etc/ssh/sshd_config.d/10-nbs.conf`: `ListenAddress <bridge address>`, `AllowUsers factory`, public keys only, no root login. Named `10-` because sshd keeps the first value it reads, and the distribution's files come later.
  - It is written before `openssh-server` is installed, so sshd never starts open to the LAN.
  - On Ubuntu 24.04, `ssh.socket` listens in sshd's place; systemd's generator turns `ListenAddress` into the socket's address. A drop-in (`ssh.socket.d/10-nbs.conf`) sets `FreeBind=yes`: at boot the socket starts before libvirt creates the bridge, and would otherwise fail.
  - Both files, and the gate's two files (VM-Q7), are managed (HOST-R6): a changed one is put back to the factory's version. SSH for the user goes in another file of `sshd_config.d`: a second `ListenAddress` and `AllowUsers <you>` (sshd adds up `ListenAddress` and `AllowUsers` lines across files).
  - A host where `ssh.socket` was disabled on purpose stops the script: it is never switched back to socket activation.
  - The config is checked with `sshd -t` before the restart; the restart stops `ssh.service` first, because a running sshd keeps the settings it started with.
  - Until libvirt's network exists, the plan only notes that the next run will do it.
  - Debian without socket activation is not handled: the host runs Ubuntu.

  Why: the factory's only use of sshd is the VMs' push and fetch; the firewall (VM-R5) already limits the VMs to SSH on the bridge address. ADR: none.

- VM-D18 (by: agent, from VM-S1): `authorize-vm` appends the key line once. It stops, and leaves the file to the user, when the same key is already there with another restriction, or another key is already restricted to the same project (a recreated VM). Why: the script never removes a key; a removed key cuts a VM off, a wrong one opens a repo. ADR: none.
- VM-D19 (by: user, 2026-12-03): New VMs are created without autostart; the user starts the one they work on. Why: the host (about 11.7 GiB) can't hold all VMs at once, and one VM runs at a time while the factory is worked on (DEV-Q1). ADR: ADR-0009.

## Rejected alternatives
- A domain allowlist through a proxy on the host (VM-Q1): too restrictive for current use (ADR-0005).
- A firewall inside the VM: the agent is root there (`design.md`).
- Copying the base image per VM: 20 GiB each instead of the overlay's few GiB.

## Slices (draft)
| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| VM-S1 | Git gate and `authorize-vm` | VM-R4 | Usable alone: no key yet | gate: merged; `authorize-vm` and the gate's install: #19 | [report](../reports/VM/S1-S3b_2026-12-03-0233Z_vm-ssh-access.md) | merged, not run on the host |
| VM-S2 | `create-vm`: overlay disk, seed, first boot, public key | VM-R1–R3, R8 | Usable alone | #8; follow-ups in this PR (VM-D5) | none; [report](../reports/2026-12-02-1300Z_director-vm.md) | done |
| VM-S3a | Host firewall for the VMs (`ops/vm-firewall.mjs`) | VM-R5 | Usable alone: removable with `--remove`; probed from the running VM | branch `feat/vm-firewall` | [report](../reports/VM/S3a_2026-12-02-2200Z_vm-firewall.md) | applied on the host, PR open |
| VM-S3b | Host SSH server on the bridge, `factory` only | VM-R6 | Built with VM-S1's install: nothing to reach before the gate exists | #19, with VM-S1 | same report as VM-S1 | merged, not run on the host |
| VM-S4 | `provision-vm`: project checkout, project runtimes, kit, Claude check | VM-R7, R9 | Usable alone: stops before the clone until `install-host` and `authorize-vm` have run on the host | #17 | [report](../reports/VM/S4_2026-12-02-1619Z_provision-vm.md) | PR open |
| VM-S5 | `provision-vm`: the director's default goals.md | VM-R12 | Usable alone | branch `feat/director-default-goals` (from IMG-S5) | none | reviewed (1 round + arbiter); test host before merge |
| VM-S6 | `create-vm`: libvirt's clean-traffic filter on each VM | VM-R13 | Usable alone: new VMs only; existing ones get a note | branch `feat/vm-traffic-filter` (from VM-S5) | none | reviewed (2 rounds + arbiter); test host passed 25/25 (2026-12-07, two test fixes approved by the arbiter) |
| VM-S7 | `provision-vm` and the director skill: the director's folder under git | VM-R14 | Usable alone: new and existing VMs at their next provision-vm | branch `feat/director-folder-git` (from VM-S6) | none | built; review and test host next |

### Slicing rationale
The gate is the security boundary and testable alone (like HOST-S1). VM creation needs no root. The network slice touches the host's firewall: it is tried with a throwaway VM. It was split (2026-12-02): the firewall comes first, because a project VM already runs unattended with LAN access; the SSH server waits for the gate, the only thing it serves.

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| VM-R4 | unit (gate rules), integration (gate with `git-shell` in a scratch folder) | `ops/gate/git-gate.test.mjs`, `ops/lib/vm-access-plan.test.mjs` |
| VM-R6, VM-Q7 | unit (plans); first real run of `install-host` by the user, `--dry-run` first | `ops/lib/vm-access-plan.test.mjs`, `ops/lib/install-host-plan.test.mjs` |
| VM-R1–R3 | unit (plan, seed content); first real VM by the user | |
| VM-R5, R6 | throwaway VM: allowed and refused destinations | |

## Closing
