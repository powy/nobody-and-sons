# Runbook: move a host to the split layout

`ops/migrate-layout.mjs` moves a host from the old layout (everything under the old `paths.root`, `/srv/nbs` by default, and the pool `libvirt.pool`) to one factory root split by owner ([ADR-0023](../adr/0023-one-root-split-by-owner.md), spec [LAY](../specs/LAY-layout.md), LAY-R8). This page is the same move step by step: each command, what it prints, what to check, how to resume, and what is left behind. Every folder of the result is described in [layout.md](../layout.md).

It moves:

| From (old layout) | To (split layout, under `<root>`) | Step |
|---|---|---|
| `~/.local/state/nbs/` (`ui-runs/`, `provision-vm/`, `prune/`, `meetings/`, `ui/`) | `nbs-instance/state/` (`meetings/` becomes `reviews/`, PRV-R9) | `move-user-state` (you) |
| each checkout you name with `--checkout <project>=<path>`, its worktrees repaired | `projects/<project>-ws/<project>/` | `move-checkouts` (you) |
| `<old root>/<project>.git` | `exchange/<project>/mailbox.git` | `move-workspace` (root) |
| `<old root>/archive/<project>/` | `exchange/<project>/logs/` | `move-workspace` (root) |
| with `--from-pool <pool>`: the base images and every VM's files in that pool | `vms/`, the pool `nbs` | `move-vm-files` (root) |
| `command="git-gate <project> <old root>"` in factory's `authorized_keys` | `command="git-gate <project> <mailbox>"`, same key | `rewrite-gate-keys` (root) |

The factory's own state (the hourly lock, `index/to-review.md`) is not copied: install-host makes `exchange/state/`, and the next hourly pass writes a new `to-review.md` there.

Run every command below from your checkout of this repo, as yourself. `migrate-layout` refuses to run as root: each step that needs root runs through `sudo` with the factory's Node (`/opt/nbs/node/bin/node`), and the command is printed before it runs.

## 0. Pick the moment
- A time when you aren't reviewing, while the VMs can stay off. On one filesystem every move is a rename (instant); across filesystems the mailboxes, archives, run logs and checkouts are copied at disk speed and checked first. The VM files move only by rename: `vms/` must be on the same filesystem as the old pool's folder (LAY-D11).
- Every VM shut off, no hourly pass running, the pool's lock free (no `build-base-image` or `prune` running): `migrate-layout` checks each and stops before any change.
- Your checkouts need no commit or stash first: uncommitted files move with them. A worktree whose record git can't follow (missing, or its `.git` file not writable by you) stops the move before any change, named, with what to run.

## 1. Stop the VMs and the interface
```
systemctl --user stop nbs-ui.service nbs-ui.socket    # when installed (RMT-R1): it writes in the old state folder until nbs factory update (section 7) starts it again
node ops/nbs.mjs stop <project>                       # for each project: stops its director, then shuts the VM down
virsh --connect qemu:///system list --all             # every nbs-<project> says "shut off"
systemctl status nbs-hourly.service                   # "inactive (dead)": no pass running
```

## 2. Make the factory root
`<root>` is `paths.root`: an absolute path of plain segments, at least two levels deep, no folder name starting with a dot (LAY-R1). Default `/srv/nobody-and-sons`. Put it on the disk that should hold the VM disks: with `--from-pool`, on the same filesystem as the old pool's folder.
```
virsh --connect qemu:///system pool-dumpxml <pool> | grep '<path>'   # the old pool's folder
sudo mkdir -p <root> && sudo chown "$USER": <root> && chmod 755 <root>
namei -l <root>                                       # <root> and every parent: none factory's, none group- or other-writable, no link
df <root> <old pool's folder>                         # same filesystem ("Mounted on" alike) for a rename of the VM files
```
- `pool-dumpxml` prints the pool's definition; its `<path>` line is the pool's folder.
- `namei -l` walks a path and prints each component's owner and mode: the chain the scripts check (LAY-R3).

## 3. Switch the host file
In `config/hosts/<host>.json`, add the switch and set `paths.root` to the new root (its old value, if the file had one, is what you give `--from` below):
```
"layout": "split",
"paths": { "root": "<root>" }
```
- Leave `libvirt.pool` as it is: with `--from-pool` the move removes it once the VM files have moved (LAY-Q6, LAY-D12). Without `--from-pool`, the VMs stay in that pool.
- Left unset, `paths.root` is `/srv/nobody-and-sons` in the split layout (and was `/srv/nbs`, the old root, before the switch).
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
2. **Check every move step** by its dry run (`move-user-state`, `move-checkouts`, `move-workspace` per project, `move-vm-files`): a target holding something else, too little space, a leftover staged copy, a running VM: it stops here, before any change.
3. **Record the old root** in `nbs-instance/state/moved-from.json` (`move-user-state --record-only`; it makes `nbs-instance/state/`).
4. **Your run logs** into `nbs-instance/state/` (`move-user-state`, as you).
5. **Your checkouts** into `projects/<project>-ws/<project>/` (`move-checkouts`, as you): it makes `projects/`, the workspace and `worktrees/` when missing; then rewrites the links of the worktrees inside the checkout and runs `git worktree repair` for the others, so `git worktree list` shows none "prunable".
6. **Each project's mailbox and logs** into `exchange/<project>/` (`move-workspace`, root), then recorded as moved in `moved-from.json`.
7. **The VM files** into `vms/` (`move-vm-files --from-pool`, root): each file renamed, each disk's backing path rewritten (`qemu-img rebase -u`: `-u`, unsafe mode, only rewrites the path written in the disk's header, without reading or copying any data; the base image is the same file, renamed), each domain pointed at its files' new paths. Then **`--drop-pool-key`** (as you): `libvirt.pool` is removed from the host file, the old file kept as `config/hosts/<host>.json.before-lay-s5b`.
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
- A failure before install-host leaves the timer held, and the report says so.
- **Giving the move up** is possible only while the run stopped at its checks (step 2, before "record the old root"): nothing has changed yet. Then `sudo systemctl enable --now nbs-hourly.timer` and take `layout` (and the new `paths.root`) out of the host file. From step 3 on, files may have moved: the only way out is to fix what the step names and run the same command again.
- After a failure at `move-vm-files`, `--drop-pool-key` or install-host, keep the VMs stopped until a run gets past install-host: the pool `nbs` isn't defined before.
- A leftover `.nbs-move/` or `<target>.nbs-new` from an interrupted copy: the stop names it and says what to remove.

