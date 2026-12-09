# Runbook: move a host to the workspaces

`ops/migrate-workspaces.mjs` moves a host from the old layout (everything under `paths.root`, `/srv/nbs` by default) to one workspace per project ([ADR-0010](../adr/0010-per-project-workspaces.md), spec [WS](../specs/WS-workspaces.md), WS-R10). This page is the same move step by step, with what each command does, so it can be understood, checked and finished by hand.

It moves, per project:

| From (old layout) | To (workspaces) |
|---|---|
| `<paths.root>/<project>.git` | `<workspaces.root>/<project>-ws/development-buffer.git` (the mailbox) |
| `<paths.root>/archive/<project>/` | `<workspaces.root>/<project>-ws/development-logs/` |
| `command="git-gate <project> <paths.root>"` in factory's `authorized_keys` | `command="git-gate <project> <mailbox>"`, same key |

The factory's own state (the hourly lock, `index/to-review.md`) is not copied: install-host makes `/var/lib/factory/state/`, and the next hourly pass writes a new `to-review.md` there ([ADR-0014](../adr/0014-factory-state-folder.md)).

**Not supported yet:** a host whose pool would be the instance's `nbs`: its host file names no `libvirt.pool`, or names `nbs` itself. Its VMs would have to move into the instance pool, and `migrate-workspaces` stops with a message saying so. A host that names another pool keeps it, and no VM file moves.

Run every command below from your checkout of this repo. `sudo "$(mise which node)"` runs your own Node as root: `sudo node` would find no Node, or the distribution's, too old for these scripts.

## 0. Pick the moment
- Pick a time with no meeting, while the VMs can stay off: the copy runs at disk speed when the workspaces are on another filesystem than `paths.root`.
- Every VM must be shut off, and no hourly pass may be running.
- The pool's lock must be free: no `build-base-image` or `prune` running.

## 1. Stop the VMs
```
node ops/nbs.mjs stop <project>                       # for each project: stops its director, then shuts the VM down
virsh --connect qemu:///system list --all             # every nbs-<project> says "shut off"
systemctl status nbs-hourly.service                   # "inactive (dead)": no pass running
```

## 2. Choose and make the workspaces root
`workspaces.root` is the parent of every `<project>-ws/` and of `nobody-and-sons-instance/` (WS-R1):
- an absolute path of plain segments, at least two levels deep;
- no folder name starting with a dot.

The scripts check it before any change (WS-R6):
- neither it nor any parent may be owned by `factory`, writable by group `factory` or by others, or a link;
- `factory` must be able to pass through every parent (execute), to reach its mailbox and logs.

So a home folder at mode 750 doesn't work as a parent.
```
mkdir -p <workspaces.root>                            # yours
chmod 755 <workspaces.root>
namei -l <workspaces.root>/x                          # every parent: owner, mode; none factory's, none group/other-writable
```
- `namei -l` walks a path and prints each component's owner and mode: the chain the scripts check.

## 3. Set it in the host file
In `config/hosts/<host>.json`, add:
```
"workspaces": { "root": "<workspaces.root>" }
```
- Keep `paths.root`: the migration reads it to find the old layout (WS-R9). It is removed later (WS-S6).
- From now on, every script uses the new layout. Run the migration before anything else: until then, the VMs' forced commands still name the old root.

## 4. Read the plan
```
node ops/migrate-workspaces.mjs --dry-run
```
- **Who runs it:** you, never root. Each step that needs root runs through `sudo`, and the command is printed before it runs (CMD-D2).
- **What a dry run does:** it runs each step with its own `--dry-run`, as you, and changes nothing.
- **What it can't see:** some steps may say they could not plan, "run with sudo". `rewrite-gate-keys` always does (only `factory` reads its `authorized_keys`); `move-workspace` does when you can't read `factory`'s folders (you can once you are in group `factory`, which install-host set up). The run still goes through every step.

To see the whole plan root sees, still without changing anything:
```
sudo "$(mise which node)" ops/move-workspace.mjs <project> --dry-run     # each project: rename, or copy + check + rename
sudo "$(mise which node)" ops/install-host.mjs --dry-run                 # state folder, hourly units for the workspaces
sudo "$(mise which node)" ops/rewrite-gate-keys.mjs --dry-run            # the forced commands' new lines
```
`move-workspace` says, per folder, which of these it will do:
- **a rename** (one filesystem): instant and atomic;
- **a copy** (another filesystem): it needs the files' on-disk size plus 10 % free on the target, and checks that.

## 5. Run it
```
node ops/migrate-workspaces.mjs
```
The steps, and what each does by hand:

