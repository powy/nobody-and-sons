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
- VM-R2: Sizes come from the config, per project with host defaults: vCPUs, memory, disk cap. Autostart on host boot (`design.md`).
- VM-R3: The VM's cloud-init seed sets its hostname, puts the user's own SSH *public* key on `agent` for the by-hand steps (Claude login), and generates the VM's push key inside the VM: the private key never leaves the VM. `create-vm` waits until the VM answers over SSH, records its host key in `<pool>/nbs-<project>.known_hosts` and copies the push key's public half to `<pool>/nbs-<project>.push.pub` (VM-D4).
- VM-R4: `ops/authorize-vm.mjs <project>` (root) adds that public key to `factory`'s `authorized_keys` as `restrict,command="/opt/nbs/bin/git-gate <project>" <key>` (HOST-D6). The gate accepts only `git-receive-pack` and `git-upload-pack` on `<root>/<project>.git`, then runs `git-shell -c`; anything else is refused and logged.
- VM-R5: The host firewall (invariant: the firewall is on the host) lets the VM reach the internet freely (VM-Q1, ADR-0005) and blocks the rest: to the host, only DNS and DHCP from libvirt and SSH to the host's bridge address; nothing to the LAN; nothing to the other VMs.
- VM-R6: An SSH server on the host accepts the VMs on the libvirt bridge only (VM-Q2), with `factory` as the only user they can reach.
- VM-R7: `ops/provision-vm.mjs <project> [--dry-run]` runs on the host as the user, over SSH to `agent@<vm>` (VM-Q5), once the VM's key is authorized (VM-R4): it clones the project from the bare repo (`factory@<host bridge>:<root>/<project>.git`), runs `mise trust` and `mise install` in it (the project declares its own runtimes; the dotfiles give only the shared tools, IMG-R9), installs the project kit if the repo lacks it, and checks the result. Each step is skipped when already done, so a run after a partial failure resumes. Its output is kept in a log file on the host. Test keys only, by hand (`design.md`).
- VM-R9: Claude login is done once by hand per VM (`ssh agent@<vm>`, then `claude`, `/login`; `design.md`). `provision-vm` then proves Claude works with one tiny headless call (`claude -p`), not just that the command exists; before the login it reports the login as the remaining manual step.
- VM-R8: Everything idempotent with `--dry-run`, plan and apply split, like HOST and IMG.

