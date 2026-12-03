# ADR-0008: The factory's own VM is a project with a test-host profile

- **Status:** proposed
- **Date:** 2026-12-03
- **Related:** refines ADR-0007 (its consequence "integration tests that need libvirt run on the host by the user until the VM gets nested virtualization"); ADR-0005; spec to write (`docs/todo.md`)

## Context
ADR-0007 moved the factory's development into its own VM, the "nbs dev VM". But most of the factory is infrastructure: the host install (`factory` account with `git-shell`, `/srv/nbs`, bare repo, `pre-receive` hook), `build-base-image`, `create-vm`, `provision-vm`, the gate, the VM firewall. An agent in a VM without libvirt writes that code without ever running it; its only feedback is the user's run on the host, twice a day at best.

Found on 2026-12-03: nested virtualization is already available. The host kernel allows it (`kvm_intel nested=Y`) and `create-vm` starts every VM in `host-passthrough` CPU mode (virt-install's default), so every VM sees VMX. The factory VM can run KVM; it only lacks libvirt, a `factory` user and room.

The factory VM is also the most sensitive project: its output becomes the factory, which the user runs on the host next to the secrets and libvirt.

## Decision
- The nbs dev VM is special in **capabilities and resources** only:
  - libvirt and nested KVM inside, so it can build base images and create test VMs;
  - a `factory` user inside, so the VM plays a copy of the host: host install, bare repo, gate, firewall, with test VMs pushing to it;
  - a bigger size, for a build VM, a test VM and the agent at once;
  - no orchestration (ADR-0007).
- This profile is **configuration of that project**, not a second kind of VM: one code path in `create-vm` and `provision-vm`, the differences readable in one place of the host config.
- Its **trust boundaries are the same as every project's**: no credential in the VM, pushes only through the gate as `factory` with `git-shell`, `pre-receive` refusing `main`, deletions and history rewrites, the host firewall. Being special never loosens them.
- Nested virtualization stays available in every VM; it is not hidden from the projects that don't use it (user, 2026-12-03).
- Integration tests run in the VM against its host copy. The user's run on the real host after merging stays the final check.

## Alternatives considered
- **Keep integration tests on the host only (ADR-0007 as written):** no exposure of nested virtualization, but the agent works blind on most of the factory and the user tests everything by hand.
- **A separate dev VM with its own, looser rules (direct push from the user's checkout, credentials for tests):** easier to set up, but every exception lands on the project whose output runs on the host. ADR-0007 already rejected hand-made plumbing for this repo.
- **Hide VMX from VMs that don't need it:** less hypervisor code exposed to agents that are root in their VM, but it adds a per-VM CPU setting for no use the user sees (user's decision).

## Consequences
- What the VM can't check: how the host's own rules (libvirt's, Docker's, a disabled `ufw`) interact with the factory's firewall, real GitHub tokens (a test repo and token, or skipped), the host's performance. Those stay for the run on the host.
- Nested virtualization exposes more of the host's hypervisor to every VM, whose agent is root in it. Accepted; the host's kernel security updates matter more.
- The base image stays the same for every project: libvirt reaches the factory VM through a per-project system package list, a new config key. Its size also comes from the config. Both need a short spec (`docs/todo.md`).
- The test VMs of the factory VM sit behind it: they get its firewall rules from the host, and no route to the host beyond them.
