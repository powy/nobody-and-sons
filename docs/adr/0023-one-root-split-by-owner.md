# ADR-0023: One factory root, split by owner

- **Status:** accepted (user, 2026-12-09: the structure and the names `nobody-and-sons`, `projects`, `nbs-instance`, `exchange`, `vms`); the names inside `exchange/<project>/` proposed
- **Date:** 2026-12-09
- **Related:** supersedes the layout part of [ADR-0010](0010-per-project-workspaces.md) (where a project's files live; its workspace per project, worktrees and the instance's `sources/` and `data/` stay) and the location of [ADR-0014](0014-factory-state-folder.md) (the state moves into `exchange/`); `docs/layout.md`; specs WS, INST, HRLY; config keys `paths.root`, `workspaces.root`, `libvirt.pool`

## Context
The user finds the factory uses too many places. On this host today the user meets five: the engine checkout, the projects' checkouts, `/srv/nbs` (`paths.root`), the libvirt pool and `~/.local/state/nbs`. The WS layout being built (ADR-0010) brings it to four, but each workspace mixes owners: the user's checkout and worktrees beside `factory`'s mailbox and logs, held together by permission rules on the parent folders (`o+x`, group `factory`). The factory's state sits apart again, in `/var/lib/factory/state` (ADR-0014).

The places Linux imposes (`/etc/nbs`, `/opt/nbs`, `factory`'s home with its keys and gate, systemd units, sshd's files, the VM side) are never touched by hand; they are not the problem. The location must also be chosen per host: on this host the home folder could never hold the VM disks.

## Decision
- **One root per host, the factory root (nbs-root),** chosen at install, holding every place the user meets. Its folder name defaults to `nobody-and-sons`; its path is the existing setting `paths.root` (default `/srv/nobody-and-sons`), set by `install-host` (and `nbs factory init`), which also creates the folders below with their owners. Requirements unchanged from ADR-0010: an SSD, a Linux filesystem, room for the VM disks.
- **Split by owner one level down, never mixed inside a subfolder:**
  ```
  <paths.root>/                       nobody-and-sons/, the user's
    projects/                         the user's
      <project>-ws/                   the user's workspace: checkout, worktrees
    nbs-instance/                     the user's: the running factory (sources/, data/), its run logs
    exchange/                         factory's (group factory, readable by the user)
      <project>/mailbox.git           the bare repo the VMs push to through the gate
      <project>/logs/                 the project's logs copied from its VM
      state/                          the factory's own state (hourly lock, review index)
    vms/                              root:libvirt: the libvirt pool, base images and VM disks
  ```
- **Owners:** the root, `projects/` and `nbs-instance/` are the user's; `factory` can write none of them, so INST-R5 holds (nothing in or above the instance is `factory`'s). `exchange/` is `factory`'s and the only folder the hourly service may write (it never reaches `factory`'s home or its `authorized_keys`, ADR-0014's reason). `vms/` is root:libvirt with the SELinux image label where SELinux is enforcing (HOST-D8, WS-R8). The root and `exchange/` are passable so qemu reaches `vms/` and the user reads `exchange/`.
- **The workspace level stays** (`projects/<project>-ws/`): it now holds only the user's files, kept as a precaution for what a project may need beside its checkout.
- **One pool, in `vms/`,** named `nbs` by default (WS-D13); `libvirt.pool` still names an existing pool instead, on another drive for example.
- **One setting:** `paths.root` stays; `workspaces.root` goes. The run logs now in `~/.local/state/nbs` move into `nbs-instance/` (outside `data/`, which is a Git repo).
- **The archive's invariants don't change:** the host pulls from the VM, the VM never writes there, nothing is deleted or rewritten.

## Alternatives considered
- **ADR-0010's workspaces as specified:** grouped by project, but four places and mixed owners in each workspace.
- **Two trees, one per owner** (the user's under one path, the factory's under `/srv`): two places, and two paths to choose per host.
- **One root with mixed owners** (the instance and the state inside the workspaces' tree): one place, but `factory` would write in a tree the user owns; refused by INST-R5 and WS-R6.
- **A root owned by root:** guards the subfolders' names against the user's own processes, which gains nothing: the user already administers the host.

## Consequences
- The user meets one folder, on the disk they choose; a project's files are in two subfolders (its workspace, its `exchange/` folder) instead of one.
- `ops/lib/layout.mjs` changes its paths; the WS slices built on ADR-0010's paths (mailbox and logs in the workspace, the state in `/var/lib/factory/state`) are reworked there, and WS-S6 becomes: remove `workspaces.root` and the old `/srv/nbs` forms once the host has moved.
- This host moves once, from `/srv/nbs`, its pool and `/scald/projects/<project>/` into the root the user chooses, by a script with `--dry-run`; until then nothing moves.
- `docs/layout.md`, `design.md`, `config/README.md`, `CONTRIBUTING.md` ("Where checkouts live") and the WS, INST and HRLY specs follow in the slices that change the code.
