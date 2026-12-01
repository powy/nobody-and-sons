# Nobody & Sons: software factory

This repo (`nobody-and-sons`, short command `nbs`) is the factory itself: the scripts, skills and configuration that let coding agents work around the clock on my projects, each in its own VM, while I review and decide twice a day.

## Read first
- `docs/design.md`: every decision taken so far, with its reason. It is the reference: don't contradict it silently. If something in it looks wrong, say so and propose the change.
- `docs/todo.md`: the build order and what is still undecided.
- `kit/`: my existing method, to adapt (not rewrite). `kit/agent-setup/` is my multi-tool personal setup (core: AGENTS.md, the feature, slice, check, review skills, the reviewer agents, env-guard, scripts; adapters per tool); `kit/project-kit/` is installed in every project repo. Start with `kit/START-HERE.md`.

## How we build it
- **One step at a time**, in the order of `docs/todo.md`. Finish and verify a step before starting the next.
- **Teach while building.** I want to understand everything (libvirt, systemd, cloud-init, nftables, git hooks): before running a command I haven't seen, say in one line what it does and why. I must be able to rebuild a host without you.
- **Scripts in Node** (`node` is the same command on Linux and Windows). Idempotent: safe to run twice. Every script that changes the system has `--dry-run`.
- **Functional style by default**, and the conventions in `kit/project-kit/docs/conventions.md`.
- **This repo is managed by hand (level N0):** every change goes through a branch and a PR that I merge. The factory never modifies itself.

## Invariants: never break these
- Agents (VMs) never hold a GitHub credential, a personal key, or a production secret. Test keys only.
- VMs push only to the bare repo on the host, through the `factory` service account, limited to Git (`git-shell`). The `pre-receive` hook accepts only Conventional-Commit branch types and refuses `main`, history rewrites and deletions.
- Only I push to the real GitHub repo and open PRs, under my own account.
- The firewall is on the host, not in the VM (the agent is root in its VM through Docker).
- Raw logs are never deleted or rewritten. The host pulls them from the VMs; VMs never write to the archive.
- Quota rules are enforced by the loop script, never by the model: the model can't act once the quota is empty.

## Host facts
- First host: `tortank`, Bazzite (immutable Fedora, with desktop). Check what exists before installing (`rpm -q libvirt`, `ujust --choose`); system packages go through `rpm-ostree install` (reboot), dev tools in a distrobox.
- Disk 1 (128 GB): system, bare repos, archive, index. Disk 2 (128 GB, ext4): VM images only. Each VM disk has a size cap and discard enabled.
- VMs: Ubuntu Server LTS, libvirt/KVM + cloud-init, from a base image without any credential. A rebuilt base image is a new file, never an in-place change.
- Inside each VM: agent-setup installed for Claude (`--tool claude`), its env-guard active, one shared Python venv per VM (never the global Python, never global npm installs). Agent logs are written to `~/.agent-workflow/logs/<repo>/`: that is the folder the host pulls into the archive.

## Target layout (fill as we go)
```
ops/        scripts and systemd units (host install, VM provisioning, hourly sync, hooks)
skills/     agent skills, adapted from kit/agent-setup for autonomous work
agents/     reviewer and arbiter agents
config/     defaults.yaml + hosts/<host>.yaml (no secrets)
templates/  pre-PR report, meeting report, proposal card, feature card
docs/       design.md, todo.md, adr/
```