## 7. After the move
Bring each VM back, one project at a time, in this order (the report prints the same lines):
```
virsh --connect qemu:///system start nbs-<project>    # the VM alone: nbs start would start its director too, which pushes to the old path
node ops/create-vm.mjs <project>                      # after --from-pool only: rewrites ~/.ssh/config.d/nbs-<project> with known_hosts' new path (it never starts an existing VM)
node ops/provision-vm.mjs <project>                   # needs the VM running: points the VM's origin at the new mailbox
ssh nbs-<project> true                                # the VM booted from its moved files and answers (the test host starts a moved domain, not over SSH)
node ops/nbs.mjs start <project>                      # last: its director resumes, pushing to the new mailbox
```
Then, once for the host:
```
node ops/nbs.mjs factory update                       # from your own login session: installs the review job (PRM-S5, nbs-review.timer)
```
- **Keep the host file local:** `config/hosts/<host>.json` (the switch, the new root, `libvirt.pool` gone) stays uncommitted after the move, and so does `config/hosts/<host>.json.before-lay-s5b` (LAY-D12, decided on 2026-12-11). The move's report still says to commit the host file: that line is outdated.
- **SELinux** (Fedora and other enforcing hosts): `vms/` must carry the image label, or qemu can't open the disks. `sudo restorecon -R -n -v <root>/vms` must list nothing (`restorecon` sets each file's label to the one the policy names for its path; `-n` only shows what it would change, `-v` lists it); if it lists files, run `sudo restorecon -R -v <root>/vms`. Not covered by the test host.
- **After the first review report:** it is in `<root>/nbs-instance/state/reviews/<project>/`, and nothing new in `~/.local/state/nbs/meetings/`. Not covered by the test host.

## 8. What is left behind, and when to remove it
Nothing is deleted by the move (raw logs are never deleted by a script). Remove each by hand, when its condition holds:

| Left | When to remove it |
|---|---|
| `<old root>/<project>.git` and `<old root>/archive/<project>/` of each moved project (factory's) | after a review has read the moved logs and a backup of `exchange/` has run, one project at a time (see below) |
| anything else in `<old root>/` (a project no longer declared, files of your own) | nothing moved it: it stays until you decide what to do with it |
| `~/.local/state/nbs/` (copied across filesystems) | once `nbs-instance/state/` holds the runs you want |
| your old checkouts (copied across filesystems) | after checking the moved one (`git status`, `git worktree list`); work made in the old copy isn't in the new one |
| the old pool, still defined, with what isn't the factory's | when nothing else uses it: `virsh --connect qemu:///system pool-destroy <pool>`, then `virsh --connect qemu:///system pool-undefine <pool>`. libvirt forgets the pool (destroy stops it, undefine removes its definition); its folder and the files in it stay |
| `<root>/.nbs-move/`, `<root>/.nbs-move.lock` (root's) | empty after a finished move; a staged copy left in it by an interrupted run is named by the next run's stop, with what to remove |
| `config/hosts/<host>.json.before-lay-s5b` | once the moved host file works; never commit it |
| `nbs-instance/state/moved-from.json` | keep it: prune won't touch the old root while it names it, and a later run counts its moves as done |

Removing the old root's copies: list first, then remove only what moved, each after checking its new copy. Raw logs are never deleted by an instruction that doesn't name what it deletes.
```
sudo ls -la <old root> <old root>/archive                                # what is there: only the declared projects' copies go
sudo diff -rq <old root>/archive/<project> <root>/exchange/<project>/logs   # expected: "Only in <root>/exchange/…" lines and grown logs (see below)
sudo rm -rf <old root>/archive/<project>                                  # only after that check
diff <(sudo -u factory git --git-dir <old root>/<project>.git for-each-ref) <(sudo -u factory git --git-dir <root>/exchange/<project>/mailbox.git for-each-ref)
                                                                          # expected: only ">" lines (branches pushed since the move)
sudo rm -rf <old root>/<project>.git                                      # only after that check
```
- `diff -rq` compares two trees and prints only the names of files that differ or exist on one side. "Only in <root>/exchange/…" is a log copied since the move. "Files … differ" is expected for a log that grew since: `sudo cmp <old file> <new file>` must say `EOF on <old file>` (the old one is the start of the new one). A line "Only in <old root>/…", or a `cmp` naming a differing byte, means the old copy holds something the new one doesn't: keep it and look.
- `for-each-ref` lists every branch and tag with its commit, run as `factory` (git refuses a repository owned by another user). A "<" line is a ref the moved mailbox lacks or has elsewhere: keep the old copy and look, unless the same branch has a ">" line too (pushed again since the move).

## 9. Backup
The file backup of the root ([design](../design.md#archive-and-backup)) leaves out:
- `vms/`: the VM disks and base images (rebuilt, never restored);
- `.nbs-move/` and `.nbs-move.lock`: an interrupted copy's staging;
- the old root and any copy listed above, until removed: they duplicate what moved.
