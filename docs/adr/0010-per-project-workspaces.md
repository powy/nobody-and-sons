# ADR-0010: Each project lives in its own workspace folder, next to the factory's

- **Status:** proposed
- **Date:** 2026-12-04
- **Related:** changes `design.md` ("Archive and backup": one `/srv/nbs/` tree; "Host and VMs": one libvirt pool per host) and the config keys `paths.root` and `libvirt.pool`; ADR-0006 (archive in the instance repo), ADR-0007 (no unprompted Claude session on the host), ADR-0011 (the commands that create the workspaces)

## Context
Today a project is spread over the host: its bare repo and archive under `/srv/nbs/`, its VM disk in the host's one libvirt pool (`scald` here), the user's checkout wherever the user cloned it, its logs pulled into `/srv/nbs/archive/<project>/`. Finding everything about one project means knowing four places. The factory itself already has a workspace folder (`CONTRIBUTING.md`, "Where checkouts live": `factory/`, `instance/`, `worktrees/`), and the user keeps each project in a folder of its own on this host (`/scald/projects/<project>/<project>`).

VM disks are large, need an SSD with a Linux filesystem, and are rebuildable; logs and the archive are small and precious. One host may have a second SSD for the disks, another a single disk.

## Decision
- **One workspace folder per project**, holding everything about it:
  ```
  <parent>/
    nobody-and-sons-ws/       the factory's own workspace (engine repo, instance repo, worktrees: CONTRIBUTING.md)
    <project>-ws/
      <project>/              the Git repo
      worktrees/              one worktree per feature agent, for local work only
      vm/                     the VM's overlay disk and files
      logs/                   logs and archive of this project
  ```
- **The other workspaces sit next to the factory's by default**: `<parent>` is the folder that holds `nobody-and-sons-ws/`. A host setting can move it.
- **The workspaces' root is a per-host setting** in the host's JSON file (ADR-0002; the notes said `.yaml`, but the scripts read JSON with Node's built-in modules only). Requirements: an SSD, a Linux filesystem (ext4 or XFS, never NTFS), room for the VM disks.
- **The base image stays shared**, in one common folder; each workspace holds only its VM's overlay disk, backed by the base image.
- **One libvirt storage pool per workspace** (its `vm/` folder). On an SELinux host (Bazzite, Fedora), images outside libvirt's default folder need the `virt_image_t` label, or the VM won't start: the project's init command sets it.
- **Logs stay in the workspace** (`logs/`); the online backup of the logs mirrors the same hierarchy. Backups exclude the VM disks: only logs, archive and config.
- **The archive's invariants don't change**: the host pulls from the VM, the VM never writes there, nothing is deleted or rewritten.
- The director and the feature agents work inside the VM; worktrees on the host are for local work only.

## To settle before it is accepted (its spec)
- **Which repo sits in `<project>/`:** the bare repo the VMs push to through the gate (owned by `factory`), a checkout of the user's, or both (the bare repo staying under `/srv/nbs/`).
- **Who owns the workspace:** `factory` writes `logs/` (the hourly copy) and owns the bare repo; the user owns the checkout and the worktrees. A folder writable by `factory` must never be read by root as configuration (ADR-0006).
- **The archive's online copy:** the instance repo (ADR-0006) or a mirror of the workspaces' `logs/` folders.
- **Worktrees on the host:** for the user's own work, or for agents on the host, which ADR-0007 rules out for unprompted sessions.
- **Names:** `CONTRIBUTING.md` calls the factory's workspace `nobody-and-sons/` with the engine in `factory/`; this host has `/scald/projects/<project>/<project>`; the notes say `<project>-ws/<project>/`. One naming for all, then `CONTRIBUTING.md` and the existing folders follow.
- **SELinux and Fedora hosts:** the scripts are built and tested on Ubuntu (`apt-get`, `ssh.socket`); a Fedora host is its own piece of work.

## Alternatives considered
- **Keep one tree per kind of data** (`/srv/nbs/` for repos and archive, one pool for all disks): what exists, but one project is spread over four places, and the disks can't follow a project to another SSD.
- **One pool for all VM disks, workspaces for the rest:** simpler for libvirt, but a project's disk is not where its other files are, and a host can't put one project on another disk.

## Consequences
- A project's files are found in one place, and its folder can be backed up without its disks.
- `install-host`, `add-project`, `create-vm` and the base-image build change their paths; `paths.root` and `libvirt.pool` give way to the workspaces' root. Existing VMs and bare repos need a move, planned in the spec.
- More libvirt pools to define, one per project.
- Until accepted, `design.md`'s layout stays the reference for the code.
