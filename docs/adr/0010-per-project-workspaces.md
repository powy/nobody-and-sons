# ADR-0010: Each project lives in its own workspace folder, next to the factory's

- **Status:** accepted (2026-12-04; `development-logs` name to confirm, backup storage chosen with step 6); its layout superseded by [ADR-0023](0023-one-root-split-by-owner.md) (2026-12-09)
- **Date:** 2026-12-04
- **Related:** changes `design.md` ("Archive and backup": one `/srv/nbs/` tree; "Host and VMs": one libvirt pool per host) and the config keys `paths.root` and `libvirt.pool`; ADR-0006 (archive in the instance repo), ADR-0007 (no unprompted Claude session on the host), ADR-0011 (the commands that create the workspaces)

## Context
Today a project is spread over the host: its bare repo and archive under `/srv/nbs/`, its VM disk in the host's one libvirt pool (`scald` here), the user's checkout wherever the user cloned it, its logs pulled into `/srv/nbs/archive/<project>/`. Finding everything about one project means knowing four places. The factory itself already has a workspace folder (`CONTRIBUTING.md`, "Where checkouts live": `factory/`, `instance/`, `worktrees/`), and the user keeps each project in a folder of its own on this host (`/scald/projects/<project>/<project>`).

VM disks are large, need an SSD with a Linux filesystem, and are rebuildable; logs and the archive are small and precious. One host may have a second SSD for the disks, another a single disk.

## Decision
- **One workspace folder per project**, holding everything about it:
  ```
  <parent>/
    nobody-and-sons-instance/        the factory running on this machine: a plain folder, not a repo
      sources/                       the engine checkout root runs, on main only, updated after a merge
      data/                          the private instance repo `nobody-and-sons-data` (ADR-0006): host settings, readable archive
    nobody-and-sons-ws/              only for developing the factory: a project workspace like the others
    <project>-ws/                    the user's
      <project>/                     the user's checkout
      worktrees/                     local work on other branches, by the user or an agent the user runs on the host
      development-buffer.git/        the mailbox: bare repo the VMs push to through the gate (factory)
      development-logs/              logs and archive of this project, pulled by the host (factory; name to confirm)
      <project>-vm-development/      the VM's overlay disk and files
  ```
- **Ownership:** the workspace is the user's. `factory` owns only the mailbox and the logs folder, readable by the user through group `factory`, and can only pass through the folders above them. Root never reads configuration from a folder `factory` can write to (ADR-0006).
- **Worktrees** sit next to the checkout, never inside it. They are for local work, by the user or an agent the user runs on the host; the factory's own agents work inside the VMs (ADR-0007).
- **The other workspaces sit next to the factory's by default**: `<parent>` is the folder that holds `nobody-and-sons-ws/`. A host setting can move it.
- **The workspaces' root is a per-host setting** in the host's JSON file (ADR-0002; the notes said `.yaml`, but the scripts read JSON with Node's built-in modules only). Requirements: an SSD, a Linux filesystem (ext4 or XFS, never NTFS), room for the VM disks.
- **The base image stays shared**, in one common folder; each workspace holds only its VM's overlay disk, backed by the base image.
- **One libvirt storage pool per workspace** (its VM folder). On a host with SELinux enforcing, images outside libvirt's default folder need the `virt_image_t` label, or the VM won't start: the project's init command sets it when SELinux is on (ADR-0013).
- **Logs stay in the workspace** (`development-logs/`); the online backup of the logs mirrors the same hierarchy. Backups exclude the VM disks: only logs, archive and config.
- **The archive's invariants don't change**: the host pulls from the VM, the VM never writes there, nothing is deleted or rewritten.
- The director and the feature agents work inside the VM.

## Settled with the user (2026-12-04)
- **Which repo:** both, the user's checkout and the mailbox, side by side in the workspace (layout above).
- **Who owns what:** the workspace is the user's; `factory` owns the mailbox and the logs folder only.
- **Worktrees:** `worktrees/`, for local work by the user or an agent the user runs; the factory's agents stay in the VMs.
- **Names:** `<project>-ws/`, `development-buffer.git` (a bare repo's name ends in `.git`), `development-logs` (to confirm), `<project>-vm-development`. Existing folders on this host (`/scald/projects/<project>/`) are renamed after the night run, from a session started outside them; `CONTRIBUTING.md` follows.
- **Distributions:** not a workspace question; any Linux with KVM and libvirt (ADR-0013).

- **Running and developing the factory are apart:** `nobody-and-sons-instance/` next to the workspaces holds two repos side by side, `sources/` (the engine as the host runs it, only `main`) and `data/` (the instance repo), never one repo inside another. `nobody-and-sons-ws/` is only for development, so a branch under review never runs as root. The whole instance folder follows INST-R5: nothing in it or above it is owned or writable by `factory`.

- **The archive's online copy, split by kind:** the small, readable part (director state, pre-PR and meeting reports, `to-review.md`) goes into `data/archive/` and is pushed as ADR-0006 planned; the raw logs go to an encrypted file backup (e.g. `restic`) toward online storage, mirroring the workspaces' folders, never into Git. Which storage, and where its password lives, is settled with the hourly service (step 6). Why: Git handles large growing logs badly (repo size, slow clones, every machine pulling them), and raw logs may hold code or test keys, so they are encrypted before leaving the machine.

## Alternatives considered
- **Keep one tree per kind of data** (`/srv/nbs/` for repos and archive, one pool for all disks): what exists, but one project is spread over four places, and the disks can't follow a project to another SSD.
- **One pool for all VM disks, workspaces for the rest:** simpler for libvirt, but a project's disk is not where its other files are, and a host can't put one project on another disk.

## Consequences
- A project's files are found in one place, and its folder can be backed up without its disks.
- `install-host`, `add-project`, the gate, `create-vm`, the base-image build and the host-copy tests change their paths; `paths.root` and `libvirt.pool` give way to the workspaces' root. The real host has no mailbox yet (`install-host` hasn't run there); existing VM disks move into their workspace.
- More libvirt pools to define, one per project.
- Until the scripts' paths change, the code still uses `/srv/nbs/` and one libvirt pool; new code follows this layout.
