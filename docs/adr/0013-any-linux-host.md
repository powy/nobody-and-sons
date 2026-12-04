# ADR-0013: The factory runs on any Linux host with KVM and libvirt

- **Status:** accepted
- **Date:** 2026-12-04
- **Related:** changes `design.md` ("Host and VMs": built for Linux first); ADR-0010 (SELinux label of the VM disks); HOST, VM and DEV specs (the host scripts)

## Context
The host scripts were built and tested on one Ubuntu 24.04 host, and some of them assume it without saying so: packages installed with `apt-get`, SSH started by Ubuntu's `ssh.socket`. A Bazzite machine (Fedora-based, with an immutable system part and SELinux enforcing) is to become a factory host soon. Which distribution a host runs should not matter to the factory; the host's name appears only in the name of its settings file.

## Decision
- The factory's host scripts run on any Linux distribution with KVM and libvirt. They check what the system offers (package manager, SSH service, SELinux mode, libvirt's folders) instead of assuming one distribution, and stop with a clear message when something they need is missing.
- They are tested on the distributions actually used as hosts: Ubuntu 24.04 now, Bazzite next.
- The VMs stay Ubuntu Server LTS on every host (`design.md`).

## Alternatives considered
- **Ubuntu hosts only:** what the code does today, but it rules out the next machine.
- **One set of scripts per distribution:** duplicated logic that drifts; the differences are few and local.

## Consequences
- Each place that assumes Ubuntu gets a check instead: package installation (`apt-get`, `dnf`, `rpm-ostree` with its reboot on an immutable system), the SSH service (`ssh.socket` or `sshd.service`), SELinux labels (ADR-0010).
- New host code avoids distribution-specific commands where a portable one exists.
- A second test environment: the Bazzite host, or a Fedora VM run like the nbs dev VM.
