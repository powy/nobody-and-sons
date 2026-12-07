# test(devvm): the full chain in the host copy: base image, test VM, the gate, the firewall from the test VM

- **Task ID:** 2026-12-04-1500Z_test-host-full-chain
- **Spec / slice:** [docs/specs/DEV-test-host-profile.md](../../specs/DEV-test-host-profile.md), slice DEV-S4
- **Ticket:** none
- **PR:** not opened (unattended director run) · base: main
- **Feature flag:** none (test steps outside every default pattern, guarded by the marker)

## Context
Written and run unattended in the nbs dev VM (director run, goal 3). The red-test gate and the review triage were done by the arbiter agent in place of the user.

## Decisions made during the work
Promoted to the spec, all to confirm: DEV-D8 (the copy's pool, defined by the chain), DEV-D9 (dotfiles from a local repo committed from the chezmoi files), DEV-D10 (a test key as the copy's user key), DEV-D11 (firewall checks kept inside the dev VM, the LAN through a network namespace), DEV-D12 (image reuse by its sources; the test VM recreated every run).

## Findings
- A nested base-image build took 11 minutes in the dev VM (5 GiB, 4 vCPUs), far under `build-base-image`'s 45-minute limit; the spec's guess of an hour or more (DEV-Q7) was pessimistic.
- `provision-vm` exits 0 without a Claude login and prints "Provisioned, except the Claude login": a test can't read a non-zero exit as "stopped at the login".
- `git for-each-ref refs/heads/test/gate-` matches nothing: patterns match whole path components unless globbed (`gate-*`). The first cleanup was silently empty; it is now asserted.
- The copy's forward rule `ip daddr @blocked counter drop` has a packet counter: reading it before and after proves the copy's firewall, not Docker's or libvirt's chains, dropped a connection.
- No script defines a libvirt pool: on a host the user does it by hand (IMG-Q5). A fresh host needs that step written down, or `nbs factory init` stops at `build-base-image`.

## Review
One round (correctness, risk), arbiter triage: one blocking finding (the test VM was kept between runs, so `create-vm` and a rebuilt image were never tested again), twelve minor; all fixed (ledger in the personal archive).

## Open points
- The pool finding above: a todo item for a host's first `nbs factory init`.
- VM to VM through the bridge isn't tested: one nested VM at a time fits in memory (DEV-D11).

## Verification
Unit tests 253/253. In the dev VM, `node --test ops/lib/host-copy.testhost.mjs`: 17/17 on each of the five runs after the first; the first built the copy's base image and failed on a test bug since fixed. After a run: the copy's `authorized_keys` holds one key, the bare repo only `main`, no network namespace left, the test VM shut off.
