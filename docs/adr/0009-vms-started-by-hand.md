# ADR-0009: Project VMs don't start with the host

- **Status:** proposed
- **Date:** 2026-12-03
- **Related:** changes VM-R2 ("Autostart on host boot") and `design.md` ("Host and VMs": autostarted VMs restart on their own); DEV-Q1; ADR-0008

## Context
`create-vm` marked every VM to start with the host, so after a reboot all of them came back on their own. The host has about 11.7 GiB of RAM: the picaron-website VM uses 4 GiB and the nbs dev VM 6 GiB (DEV-Q1). Both at once leave the host almost nothing, and the user works on one VM at a time while the factory is worked on.

## Decision
- `create-vm` creates VMs without autostart. The user starts the VM they work on (`virsh --connect qemu:///system start nbs-<project>`).
- The existing VMs had autostart turned off by hand (user, 2026-12-03).

## Alternatives considered
- **Autostart per project in the config:** lets a host with room keep a VM always on, but no host needs it today; it can be added when one does.
- **Keep autostart and shrink the VMs:** the default size is a todo item of its own; the dev VM needs its 6 GiB for nested test VMs.

## Consequences
- After a host reboot, no director runs until the user starts its VM. "Around the clock" now means: while its VM is started.
- The VM firewall stays fail-closed for a VM started by hand: libvirt requires the firewall unit (VM-D10).
- A later always-on host (more RAM, or the other computer) gets autostart back as a per-project setting, through a new ADR.
