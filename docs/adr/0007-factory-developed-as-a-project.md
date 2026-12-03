# ADR-0007: The factory is developed as one of its own projects, in its own VM

- **Status:** proposed
- **Date:** 2026-12-03
- **Related:** refined by ADR-0008 (test-host profile of its VM); supersedes "Managed by hand: it never modifies itself" (`design.md`, "This repo") and level N0 in `AGENTS.md`; ADR-0003, ADR-0006

## Context
Until now this repo was built with Claude Code running on the host, in the user's checkout. The host is what the invariants protect: the `factory` tokens, the user's personal key and GitHub access, libvirt (control over every VM) and `sudo` for the install scripts. A session without permission prompts there contradicts the reason the projects' agents run in VMs.

`design.md` also says the repo is "managed by hand: it never modifies itself", read as "no factory agent works on this repo". But a director is an agent in a VM that pushes branches through the gate; the user reviews and merges the PRs. The running factory changes only when the user merges and runs the scripts again on the host. What would really let the factory change itself is a scheduler choosing to spend quota and priority on its own improvement.

## Decision
- This repo is a project of the factory like any other: `add-project nobody-and-sons`, its own VM from `create-vm`, its code through the bare repo and the gate. A director may run on it.
- No Claude session without permission prompts runs on the host. Development happens in the VM; the user runs the install scripts on the host (after `--dry-run`), pushes to GitHub and merges PRs.
- "Never modifies itself" now means: nothing reaches the running factory without the user merging it and running it on the host. The future orchestrator (several directors) never schedules or prioritizes work on the factory itself; that rule goes into its spec.

## Alternatives considered
- **Keep developing on the host:** simplest, but a session without prompts sits next to every secret and libvirt.
- **A dev VM outside the factory (no `add-project`, no director):** the code reaches the VM by hand-made git plumbing (the VM-D7 interim) for no safety gain: the gate and the bare repo protect the same things for this repo as for any project.
- **Exclude the factory from directors entirely:** the risk is not one agent pushing branches the user reviews, but a scheduler choosing its own work; the exclusion belongs there.

## Consequences
- The factory's own VM depends on the factory working: a broken `create-vm` or gate is fixed from the host by hand, as today. Keep the host checkout able to run the scripts.
- `factory` holds a read token on this repo and a write token on `nobody-and-sons-nbs-backup` (ADR-0003), like any project.
- Integration tests that need libvirt run on the host by the user until the VM gets nested virtualization.
- The orchestrator spec, when written, includes "never schedules work on the factory itself".
