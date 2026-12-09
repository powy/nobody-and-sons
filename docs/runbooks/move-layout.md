# Runbook: move a host to the split layout

`ops/migrate-layout.mjs` moves a host from the old layout (everything under the old `paths.root`, `/srv/nbs` by default, and the pool `libvirt.pool`) to one factory root split by owner ([ADR-0023](../adr/0023-one-root-split-by-owner.md), spec [LAY](../specs/LAY-layout.md), LAY-R8). This page is the same move step by step: each command, what it prints, what to check, how to resume, and what is left behind. Every folder of the result is described in [layout.md](../layout.md).

It moves:

| From (old layout) | To (split layout, under `<root>`) | Step |
|---|---|---|
| `~/.local/state/nbs/` (`ui-runs/`, `provision-vm/`, `prune/`, `meetings/`) | `nbs-instance/state/` | `move-user-state` (you) |
| each checkout you name with `--checkout <project>=<path>`, its worktrees repaired | `projects/<project>-ws/<project>/` | `move-checkouts` (you) |
| `<old root>/<project>.git` | `exchange/<project>/mailbox.git` | `move-workspace` (root) |
| `<old root>/archive/<project>/` | `exchange/<project>/logs/` | `move-workspace` (root) |
| with `--from-pool <pool>`: the base images and every VM's files in that pool | `vms/`, the pool `nbs` | `move-vm-files` (root) |
| `command="git-gate <project> <old root>"` in factory's `authorized_keys` | `command="git-gate <project> <mailbox>"`, same key | `rewrite-gate-keys` (root) |

The factory's own state (the hourly lock, `index/to-review.md`) is not copied: install-host makes `exchange/state/`, and the next hourly pass writes a new `to-review.md` there.

Run every command below from your checkout of this repo, as yourself. `migrate-layout` refuses to run as root: each step that needs root runs through `sudo` with the factory's Node (`/opt/nbs/node/bin/node`), and the command is printed before it runs.

## 0. Pick the moment
- A time with no meeting, while the VMs can stay off. On one filesystem every move is a rename (instant); across filesystems the mailboxes, archives, run logs and checkouts are copied at disk speed and checked first. The VM files move only by rename: `vms/` must be on the same filesystem as the old pool's folder (LAY-D11).
- Every VM shut off, no hourly pass running, the pool's lock free (no `build-base-image` or `prune` running): `migrate-layout` checks each and stops before any change.
- Commit or stash nothing special in your checkouts: uncommitted files move with them. A worktree whose record git can't follow stops the move of that checkout, named, with what to run.

## 1. Stop the VMs
```
node ops/nbs.mjs stop <project>                       # for each project: stops its director, then shuts the VM down
virsh --connect qemu:///system list --all             # every nbs-<project> says "shut off"
systemctl status nbs-hourly.service                   # "inactive (dead)": no pass running
```

## 2. Make the factory root
`<root>` is `paths.root`: an absolute path of plain segments, at least two levels deep, no folder name starting with a dot (LAY-R1). Default `/srv/nobody-and-sons`. Put it on the disk that should hold the VM disks: with `--from-pool`, on the same filesystem as the old pool's folder.
```
sudo mkdir -p <root> && sudo chown "$USER": <root> && chmod 755 <root>
namei -l <root>/x                                     # every parent: none factory's, none group- or other-writable, no link
df <root> /var/lib/libvirt/images/<pool folder>       # same filesystem ("Mounted on" alike) for a rename of the VM files
```
- `namei -l` walks a path and prints each component's owner and mode: the chain the scripts check (LAY-R3).

## 3. Switch the host file
In `config/hosts/<host>.json`, add the switch and the new root:
```
"layout": "split",
"paths": { "root": "<root>" }
```
- Leave `libvirt.pool` as it is: with `--from-pool` the move removes it once the VM files have moved (LAY-Q6, LAY-D12). Without `--from-pool`, the VMs stay in that pool.
- `paths.root` without a value would be `/srv/nobody-and-sons` in the split layout. The old root is given to the move with `--from`.
- From now on, every script uses the new layout. Run the move before anything else.

## 4. Read the plan
```
node ops/migrate-layout.mjs --from <old root> --from-pool <pool> --checkout <project>=<path> --dry-run
```
- `--from <old root>`: the old `paths.root` (`/srv/nbs` by default), holding `<project>.git` and `archive/`. Required.
- `--from-pool <pool>`: the pool the VM files and base images are in today (`scald` on xtortank). Leave it out to keep them there.
- `--checkout <project>=<path>`: once per checkout to move (LAY-Q5). Give the real path, not one through a link. Leave it out and your checkouts stay where they are; the report then says how to move or clone them later.
- `--host <name>`: another host file than this machine's name.

