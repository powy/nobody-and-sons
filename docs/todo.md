# Build order and open points

## V1 build, in order

1. **Host** (done 2026-12-01): virtualization, libvirt and VM storage were already in place; the checks become part of `install-host` (HOST spec).
2. **`factory` account and bare repo** (spec: `docs/specs/HOST-host-install.md`): install scripts, `factory` user with `git-shell`, bare repo `<project>.git`, `pre-receive` hook, remotes `origin` (read) and `backup` (write), `<project>-nbs-backup` repo on GitHub, two limited tokens per project (ADR-0003).
3. **Base image**, Ubuntu Server LTS: built by hand once, then scripted (cloud-init, Docker, Node, automatic security updates, Claude Code, ccusage, agent-setup installed with `--tool claude`, shared Python venv). No credential.
4. **First project VM**: capped disk with discard, firewall on the host (open internet; host, LAN and other VMs blocked except SSH to `factory`, ADR-0005), test keys, Claude login by hand, project-kit installed in the repo.
5. **First run by hand**: one feature agent on a single task of the first project, to validate the whole chain (branch, slices, pre-PR report, archive, review, PR). Measure consumption.
6. **Hourly service and index**: rsync of logs and state, ccusage, push of branches to the backup repo, generation of `to-review.md`; a job as the user copies the archive into the instance repo and pushes it (INST-R6, ADR-0006).
7. **Director**: short loop, quota rules in the script, state files, proposals, meeting report.

## To settle during the build

- [ ] The factory's own VM (ADR-0007): `install-host` on this host, `add-project nobody-and-sons` with its tokens and backup repo, `create-vm`, then the code through the gate. The orchestrator spec gets "never schedules work on the factory itself".
  - Until then, the nbs dev VM runs on the VM-D7 interim: push of `main` from the user's checkout, `git fetch vm`.