## Open questions
Ordered by cost of being wrong.

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| VM-Q1 | How to limit HTTPS to an allowlist of domains (Claude API, Ubuntu, npm, PyPI, Docker Hub, nodejs.org, downloads.claude.ai)? Firewalls see IP addresses, and these services sit behind CDNs whose addresses change. | An HTTP(S) proxy on the host with a domain allowlist (CONNECT to port 443 only; e.g. tinyproxy, packaged in Ubuntu), and a host firewall that drops everything else from the VMs. Tools in the VM get `HTTPS_PROXY`. Needs an ADR. | Alternative: nftables sets filled by resolving the domains periodically: no proxy, but CDN addresses drift and some tools ignore it badly. Changing later means a new firewall and proxy setup: medium. | Open internet, no allowlist; host, LAN and other VMs blocked (VM-D3, ADR-0005). | User: an allowlist restricts the agent too much for current use; it is for sensitive projects, not a priority. |
| VM-Q2 | The host has no SSH server today (`sshd` not installed). Installing it opens port 22. | Install `openssh-server` through `install-host`, listening only on the libvirt bridge address (`ListenAddress 192.168.122.1`), `AllowUsers factory`, no password authentication. Your own access to the host is unchanged (no SSH from the LAN). | If you want SSH from the LAN to the host for yourself too: a second `ListenAddress` and `AllowUsers` entry, small. | | |
| VM-Q3 | `ufw` is active on the host and libvirt adds its own NAT rules. Where do the VM rules go? | A dedicated nftables table (`inet nbs`) with a forward chain on the bridge, loaded by a systemd unit after libvirt; `ufw` is left alone. Needs a careful test on a throwaway VM. | If the two interfere: move the rules into `ufw`'s before-rules, or switch libvirt to its nftables backend. | | |
| VM-Q4 | VM sizes for the first project on this host (11 GiB RAM, i7 920)? | 2 vCPU, 4 GiB RAM, 40 GiB disk cap. | Too small for a project's Docker tests: change three numbers. | 4 vCPU, 4 GiB RAM, 40 GiB disk, configurable per project | User's original VM plan. Two VMs use 8 of the host's 11 GiB. |
| VM-Q5 | How does the user reach the VM for the Claude login? | `ssh agent@<vm address>` from the host with the user's own key (VM-R3); no password anywhere. | If you prefer `virsh console`: a temporary password through the seed, removed after. | | |
| VM-Q7 | `factory`'s login shell is `git-shell`, so sshd runs a key's forced command as `git-shell -c "git-gate <project>"`. `git-shell` runs only Git commands, or custom ones from `~factory/git-shell-commands/`, a folder HOST-R4 forbids today. | Allow that folder, owned by root, holding exactly `git-gate` and `no-interactive-login` (which makes `git-shell` refuse interactive use, as `git-shell`'s manual describes); HOST-R4 and `install-host` check for exactly these two files instead of the folder's absence. Keeps `git-shell` as the shell, so a key without `command=` still gets nothing but Git. | Alternative: give `factory` `/bin/sh` and rely on `restrict,command=` alone: simpler, but a key added by mistake without `command=` would get a shell. | | |
| VM-Q6 | Which repo is the first project? (`todo.md`: still to be chosen.) | None yet: the scripts take any project declared in `config/hosts/<host>.json`. | Nothing to change. | | |

## Decisions (draft)
- VM-D1 (by: agent): The VM's push key is generated inside the VM and only its public half comes out (status disk, as IMG-D1). Why: no private key ever exists on the host or in a seed file. ADR: none.
- VM-D4 (by: agent, from S2): The push key's public half is read over SSH with the user's own key, not from a status disk. Why: the VM keeps running (a status disk is read back only once the VM stops), and SSH to the VM is needed anyway for the user. The VM's host key is trusted on first contact, on the host's own libvirt bridge. ADR: none.
- VM-D2 (by: agent): VM disks are overlays on a base image file that is never changed (`design.md`), so several VMs share it and a new base image never affects existing VMs. Why: disk space and the "new file, never in place" rule. ADR: none.
- VM-D3 (by: user, VM-Q1): VMs have open internet access; the host firewall blocks the host (except SSH to `factory`), the LAN and the other VMs. Why: an allowlist restricts the agent too much for current use; it stays the option for a sensitive project. ADR: [ADR-0005](../adr/0005-vm-open-internet.md).

## Rejected alternatives
- A domain allowlist through a proxy on the host (VM-Q1): too restrictive for current use (ADR-0005).
- A firewall inside the VM: the agent is root there (`design.md`).
- Copying the base image per VM: 20 GiB each instead of the overlay's few GiB.

## Slices (draft)
| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| VM-S1 | Git gate and `authorize-vm` | VM-R4 | Usable alone: no key yet | | | todo |
| VM-S2 | `create-vm`: overlay disk, seed, first boot, public key | VM-R1–R3, R8 | Usable alone | not pushed yet (branch `feat/create-vm`) | none | in progress |
| VM-S3 | Host SSH server on the bridge and firewall | VM-R5, R6 | Usable alone, tested on a throwaway VM first | | | todo |
| VM-S4 | `provision-vm`: project checkout, project runtimes, kit, Claude check | VM-R7, R9 | Usable alone | | | todo |

### Slicing rationale
The gate is the security boundary and testable alone (like HOST-S1). VM creation needs no root. The network slice touches the host's firewall: it comes last among the host pieces and is tried on a throwaway VM before the project's.

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| VM-R4 | unit (gate rules), integration (gate with `git-shell` in a scratch folder) | |
| VM-R1–R3 | unit (plan, seed content); first real VM by the user | |
| VM-R5, R6 | throwaway VM: allowed and refused destinations | |

## Closing