1. **Hold the hourly timer** with `sudo systemctl disable --now nbs-hourly.timer`.
   - It stops the timer and keeps it off across a reboot. Otherwise the old engine would run on half-moved data.
2. **Check every move** first, with `sudo "$(mise which node)" ops/move-workspace.mjs <project> --dry-run`. Anything that would stop a move stops the run here, before anything moves:
   - a target with other content;
   - a leftover `.nbs-new`;
   - too little space.
3. **Move each project** with `sudo "$(mise which node)" ops/move-workspace.mjs <project>`. First it makes `<project>-ws/` and `worktrees/` (yours, 755). Then, on one filesystem:
   ```
   mv <paths.root>/<project>.git <ws>/development-buffer.git      # rename(2): owners, modes and root's hooks/ unchanged
   mv <paths.root>/archive/<project> <ws>/development-logs
   ```
   Across filesystems, for each folder:
   ```
   cp -a --no-target-directory <from> <to>.nbs-new                 # -a keeps owners, modes, links, times
   # compare every entry's kind, size, owner and mode; then, for the mailbox only, as factory, never as root:
   sudo -u factory git --git-dir=<to>.nbs-new fsck --no-dangling
   mv <to>.nbs-new <to>
   ```
   - The old copy is left where it was, and the report names it: raw logs are never deleted by a script.
4. **Run install-host**, `sudo "$(mise which node)" ops/install-host.mjs`, for the new layout:
   - the state folder `/var/lib/factory/state/`;
   - the hourly units, sandboxed to each workspace's `development-logs/` and mailbox;
   - `systemctl enable --now nbs-hourly.timer` again.
5. **Rewrite the forced commands**, `sudo "$(mise which node)" ops/rewrite-gate-keys.mjs`.
   - Only a line exactly as `authorize-vm` wrote it is rewritten; any other line naming a project stops the run.
   - `factory` reads and writes the file itself.

**The report at the end** says what is left to do:
- run `provision-vm` for each project;
- remove the folder `<paths.root>` once you no longer need it (keep the key in the host file until WS-S6);
- if the run stopped, the timer's state.

## 6. If it stops
The run is resumable: each step plans only what is left, and a second run after a complete one moves nothing.
- **"`<target>.nbs-new` is left from an interrupted copy"**: a copy was cut short. Look at it, remove it (`sudo rm -rf <target>.nbs-new`), and run again. The source is still complete.
- **"`<target>` exists with other content"**: the target was already moved, then changed since, by a push or a log pull. The old copy is no longer the same, so it can't be used to check the target. Compare them by hand and remove the old copy. Until then, every run stops here.
- **The timer**: the run holds it until install-host turns it back on.
  - Check it with `systemctl is-enabled nbs-hourly.timer`.
  - The next complete run turns it back on.
  - Giving the migration up is simple only before anything has moved (a stop at a check): turn the timer back on yourself with `sudo systemctl enable --now nbs-hourly.timer`, and take `workspaces` out of the host file.
- **Once a folder has moved**, the way out is forward: fix the cause and run again. Going back means undoing each step by hand: move each renamed folder back with `sudo mv` (a copied one is still in its old place), put each forced command back to `command="git-gate <project> <paths.root>"` if `rewrite-gate-keys` ran (as `factory`, in `/var/lib/factory/.ssh/authorized_keys`), take `workspaces` out of the host file, then run `sudo "$(mise which node)" ops/install-host.mjs` again for the old layout's units.

## 7. Start the VMs again
For each project:
```
virsh --connect qemu:///system start nbs-<project>     # provision-vm needs the VM running
node ops/provision-vm.mjs <project>                    # sets the VM's origin to the mailbox (shown in its plan)
node ops/nbs.mjs start <project>                       # starts the director
```
- **Not `nbs start` first:** it fetches from `origin`, which still names the old path until `provision-vm` has run; the gate refuses it. Until then, the VM's pushes are refused too. `provision-vm` changes only an `origin` that is exactly the project's old URL; any other origin stops it, as before (WS-D5).
- **`~/.ssh/config`**: nothing changes, because the VM files stay in their pool, so `UserKnownHostsFile` keeps its path.

## 8. Check, then clean up
```
sudo -u factory git --git-dir=<ws>/development-buffer.git log --oneline -3 --all   # the mailbox, as factory
sudo systemctl start nbs-hourly.service; systemctl status nbs-hourly.service       # a pass on the new layout: "status=0/SUCCESS"
cat /var/lib/factory/state/index/to-review.md
```
Once satisfied, remove what is left under `paths.root` by hand:
- the old bare repos and archives, if they were copied;
- `index/` and `hourly.lock`.

They are `factory`'s files: look before you delete (`sudo ls -la <paths.root>`).
