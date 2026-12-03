# ADR-0008: The nbs dev VM is a project with a test-host profile

- **Status:** proposed
- **Date:** 2026-12-03
- **Related:** refines ADR-0007 (its consequence "integration tests that need libvirt run on the host by the user until the VM gets nested virtualization"); ADR-0005; spec to write (`docs/todo.md`)

## Context
ADR-0007 moved the factory's development into its own VM, `nbs-nobody-and-sons`, called the nbs dev VM here (glossary). But most of the factory is infrastructure: the host install (`factory` account with `git-shell`, `/srv/nbs`, bare repo, `pre-receive` hook), `build-base-image`, `create-vm`, `provision-vm`, the gate, the VM firewall. An agent in a VM without libvirt writes that code without ever running it; its only feedback is the user's run on the host, twice a day at best.

Found on 2026-12-03: nested virtualization is already available. The host kernel allows it (`kvm_intel nested=Y`) and `create-vm` starts every VM in `host-passthrough` CPU mode (virt-install's default, not pinned), so every VM sees VMX. The nbs dev VM can run KVM; it lacks libvirt, a host copy and room.

The nbs dev VM is also the most sensitive project: its output becomes the factory, which the user runs on the host next to the secrets and libvirt.

## Decision
- The nbs dev VM differs from other projects in **capabilities and resources** only:
  - libvirt and nested KVM inside, to build base images and create test VMs;
  - a **host copy** inside: its own `factory` user, root folder, bare repo, gate and firewall, with test VMs pushing to it;
  - the memory and disk these need.
- This profile is **configuration of that project**, not a second kind of VM: one code path in `create-vm` and `provision-vm`, the differences readable in one place of the host config.
- Nothing else differs: a director may run on it, and the orchestrator never schedules work on it (ADR-0007).
- Its **trust boundaries are the same as every project's**: no credential in the VM (no GitHub token either, not even for a test repo), pushes only through the gate as `factory` with `git-shell`, `pre-receive` refusing `main`, deletions and history rewrites, the host firewall. Being special never loosens them.
- **The host copy never cuts the nbs dev VM's own access**: `agent` SSH (the user, `provision-vm`, `pull-vm-logs`), the log folder the host pulls, its push key to the real gate. Whether the copy is the nbs dev VM itself (with the user's SSH in its own `sshd_config.d` file, VM-D17) or a throwaway nested VM is for the spec.
- **Only merged code reaches the host.** The host rebuilds every artifact itself; nothing produced in the nbs dev VM (images, seeds, rules, config) is copied out.
- Nested virtualization stays available in every VM (user, 2026-12-03).
- Integration tests run in the nbs dev VM against the host copy. The user's run on the real host after merging stays the final check.

## Alternatives considered
- **Keep integration tests on the host only (ADR-0007 as written):** no use of nested virtualization, but the agent works blind on most of the factory and the user tests everything by hand.
- **A separate dev VM with its own, looser rules (direct push from the user's checkout, credentials for tests):** easier to set up, but every exception lands on the project whose output runs on the host. ADR-0007 already rejected hand-made plumbing for this repo.
- **Host copy in a throwaway nested VM rather than in the nbs dev VM itself:** keeps the dev VM's own SSH and logs out of reach of the scripts under test, at the cost of a third level of virtualization for the test VMs. Left to the spec.
- **Hide VMX from VMs that don't use it:** little cost once the config has per-project settings, and less hypervisor code exposed to agents that are root in their VM. The user accepts that exposure: nested virtualization stays available everywhere.

## Consequences
- **Host memory is the limit.** The host has about 11.7 GiB; the picaron-website VM uses 4 and the nbs dev VM 4 today. A base-image build (2 GiB) and a test VM (4 GiB by default) don't fit beside them at once. The spec sizes the profile against host RAM: smaller nested VMs run one after the other, other VMs stopped during heavy tests, or more RAM. The size itself uses the existing per-project `vm` keys (`config/README.md`).
- **CPU side channels:** on this host's CPU (i7 920), `/sys/devices/system/cpu/vulnerabilities` reports MDS "Vulnerable: no microcode" and L1TF and MDS "SMT vulnerable" (2026-12-03). Kernel updates can't close these; isolation between any VM and the host is weaker than assumed, nested or not. `nosmt` and the CPU's limits go to `docs/todo.md`.
- **Test VMs reach what the nbs dev VM reaches**, the real host's gate included: the host firewall sees their traffic as the dev VM's. The firewall inside the dev VM is code under test and may be off. Test VMs and the host copy use their own keys and the copy's bridge address, never the dev VM's push key or its `nbs-host` alias.
- What the VM can't check: how the host's own rules (libvirt's, Docker's, a disabled `ufw`) interact with the factory's firewall, the GitHub remotes and tokens (skipped in the copy, or a local bare repo standing in for `origin`), the host's performance. Those stay for the run on the host.
- `create-vm` should pass `--cpu host-passthrough` explicitly, so nested KVM in the nbs dev VM doesn't depend on virt-install's default.
- New config keys (the profile, per-project system packages such as libvirt, since the base image stays the same for every project) are a contract change, documented in `config/README.md` by their slice.
