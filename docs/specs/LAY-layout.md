# LAY: One factory root, split by owner

Scope: layout
Status: approved (2026-12-09; open questions answered by the user)

## Goal
The scripts follow [ADR-0023](../adr/0023-one-root-split-by-owner.md): every place the user meets sits under one root chosen at install, split by owner into `projects/`, `nbs-instance/`, `exchange/` and `vms/`, and an existing host moves there in one reviewed run. It replaces the target layout of the WS spec (ADR-0010) and reuses what WS built: every path in `ops/lib/layout.mjs`, the gate's exact mailbox path, the move and migration scripts, the instance pool.

## Non-goals
- The places Linux imposes, unchanged: `/etc/nbs`, `/opt/nbs`, `factory`'s home (`.ssh`, `git-shell-commands`, `vm-keys`), systemd units, sshd's files, the VM side.
- The user's checkouts and worktrees: the factory never clones, moves or edits them (as WS). The one exception is the move (LAY-R8, LAY-Q5): a one-time script the user runs as themselves, which moves them once.
- The instance repo's content and running the engine from `sources/` (INST, WS non-goals).
- The online backup of the logs.

## Requirements
- LAY-R1: **One setting.** `paths.root` (host file, `config/defaults.json`) is the factory root (nbs-root): an absolute path of plain segments, at least two levels deep, no folder name starting with a dot (WS-R1's rule). With the new layout its default is `/srv/nobody-and-sons`; in the old layout it stays `/srv/nbs`, so a host relying on the default doesn't move by surprise (LAY-S7 leaves only the new default). `workspaces.root` is removed.
- LAY-R2: **The tree**, built only in `ops/lib/layout.mjs` (WS-R2 and its scan stay):
  ```
  <root>/                                 the user's, 755
    projects/                             the user's, 755
      <project>-ws/                       the user's: <project>/ (checkout), worktrees/, staging.git (PRM)
    nbs-instance/                         the user's, 755: sources/, data/ (INST), state/ (LAY-R6)
    exchange/                             factory:factory 2750
      state/                              hourly.lock, index/to-review.md (was /var/lib/factory/state, ADR-0014)
      <project>/                          factory:factory 2750
        mailbox.git/                      the bare repo the VMs push to (hooks/ root's, as today)
        logs/                             the project's logs: vm-logs/, state/, history/ (as WS's development-logs/)
        from-vm/                          factory's drop: branches.bundle (ADR-0015)
        to-vm/                            the user's drop: main.bundle, user:factory 2750 (LAY-Q3)
    vms/                                  root:libvirt 2775: the pool `nbs` (base images, every VM's files)
  ```
- LAY-R3: **Owners.** `factory` can write nothing in `<root>`, `projects/` or `nbs-instance/` (INST-R5 holds); it only passes through `<root>`. The checks of WS-R6 apply to `<root>`, `projects/`, each workspace and `nbs-instance/`: plain segments, never a link, no parent owned by `factory` or writable by group `factory` or others. `exchange/` and everything under it is `factory`'s except `to-vm/` and the mailbox's `hooks/`. `vms/` gets the SELinux image label where SELinux is enforcing (WS-R8, ADR-0013).
- LAY-R4: **Created at install.** `install-host` (and so `nbs factory init`) creates `<root>`'s four folders with their owners, `exchange/state/` and `index/`, and the pool `nbs` in `vms/` when the host file names no pool (`libvirt.pool` names an existing one otherwise: WS-D13, nothing made). The root itself must exist and be the user's (the user chooses the disk); a missing root stops with the `mkdir` and `chown` to run. `add-project` creates `projects/<project>-ws/`, `worktrees/`, and `exchange/<project>/` with its folders; never the checkout.
- LAY-R5: **The hourly service.** Its `ReadWritePaths=` is `exchange/`, nothing else (never `factory`'s home). The checks of WS-R5 before reading or writing a project stay, on `exchange/<project>/`. A project added after `install-host` is seen at the next pass without rewriting the unit (the unit names `exchange/`, not each project).
- LAY-R6: **The user's run logs** (today `$XDG_STATE_HOME/nbs/`: `ui-runs/`, `provision-vm/`, `prune/last.json`, meeting reports) go to `nbs-instance/state/`, outside `data/` (a Git repo). Without the new layout they stay where they are.
- LAY-R7: **The switch.** Until a host has moved, every script keeps the old layout (`<paths.root>/<project>.git`, `<paths.root>/archive/`, the pool `libvirt.pool`); the new one is used when the host file sets `layout: "split"` (LAY-Q1). The WS target layout (`workspaces.root`, `<project>-ws/development-buffer.git`, `development-logs/`, `nobody-and-sons-instance/`, `/var/lib/factory/state`) is removed in LAY-S1: no host uses it outside the test host.
- LAY-R8: **The move.** `ops/migrate-layout.mjs --from <old root> [--host <h>] [--dry-run]`, run as the user (root steps through `sudo`, printed first), moves a host from the old layout to the new one, reusing WS-S5's pieces (`move-workspace` per project, `install-host`, `rewrite-gate-keys`, `provision-vm`'s origin exception), with WS-R10's rules: stops while a VM runs, the hourly pass runs or the pool lock is held; a rename on one filesystem, else copy, check, rename, the old copy left and named (raw logs are never deleted); resumable; a second run plans nothing. It moves, per project, the bare repo to `exchange/<project>/mailbox.git` and the archive to `exchange/<project>/logs/`; and the base images and VM files into `vms/` (WS-S5c's steps: `qemu-img rebase -u`, the domains' source files, the old pool left), then removes `libvirt.pool` from the host file (LAY-Q6). It also moves the user's own folders (LAY-Q5): each checkout into `projects/<project>-ws/<project>/`, followed by `git worktree repair` so its worktrees still find it, and the run logs into `nbs-instance/state/`. It refuses a checkout with uncommitted changes in a worktree it would break, and names it.
- LAY-R9: **Tested in the host copy** (DEV): a `*.testhost.mjs` builds the old layout with one project, runs the dry run (nothing changed), the move, a second run (nothing to do), then starts the VM, pushes through the gate into `exchange/<project>/mailbox.git`, and copies its logs into `exchange/<project>/logs/`.
- LAY-R10: **Documentation:** `docs/layout.md` rewritten for the new tree, `config/README.md` (`paths.root`, `layout`, `workspaces.root` gone), `docs/glossary.md` (factory root, exchange), `CONTRIBUTING.md` ("Where checkouts live"), `design.md` ("Archive and backup"), a runbook `docs/runbooks/move-layout.md`; the WS spec's status points here.

## Constraints
- Node built-in modules only (ADR-0002); every script that changes the system has `--dry-run` and is idempotent.
- AGENTS.md invariants: raw logs never deleted or rewritten; `factory` never writes a file root reads (INST-R5).
- The director's run 5 changes the hourly copy (LOGS-S2, S3): the code slices start after them, from `main`, so the copy moves once.

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| LAY-Q1 | How does a host say it has moved? | A temporary host-file key `layout: "split"`; absent, the old layout. Removed with the old layout (LAY-S7) | Another switch to name; or none: the new layout at once, and every host broken until it moves | The default: `layout: "split"` (by: user) | The host keeps working until it moves |
| LAY-Q2 | The folder names inside `exchange/<project>/` | `mailbox.git`, `logs/`, `from-factory/`, `to-factory/` | A rename in `layout.mjs` and the move | `mailbox.git`, `logs/`, `from-vm/`, `to-vm/` (by: user) | "factory" could mean the project, the `factory` account or the VM; the bundles come from and go to the VM |
| LAY-Q3 | Where the user's drop (`main.bundle`, ADR-0015) lives | In `exchange/<project>/to-vm/`, the user's, group `factory` readable: everything passing between the VMs and the user sits in `exchange/` | `factory` owns its parent and could replace the folder: it would then read its own `main.bundle`, a copy of public `main`, nothing more. Alternative: in the user's workspace, which `factory` would then have to pass through | The default: `exchange/<project>/to-vm/` (by: user) | Everything passing between the user and the VM stays in `exchange/`; `factory` never enters the projects folder |
| LAY-Q4 | The name of the user's run-log folder | `nbs-instance/state/` | A rename | The default: `nbs-instance/state/` (by: user) | It holds state as well as logs (`prune/last.json`) |
| LAY-Q6 | This host's file names the pool `scald`: keep it, or remove the name so the move puts the images and VM files in `vms/`? | Remove it at the move, so everything sits under the one root (the root on the same disk as `scald`, so the move is a rename) | The VM disks stay outside the root, in `scald`'s folder: two places | Remove it: the move drops `libvirt.pool` from the host file and moves the images and VM files into `vms/`; the root goes on the same disk as `scald` (by: user) | Everything under one root, and the move is a rename |
| LAY-Q5 | Does the move script also move the user's checkouts? | No: it prints the `mv` commands; the user's folders are never touched by the factory (WS non-goal) | The user types a few `mv` lines | Yes: it moves the checkouts (with `git worktree repair`) and the run logs (by: user) | The move is a one-time script for this installation, run by the user as themselves: no reason to make them type it |

## Decisions
- LAY-D1 (by: user, 2026-12-09): one root, split by owner, names `nobody-and-sons`, `projects`, `nbs-instance`, `exchange`, `vms`; the workspace level kept; `paths.root` the one setting, `workspaces.root` removed. Why: the user found too many places; owners stay unmixed; this host's home could never hold the VM disks. ADR: [ADR-0023](../adr/0023-one-root-split-by-owner.md).
- LAY-D2 (by: agent): a new spec rather than a rewrite of WS. Why: WS records what was built; LAY changes only the target, and is shorter to review. The WS slices' code is reused, not undone.
- LAY-D3 (by: agent): the WS target layout is dropped at once in LAY-S1, not migrated from. Why: no host runs it (the user's host has `workspaces.root` unset); only the test host's tests build it.

## Rejected alternatives
- Rewriting the WS spec in place: a 36 KB diff to review, and the record of what WS built would be lost.
- A link from the old paths to the new: root would follow links the user or `factory` could change (INST-R5, as in WS).
- Keeping `/var/lib/factory/state` for the state: one more place, and ADR-0014's reason (keep the hourly sandbox away from `authorized_keys`) holds as well with `exchange/state/`.

## Slices
Feature flag: the host-file key `layout: "split"` (LAY-Q1) — cleanup: LAY-S7, after the user's host has moved.

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| LAY-S1 | `layout.mjs` and the config: the new tree behind `layout: "split"`, `paths.root` its root; the WS target layout and `workspaces.root` removed; callers and tests follow (same functions, new values) | LAY-R1, R2, R7 | Behind the switch | | | todo |
| LAY-S2 | `install-host` creates the root's folders, `exchange/state/` and the pool in `vms/` (labelled on SELinux); `add-project` the workspace and `exchange/<project>/`; the owner checks | LAY-R3, R4 | Behind the switch | | | todo |
| LAY-S3 | The hourly units name `exchange/`; the pass's checks on `exchange/<project>/` | LAY-R5 | Behind the switch | | | todo |
| LAY-S4 | The user's run logs in `nbs-instance/state/` | LAY-R6 | Behind the switch | | | todo |
| LAY-S5 | `migrate-layout --from`: the per-project moves, the VM files and images into `vms/`, the user's checkouts and run logs | LAY-R8 | Usable alone (run by hand) | | | todo |
| LAY-S6 | The test-host run, `docs/layout.md`, the runbook and the other docs | LAY-R9, R10 | Docs and tests | | | todo |
| LAY-S7 | The old layout and the `layout` key removed, the gate's old-root form too (WS-S6's work), after the user's host has moved | LAY-R7 | Flag cleanup | | | todo |

### Slicing rationale
S1 changes values in one module, as WS-S1 made possible, and removes the unused WS target so only two layouts remain. S2 to S4 bring each owner's folders in behind the switch: what install creates, what `factory`'s service writes, what the user's tools write. S5 is the one step that changes a real host, run by hand after review; S6 runs S1 to S5 end to end in the host copy. S7 removes the old branch once nothing uses it.

## Contracts
- Config keys: `paths.root` (meaning and default change, S1), `layout` (new, S1; removed, S7), `workspaces.root` (removed, S1). `config/README.md`.
- Files under the root, and `exchange/state/` replacing `/var/lib/factory/state/` (ADR-0014's location).
- `ops/migrate-layout.mjs` flags (S5).
- The forced command still carries the mailbox's exact path (WS-R7): only the path changes.

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| LAY-R1, R2, R7 | unit (config check, paths in both layouts, WS-R2's scan) | |
| LAY-R3, R4 | unit (plans from observed owners and modes), integration (scratch folders) | |
| LAY-R5 | unit (unit file content), test host (a project added after install copied) | |
| LAY-R6 | unit (paths), integration | |
| LAY-R8 | unit (plan), integration (same and other filesystem) | |
| LAY-R9 | test host | |

## Closing