- [ ] Version the local `pre-push` guard of the user's checkout in `ops/` (HOST-S1-S3 report). It refuses `main` only toward GitHub since 2026-12-03, so `main` can go to the nbs dev VM.
- [ ] Test-host profile of the nbs dev VM (ADR-0008): spec `docs/specs/DEV-test-host-profile.md`, slices DEV-S1 to S4.
- [ ] Default size of a project VM: why 4 GiB, and a good middle ground. Likely smaller, since another computer may run several projects at once (e.g. picaron and mandarine); the nbs dev VM runs alone (DEV-Q1). Not a priority (user, 2026-12-03).
- [ ] Host CPU side channels (ADR-0008): MDS unmitigated (no microcode) and SMT exposure on the i7 920. Decide on `nosmt` (halves the threads), and whether VM isolation on this CPU is enough before more projects.
- [ ] V1 works without a host orchestrator: the user works inside the VM and holds the meetings with the director there (`design.md`); one Linux user (`agent`) per VM, a second one maybe later.
- [ ] Host Git helper for the user (`nbs pr`): bring a branch pushed by a VM from the bare repo into the user's checkout, push it to GitHub, open the PR; and the way back after a merge.
  - The VM must learn which of its branches were merged or deleted on GitHub (the squash merge leaves no trace in its history). A director that kept working on a branch already merged or deleted must not lose that work: rename the branch (e.g. `<branch>-continued`), merge the new `main` into it (never a rebase), and report it so its new commits become their own PR. Seen on picaron-website (2026-12-03): 6 branches shared as 3 PRs (#36 to #38) while the VM still held all 23.
- [ ] Permissions of agents working on the host (`nbs pr`, the future orchestrator): which project checkouts they may read or write. Today `blockReadsOutsideWorkingDirectories` keeps a session in the factory repo out of the projects' checkouts (`/add-dir` by hand per session), and commands it can't check in advance (`sed -i`, shell variables, loops) stop for the user's approval, which stalls unattended work. To detail (user, 2026-12-03).
- [ ] Per-project workspaces (ADR-0010, accepted 2026-12-04; `development-logs` name to confirm): the path changes in the scripts, moving the VM disks, and renaming this host's folders (`/scald/projects/<project>/` → `<project>-ws/`, after the night run, from a session started outside them).
- [ ] Any Linux host (ADR-0013), Bazzite soon: replace the Ubuntu assumptions of the host scripts (`apt-get`, `ssh.socket`, SELinux labels) with checks; test on Bazzite or a Fedora VM.
- [ ] The user's commands (ADR-0011, proposed): factory init/update, project init/update from a GitHub address, start and stop the work on a project; each composes the existing scripts and stops with the exact lines to copy when only the user can act.
- [ ] Local copy of each project's branches, reports and logs, kept up to date, read-only from the VM's side (ADR-0011).
- [ ] PR queue (ADR-0011): merge `main` into a ready branch, push, wait for CI, squash-merge, next; needs CI to run the tests (today only the title check). Part of `nbs pr`.
- [ ] Review interface (ADR-0011, later): projects' state, quota and usage, review of slices with impacts and ranked decisions, PR creation, editable to-do list; choose its technology.
- [ ] Dotfiles update in a running VM: re-apply the host's committed dotfiles over SSH (same source as IMG-R9), without rebuilding the image.
- [x] Log backup from the VMs before the hourly service exists: `ops/pull-vm-logs.mjs`, by hand (VM-R10, VM-D9). The hourly service (step 6) will run the same copy as `factory`, with an archive quota or its own filesystem, and update the `design.md` archive layout with an ADR (VM-D9).
- [x] Install the director skill and `nbs-director` in the VMs: in the base image (IMG-R14). The first VM still has its hand-copied files until it is rebuilt.
- [ ] Generate a default `~/director/<project>/goals.md` when a project is set up.
- [ ] Before a second VM: libvirt's `clean-traffic` filter on each VM's interface (no forged MAC, IP or ARP toward the host), in `create-vm` (VM-S3a review).
- [ ] Meeting skill: the user stops the director by hand and holds the meeting with it (VM-D8).
- [ ] `create-vm`: write the user's `~/.ssh/config` entry itself (today it only prints it), one file per VM under `~/.ssh/config.d/` pulled in by a single `Include` line, and an option to change the user's key on an existing VM by re-seeding it (VM-D6). Principle: a command typed the same way each time becomes a script that prints what it runs.
- [ ] Not a priority (the user keeps the current key for now): change the user's SSH key on every VM in one run. One command re-seeds each VM of the host's config in turn (VM-D6: shutdown, new seed with the new key and a new instance ID, start, record the new host keys), with `--dry-run`, and skips or waits for a VM whose director is running. Builds on the per-VM option above.
- [ ] VM Claude settings, owned by the factory (user, 2026-12-04): an agent in a VM never hits a prompt. No `blockReadsOutsideWorkingDirectories` (a managed `false` does not override a user `true`: the setting must be absent) and no "ask" (env-guard answers "deny" with a park note when `AGENT_WORKFLOW_UNATTENDED=1`, set by the managed settings). These are VM settings, not the user's dotfiles: the factory applies them in the base image and `provision-vm` (existing VMs), and checks them. Hot-fixed by hand in the nbs dev VM on 2026-12-04; `nbs-picaron-website` still has the old settings. Which env-guard "ask" cases become "allow" in a VM (global tool installs, `corepack enable`, package-manager config, Node version managers, installs from a URL, git or custom registry, piped scripts) is to decide.
- [ ] Open point, later (user, 2026-12-04): the VM install should not depend on the user's personal dotfiles (revisits IMG-D4, IMG-Q6). Today a change to a personal setting on one machine can stop the whole factory (as `blockReadsOutsideWorkingDirectories` did). To organise: what stays shared because it helps work inside the VM (tools, shell, environment files), and what is factory-owned because it governs how agents run (permissions, hooks, autonomy settings).
- [ ] Factory overlay of the agent configuration: the dotfiles are the source of truth (IMG-Q6); the overlay holds only the VM-specific part (no prompts, IMG-R12; unattended env-guard, IMG-Q7). The kit's "When to stop" and "Commits and PRs" replacement in `kit/agent-setup/core/AGENTS.md` with the autonomy rules of `design.md`; in the slice skill, base = previous slice or `main`, never rebase.
- [ ] Templates: pre-PR report (reviewed SHA, reading path slice by slice, doubts, estimated review time), meeting report, proposal card, feature card (script-readable header).
- [ ] How the director launches a feature agent: exact command, heartbeat, timeout, attempts before "blocked".
- [ ] How meeting decisions reach the director (interactive session or file edits).
- [ ] Numbers: parallel feature agents, review queue limit (from available review time), the validator's impact × effort grid.
- [ ] Exact format of the quota state reported by Claude Code (to read on the VM).
- [x] Fix two wording slips in the kit: slice skill description ("a slice of a the feature skill") and check skill scope line.

## Review later (can wait)

Choices taken by default and built on, waiting for a review: nothing is blocked by them, but changing one later means changing what was built.

- [ ] Where the per-VM log keys live (HRLY-Q1, 2026-12-06). Settled: one key per VM, made and kept up to date automatically, so one VM's key can be renewed or removed without touching the others. Not settled: the private halves in `factory`'s home, `/var/lib/factory/vm-keys/<project>/` (owner `factory`, 700/600, with a copy of the VM's pinned host key), and the public halves in `/etc/nbs/vm-keys/` (HRLY-D5). Alternative: everything under `/etc/nbs/vm-keys/<project>/`, root-owned and readable by group `factory`, like the tokens.