What it prints: one block per step, each with its own dry run's plan, then the report. A dry run changes nothing: it doesn't hold the timer, and it skips the checks and the records (the moves' own dry runs are the checks). Some root steps say they can't plan as you, "run with sudo": `rewrite-gate-keys` always (only `factory` reads its `authorized_keys`). To see what root sees, still without a change:
```
sudo /opt/nbs/node/bin/node ops/move-workspace.mjs <project> --from <old root> --dry-run
sudo /opt/nbs/node/bin/node ops/move-vm-files.mjs --from-pool <pool> --dry-run
sudo /opt/nbs/node/bin/node ops/rewrite-gate-keys.mjs --from <old root> --dry-run
```
Check: each move says **rename** or **copy** (a copy needs the files' size plus 10 % free on the target, and checks it); no stop; every VM file of the pool listed for `vms/`.

## 5. Run it
```
node ops/migrate-layout.mjs --from <old root> --from-pool <pool> --checkout <project>=<path>
```
The steps, and what each does by hand:
1. **Hold the hourly timer:** `sudo systemctl disable --now nbs-hourly.timer` (a reboot mid-move won't start it).
2. **Check every move** by its dry run (`move-user-state`, `move-checkouts`, `move-workspace` per project, `move-vm-files`): a target holding something else, too little space, a leftover staged copy, a running VM: it stops here, before any change.
3. **Record the old root** in `nbs-instance/state/moved-from.json` (`move-user-state --record-only`; it makes `nbs-instance/state/`).
4. **Your run logs** into `nbs-instance/state/` (`move-user-state`, as you).
5. **Your checkouts** into `projects/<project>-ws/<project>/` (`move-checkouts`, as you): it makes `projects/`, the workspace and `worktrees/` when missing; then rewrites the links of the worktrees inside the checkout and runs `git worktree repair` for the others, so `git worktree list` shows none "prunable".
6. **Each project's mailbox and logs** into `exchange/<project>/` (`move-workspace`, root), then recorded as moved in `moved-from.json`.
7. **The VM files** into `vms/` (`move-vm-files --from-pool`, root): each file renamed, each disk's backing path rewritten (`qemu-img rebase -u`), each domain pointed at its files' new paths. Then **`--drop-pool-key`** (as you): `libvirt.pool` is removed from the host file, the old file kept as `config/hosts/<host>.json.before-lay-s5b`.
8. **install-host** (root): the root's four folders with their owners, `exchange/state/`, the pool `nbs` in `vms/`, the hourly units for `exchange/`; it enables the timer again.
9. **The forced commands** (`rewrite-gate-keys`, root): each VM's line now names its mailbox.

The end: `Done.`, then the report: what to run next, what was left and where. Check:
```
systemctl is-enabled nbs-hourly.timer                 # enabled
ls <root>/exchange/<project>/                         # mailbox.git logs from-vm to-vm
cat <root>/nbs-instance/state/moved-from.json         # {"from": "<old root>", "moved": [...]}
(cd <root>/projects/<project>-ws/<project> && git worktree list --porcelain)   # no "prunable"
virsh --connect qemu:///system pool-list --all        # nbs active, the old pool still defined
```

## 6. If it stops
Fix what it names, then run the same command again: each step plans only what is left, and a move recorded in `moved-from.json` counts as done even though its old copy is still there. A second run after a success prints "Nothing to do." for every step.
- A failure before install-host leaves the timer held, and the report says so. To give the move up: `sudo systemctl enable --now nbs-hourly.timer` (and take the switch out of the host file).
- After a failure at `move-vm-files`, `--drop-pool-key` or install-host, keep the VMs stopped until a run gets past install-host: the pool `nbs` isn't defined before.
- A leftover `.nbs-move/` or `<target>.nbs-new` from an interrupted copy: the stop names it and says what to remove.

## 7. After the move
```
node ops/provision-vm.mjs <project>                   # each project, before its director resumes: the VM's remote points at the new mailbox
node ops/create-vm.mjs <project>                      # after --from-pool: rewrites ~/.ssh/config.d/nbs-<project> with known_hosts' new path
node ops/nbs.mjs start <project>; ssh nbs-<project> true   # the VM boots from vms/ and answers (the test host starts a moved domain, not over SSH)
nbs factory update                                    # from your own login session: installs the meeting job (PRM-S5)
```
- **Commit the host file** in the factory's checkout: `git add config/hosts/<host>.json` (the switch, the new root, `libvirt.pool` gone). Leave `config/hosts/<host>.json.before-lay-s5b` out of the commit.
- **SELinux** (Fedora and other enforcing hosts): `vms/` must carry the image label. `restorecon -R -n -v <root>/vms` must list nothing; if it lists files, run it without `-n`. This step is not covered by the test host.

## 8. What is left behind, and when to remove it
Nothing is deleted by the move (raw logs are never deleted by a script). Remove each by hand, when its condition holds:

| Left | When to remove it |
|---|---|
| `<old root>/` (`<project>.git`, `archive/`: factory's) | after a meeting has read the moved logs and a backup of `exchange/` has run: `sudo rm -rf <old root>` |
| `~/.local/state/nbs/` (copied across filesystems) | once `nbs-instance/state/` holds the runs you want |
| your old checkouts (copied across filesystems) | after checking the moved one (`git status`, `git worktree list`); work made in the old copy isn't in the new one |
| the old pool, still defined, with what isn't the factory's | when nothing else uses it: `virsh pool-undefine <pool>` |
| `config/hosts/<host>.json.before-lay-s5b` | once the committed host file works; never commit it |
| `nbs-instance/state/moved-from.json` | keep it: prune won't touch the old root while it names it, and a later run counts its moves as done |

## 9. Backup
The file backup of the root ([design](../design.md#archive-and-backup)) leaves out:
- `vms/`: the VM disks and base images (rebuilt, never restored);
- `.nbs-move/` and `.nbs-move.lock`: an interrupted copy's staging;
- the old root and any copy listed above, until removed: they duplicate what moved.
