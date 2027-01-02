# Where the factory puts its files

This page lists every folder and file the factory creates or uses, on the host and in a project VM, with who writes it, who reads it and why it sits there. Every path is built in `ops/lib/layout.mjs` (WS-R2) unless a row says otherwise; rows cite the code (`file:line` or the function's name, under `ops/` unless written otherwise).

Two layouts exist while hosts move ([ADR-0023](adr/0023-one-root-split-by-owner.md), [LAY spec](specs/LAY-layout.md)):
- **The split layout** (`layout: "split"` in the host file, LAY-Q1): one factory root, `paths.root` (default `/srv/nobody-and-sons`), split by owner into `projects/`, `nbs-instance/`, `exchange/` and `vms/`. Sections 1 to 3.
- **The old layout** (no `layout` key): the mailboxes, the archive and the review index under `paths.root` (default `/srv/nbs`), images and VM files in the pool `libvirt.pool`, the user's run logs in `~/.local/state/nbs`. Section 10. A host moves once, with `ops/migrate-layout.mjs` ([runbook](runbooks/move-layout.md)); the old layout is removed after the user's host has moved (LAY-S7).

The places Linux imposes (sections 4 to 7) and the VM side (section 9) are the same in both.

## 1. Host: the factory root (split layout)

`<root>` = `paths.root`; `<ws>` = `<root>/projects/<project>-ws`; `<ex>` = `<root>/exchange/<project>`.

| Path | Owner:group mode | Written by | Read by | Holds | Created by | Why here | Ref |
|---|---|---|---|---|---|---|---|
| `<root>/` | user 755 | user | everyone passing through | the four folders below | the user, by hand (install-host stops with the `mkdir` and `chown` to run) | one root per host, on the disk the user chooses (ADR-0023, LAY-R1) | `splitFolders`, lib/install-host-plan.mjs |
| `projects/` | user 755 | user | user | one workspace per project | install-host; on a new root, the move's `move-checkouts` or `move-workspace`, whichever runs first (before install-host) | the user's code, apart from `factory`'s files (LAY-R3) | `splitFolders` |
| `<ws>/` | user 755 | user | user | `<project>/` (the user's checkout), `worktrees/`, later `staging.git` (PRM) | add-project | one place per project (ADR-0010) | `workspacePaths`, lib/add-project-plan.mjs |
| `<ws>/<project>/` | user | user (`git clone`; once, `migrate-layout --checkout`) | user, `nbs pr`, the review job | the user's checkout | the user; the factory never clones it | the factory never edits the user's code (LAY non-goal) | `checkoutPath` |
| `<ws>/worktrees/` | user 755 | user | user | the user's local worktrees | add-project | next to the checkout, never inside | `workspacePaths` |
| `nbs-instance/` | user 755; nothing in or above it owned or writable by `factory` | user | root, user | the running factory: `sources/`, `data/` (INST, not built yet), `state/` | install-host; on a new root, the move's "record the old root" step first | running apart from developing (ADR-0010); INST-R5 | `instanceFolder` |
| `nbs-instance/state/` (`ui-runs/`, `provision-vm/`, `prune/last.json`, `reviews/<project>/`, `moved-from.json`) | user 700, files 600 | `nbs ui`, provision-vm, prune, the review job; `migrate-layout` (the record of the move) | user, prune | the user's run logs and state (LAY-R6); the old root and each finished move (LAY-D8, D9) | the first writer, as the user; a missing `nbs-instance/` is refused ("run install-host first") | outside `data/` (a Git repo) | `userStatePaths`, `movedFromRecord`, lib/user-state.mjs |
| `nbs-instance/state/pr/` | user 700, files 600 | the user's commands (`nbs pr`), never `factory` | user | what `nbs pr` prepared and sent: `<project>/plans/<digest>.json`, a prepared plan, removed by the next `--prepare` once older than a day (SND-R6) | `nbs pr --prepare`, as the user; a missing `nbs-instance/` is refused | with the rest of the user's state (LAY-R6) | `userStatePaths` (`sent`) |
| `nbs-instance/state/ui/` (`service.json`, `devices.json`, `audit.jsonl`, `refusals.jsonl`, `refusals.1.jsonl`) | user 700, files 600 (`devices.json.lock`, only while the store changes: 644, a process ID) | the interface's service (`nbs-ui.service`), `nbs ui pair` and `nbs ui unpair`, never `factory` | `nbs ui`, `nbs ui devices`, the step `ui-service` | the interface's own files: its launch secret, new at each start, or why it refuses to run (RMT-R1); the paired devices and the pairing code waiting, as hashes (RMT-R5); the log of what those devices did, only ever added to and never pruned, and the forms refused on the remote name, 1 MiB and the file before (RMT-R8) | the service, at its start, or the first `nbs ui pair` or `nbs ui unpair` | with the rest of the user's state (LAY-R6) | `userStatePaths` (`ui`) |
| `nbs-instance/state/board/` | user 700, files 600 | `nbs ui` and the user's commands, never `factory` | user | the board: where each project's branches stand | nothing yet: named before its first writer | with the rest of the user's state (LAY-R6) | `userStatePaths` (`board`) |
| `exchange/` | factory:factory 2750 | `factory` | user (group `factory`), hourly pass | everything passing between the VMs and the user | install-host | the hourly service may write here and nowhere else (LAY-R5) | `splitFolders`, lib/hourly-units.mjs (`ReadWritePaths`) |
| `exchange/state/` (`hourly.lock`, `index/to-review.md`) | factory:factory 2750 | hourly pass | user, UI, `nbs` | the factory's own state | install-host | belongs to no project; away from `factory`'s `authorized_keys` (ADR-0014's reason) | `factoryPaths` |
| `<ex>/` | factory:factory 2750 | `factory` | user (group `factory`) | one project's exchange | add-project (`factory` makes it) | LAY-Q2 | `workspacePaths` |
| `<ex>/mailbox.git/` | factory:factory; `hooks/` root:root 755, `hooks/pre-receive` root 755 | `factory` (VM pushes through the gate) | user (group `factory`), hourly pass, UI | the agents' branches | add-project | the hook stays root's (HOST-R9) | `workspacePaths`, lib/add-project-plan.mjs |
| `<ex>/logs/` (`vm-logs/agent-workflow/`, `vm-logs/claude/`, `state/`, `history/<stamp>/`, `incoming/`, `incoming.lock`) | factory:factory | hourly pass | user (group `factory`) | the project's raw logs and director state, copied from the VM | add-project (`.`, `state/`); the copy makes the rest | logs stay with the project; raw logs are never deleted | `workspacePaths`, `incomingPaths` |
| `<ex>/from-vm/` | factory:factory 2750 | `factory` (`branches.bundle`) | user | branches going to the user | add-project, the move | one writer per drop (ADR-0015) | `workspacePaths` (`factoryDrop`) |
| `<ex>/to-vm/` | user:factory 2750 | user (`main.bundle`) | `factory` | `main` going into the mailbox | add-project, the move (root, through a walk that never follows a link) | LAY-Q3 | `workspacePaths` (`userDrop`) |
| `vms/` | root:libvirt 2775; SELinux `virt_image_t` where enforcing | build-base-image, create-vm, prune (as the user, group `libvirt`); the move (root) | libvirt (qemu) | the pool `nbs`: base images and every VM's files (section 3) | install-host (defines the pool `nbs` there when the host file names no pool) | one pool for the instance (WS-D13); under the one root (LAY-Q6) | `instancePoolFolder` |
| `.nbs-move/`, `.nbs-move.lock` | root 700 (710 group `factory` while `factory` checks a staged mailbox) | `migrate-layout`'s `move-workspace` | root | a copy across filesystems, staged and checked before its rename; one move at a time | the move, only across filesystems | `factory` can't plant links where root writes (LAY-D10) | lib/move-workspace-plan.mjs |

## 2. Host: what the move leaves behind

`ops/migrate-layout.mjs` never deletes. After a move across filesystems, the old copies stay where they were and are named in its output: `<old root>/<project>.git`, `<old root>/archive/<project>/` (raw logs), `~/.local/state/nbs/…`, the old checkouts. After the VM files' move, the old pool stays defined with whatever isn't the factory's. `nbs-instance/state/moved-from.json` records the old root: prune refuses to touch it (LAY-D8), and a later run counts the recorded moves as done (LAY-D9). The host file's old copy is kept as `config/hosts/<host>.json.before-lay-s5b`; both stay local files, not committed (LAY-D12). The [runbook](runbooks/move-layout.md) says when each can go.

## 3. Host: the libvirt pool

Split layout: the pool `nbs` in `<root>/vms/`, or the pool `libvirt.pool` names (WS-D13: an existing pool, nothing made). Old layout: the pool `libvirt.pool` (`default` in the defaults); when install-host or `ops/libvirt-pool.mjs` defines a missing pool, its folder is `/var/lib/libvirt/images/nbs-<pool>`, root:libvirt 2775 (HOST-D8, lib/libvirt-pool-plan.ts). The files are the same in every case; only their folder changes.

| File in the pool folder | Mode | Written by | Read by | Holds | Ref |
|---|---|---|---|---|---|
| `ubuntu-<rel>-server-cloudimg-<arch>-<build>.img` (`.part` while downloading) | 644 | build-base-image | build-base-image | the upstream image, never modified (IMG-R3); not moved by `migrate-layout` (LAY-D14) | layout.mjs, lib/libvirt.mjs |
| `nbs-base-<stamp>.qcow2`, `nbs-base-<stamp>.json` | 444 | build-base-image | create-vm, prune | a published base image and its manifest (IMG-R4) | `baseImageFiles` |
| `nbs-base-<stamp>.build.qcow2`, `.seed/`, `.seed.iso`, `.console.log`, `.status.raw` | 644 | build-base-image | build-base-image | one build's working files (the console log stays after a failure) | layout.mjs, lib/libvirt.mjs |
| `nbs-<project>.qcow2` | libvirt's | create-vm (overlay on a base image) | libvirt | the VM's disk | `vmFiles` |
| `nbs-<project>.seed/`, `nbs-<project>.seed.iso` | 644 | create-vm | libvirt (first boot) | cloud-init seed | `vmFiles` |
| `nbs-<project>.push.pub`, `nbs-<project>.known_hosts` | 644 | create-vm (read from the VM) | authorize-vm, vm-log-key, provision-vm, `nbs`, the user's `~/.ssh/config` | the VM's push key; its pinned host key | `vmFiles` |
| `nbs-pool.lock` (`.break` while taking over a stale one) | — | build-base-image, create-vm, prune, the VM files' move | the same | builds, prunes, VM creations and the move exclude each other (PRN-R3) | lib/pool-lock.mjs |

libvirt also keeps objects of its own, defined through `virsh` but stored by libvirt: the domains `nbs-<project>` and `nbs-build-<stamp>`, the pools, the network `default`, and the standard filter `clean-traffic` (lib/create-vm-plan.mjs).

## 4. Host: `/var/lib/factory` (the `factory` account's home)

| Path | Owner:group mode | Written by | Read by | Holds | Created by | Why here | Ref |
|---|---|---|---|---|---|---|---|
| `/var/lib/factory/` | factory:factory 750 | — | sshd, git-shell | `factory`'s home | install-host | FHS: a system account's state | layout.mjs:6, lib/install-host-plan.mjs:38 |
| `.ssh/`, `.ssh/authorized_keys` | factory:factory 700 / 600 | authorize-vm (as root, appends) | sshd | one line per VM: `restrict,command="git-gate <project> <mailbox>"` | install-host | sshd reads keys from the home | layout.mjs:8, lib/install-host-plan.mjs:39-40, lib/vm-access-plan.ts:291 |
| `git-shell-commands/` (`git-gate`, `no-interactive-login`) | root:root 755, files 755 | install-host (from `ops/gate/git-gate.mjs`, shebang to the factory's Node) | git-shell | the gate | install-host | git-shell looks only there | lib/vm-access-plan.ts:54-69 |
| `vm-keys/`, `vm-keys/<project>/` (`id_ed25519` 600, `.pub` 644, `.next`/`.next.pub` during rotation, `known_hosts` 644) | factory:factory 700 | vm-log-key (every change as `factory`) | hourly pass | `factory`'s key to copy one VM's logs; the VM's host key | install-host, vm-log-key | never in the pool, the root folder or `~/.ssh` (HRLY-R8) | layout.mjs:66, lib/vm-log-key-plan.mjs:12-23, 77 |

## 5. Host: `/etc/nbs` (root-owned settings and public data)

| Path | Owner:group mode | Written by | Read by | Holds | Created by | Why here | Ref |
|---|---|---|---|---|---|---|---|
| `/etc/nbs/` | root:root 755 | — | — | — | install-host | FHS: host configuration | lib/install-host-plan.mjs:41 |
| `instance.json` | root 644 | install-host `--instance` | add-project (WS checks) | `{"path": …}` of the instance checkout | install-host | root-owned, so `factory` can't redirect it (INST-Q1) | layout.mjs:105, lib/workspace-check.mjs:51-61; *writing it: not built yet (INST-R4)* |
| `tokens/` (`<project>-project`, `<project>-backup`) | root:factory 750; files factory 600 | the user, by hand (`sudo install`) | add-project (fetch of `main`) | GitHub tokens (ADR-0003) | install-host | readable by `factory` only | layout.mjs:10, 36-37, lib/add-project-plan.mjs:121-128. *To be removed by ADR-0015 (proposed)* |
| `vm-keys/<project>.pub`, `<project>.next.pub` | root:root 755 / 644 | vm-log-key | provision-vm (as the user) | public halves of the log keys | install-host, vm-log-key | the user can't read `factory`'s home (HRLY-D5) | layout.mjs:68, lib/vm-log-key-plan.mjs:21-22, 58-59 |
| `vm-firewall.nft` | root 600 | vm-firewall | `nft -f` (the unit) | the VMs' firewall rules (tables `inet nbs_vm`, `bridge nbs_vm`) | vm-firewall | root only | lib/firewall-content.mjs:5, 12-15, lib/firewall-plan.ts:90 |

## 6. Host: installed programs (`/opt/nbs`)

| Path | Owner:group mode | Written by | Read by | Holds | Created by | Why here | Ref |
|---|---|---|---|---|---|---|---|
| `/opt/nbs/` | root:root 755 | install-host | all | root's programs for the factory | install-host | FHS: add-on software, writable by root only | layout.mjs:12, lib/install-host-plan.mjs:50 |
| `node-v<version>-<platform>/`, `node` (link) | root | install-host (temporary `.node-v….tar.xz`, `.extract-*`) | gate, hook, hourly service, `sudo` runs | the factory's Node (ADR-0004); old releases kept | install-host | one Node by absolute path | layout.mjs:14-16, lib/host.mjs:157-158 |
| `engine-<digest>/`, `engine` (link); staging `engine-<digest>.nbs-new` | root, 755/644 | install-host | hourly service | `ops/` without tests, `config/*.json` (the host file included) | install-host | `factory` runs a copy it can't change (HRLY-D4) | layout.mjs:18, lib/engine.mjs:8-24, lib/hourly-units.mjs:87, hourly.mjs:25 |

Not on the host today: `/usr/local` (nothing written), a host sudoers rule. The pre-receive hook is installed in each mailbox's `hooks/` (section 1), the gate in `factory`'s home (section 4). ADR-0015 adds two root-owned wrappers and a narrow sudoers rule *(proposed, paths not named yet)*.

## 7. Host: systemd units and system files

| Path | Mode | Written by | Holds | Why here | Ref |
|---|---|---|---|---|---|
| `/etc/systemd/system/nbs-hourly.service`, `nbs-hourly.timer` | root 644 | install-host | the hourly pass as `factory`, sandboxed (`ReadWritePaths=`: `<root>/exchange` in the split layout, `<paths.root>` in the old) | systemd's place for local units | lib/hourly-units.mjs:7-8, 54, lib/plan.mjs:51 |
| `/etc/systemd/system/nbs-vm-firewall.service` | root 644 | vm-firewall | loads `/etc/nbs/vm-firewall.nft` at boot | same | lib/firewall-content.mjs:8-9 |
| `/etc/ssh/sshd_config.d/10-nbs.conf`, `/etc/systemd/system/ssh.socket.d/10-nbs.conf` | root 644 | install-host | sshd only on libvirt's bridge, only `factory` | sshd and systemd read only there | lib/vm-access-plan.ts:94-97, 164-167 |
| `/etc/shells` (one line), `/etc/passwd`, `/etc/group` | system | install-host | `git-shell` as a valid shell; account `factory`; the user in group `factory` | system databases | lib/install-host-plan.mjs:85-97, 133 |
| `~/.config/systemd/user/nbs-ui.service`, `nbs-ui.socket` | user 644 | `nbs factory init\|update` (step `ui-service`) | the interface as the user's service, and the socket that holds its port (RMT-R1, RMT-Q15) | the folder the user manager reads | lib/ui-service-plan.ts |
| user timers for `prune` and the review job (`nbs-prune`, `nbs-review`); linger for the user | user | `nbs factory init\|update` | scheduled prune (PRN-R12), review job (PRM-D7, PRV-R9) | systemd user units | *(spec only: PRN-S7, PRM-S5; file location not stated)* |

## 8. Host: the user's own folders

| Path | Mode | Written by | Read by | Holds | Ref |
|---|---|---|---|---|---|
| the engine checkout (`config/hosts/<host>.json`) | user | user; once, `migrate-layout` (removes `libvirt.pool`, LAY-D12) | every script, install-host (copies the engine) | the host file until INST-S1 | lib/config.mjs |
| `~/.ssh/id_ed25519.pub` | user | user | create-vm, provision-vm | the key put on `agent` in the VM | create-vm.mjs:24 |
| `~/.ssh/config.d/nbs-<project>`; one line `Include config.d/nbs-*` at the top of `~/.ssh/config` | user | create-vm (the entry file whole; of `~/.ssh/config`, that line only) | ssh | `Host nbs-<project>`, `UserKnownHostsFile` = the pool's `.known_hosts` (rewritten by create-vm after the VM files' move) | lib/ssh-entry-plan.ts (VM-R16) |
| old layout only: `$XDG_STATE_HOME/nbs/` (default `~/.local/state/nbs`): `ui-runs/`, `provision-vm/`, `prune/last.json`, `meetings/`, `ui/service.json`, `ui/devices.json`, `ui/audit.jsonl`, `ui/refusals.jsonl`, `ui/refusals.1.jsonl`; named, not written yet: `pr/`, `board/` | 700, files 600 | the interface, provision-vm, prune, the review job | user | the user's run logs; in the split layout they are in `nbs-instance/state/` (section 1) | `userStatePaths` |
| the user's checkouts, before the move | user | user | user | anywhere the user chose; `migrate-layout --checkout <project>=<path>` moves each into `<ws>/<project>/` once | lib/checkout-move.ts |
| `~/.agent-workflow/`, `~/.config/` | — | not written by `ops/` | — | `prune` refuses to touch `~/.agent-workflow` | lib/prune-plan.ts:98 |

## 9. In a project VM

System files, root-owned, mostly from the base image:

| Path | Mode | Written by | Holds | Ref |
|---|---|---|---|---|
| `/opt/nbs/node-v…/`, `/opt/nbs/node`; `/etc/profile.d/nbs-node.sh` | root | build | the factory's Node, on every login's PATH | lib/base-image-content.mjs:146-152 |
| `/usr/local/bin/nbs-director` | 755 | build | the director launcher | lib/base-image-content.mjs:54, 167 |
| `/etc/systemd/user/nbs-director@.service` | 644 | build | the director's loop, a user unit of `agent` | lib/base-image-content.mjs:53, lib/nbs-vm-plan.mjs:20 |
| `/var/lib/systemd/linger/agent` | — | build | `agent`'s units run without a login | lib/base-image-content.mjs:194-195 |
| `/etc/sudoers.d/90-nbs-agent` | 440 | build | `agent` sudo without password (IMG-Q4) | lib/base-image-content.mjs:141-143 |
| `/etc/apt/apt.conf.d/20auto-upgrades`, `52nbs-no-automatic-reboot` | — | build | security updates, no reboot | lib/base-image-content.mjs:133-134 |
| `/etc/claude-code/managed-settings.json` | root 644 | build; provision-vm rewrites it | no permission prompts, unattended (IMG-R12) | lib/base-image-content.mjs:198-200, lib/provision-vm-plan.mjs:213, 458 |
| only with `vm.generalReview`: `/etc/apparmor.d/bwrap` | 644 | build | lets bubblewrap create the user namespace of Codex's sandbox (CUT-R8) | lib/general-review-image.ts |
| `/var/lib/nbs/first-boot.sh` | 700 | create-vm (cloud-init) | first boot: keys, `nbs-host` alias | lib/vm-content.mjs:56-61 |
| `/usr/local/libexec/nbs/log-serve`, `log-serve.conf` | root 755 / 644 | provision-vm | the one command `factory`'s log key may run (HRLY-D7) | lib/log-serve.mjs:11-12, lib/provision-vm-plan.mjs:531 |
| transient `nbs-director-stop-<project>.timer/.service` | — | `nbs director stop --at` (`systemd-run`) | a scheduled clean stop (CMD-R13) | lib/nbs-vm-plan.mjs:522, 575 |
| test host only: `/etc/nbs/test-host`, `/etc/ssh/sshd_config.d/05-nbs-dev.conf`, `/etc/systemd/system/ssh.socket.d/05-nbs-dev.conf` | root 644 | provision-vm | DEV-R4 marker and SSH drop-ins | layout.mjs:60, lib/provision-vm-plan.mjs:62-68, 611-613 |
| build VM only, removed before publishing: `/opt/nbs/build/` (`build.sh`, `kit.tar.gz`), `/etc/systemd/system/nbs-build.service` | 700 / 644 / 600 | build-base-image (cloud-init) | the build | lib/base-image-content.mjs:17, 226, 264-272 |

`/home/agent` (owned by `agent` unless said):

| Path | Written by | Read by | Holds | Ref |
|---|---|---|---|---|
| `~/<project>/` | provision-vm (clone from `nbs-host:<mailbox>`), agents | director, agents | the project checkout | lib/provision-vm-plan.mjs:136 |
| `~/<project>-tasks/<id>/` (`<id>.2`… beside a kept one) | director loop | task sessions | worktrees for parallel tasks | skills/director/director-loop.mjs:710, 365 |
| `~/<project>-corrector/` | director loop | director loop | the corrector's one worktree, detached: the refreshes of delivered branches, the upkeep and impact sessions (ROL-R8); made again when missing; one git can't use is kept beside as `….broken-<stamp>`, to remove by hand | `prepareCorrector`, skills/director/director-loop.mjs |
| `~/director/<project>/` (`goals.md`, `progress.md`, `roadmap.md`, `settings.json`, `approved-specs` (optional, the user's approvals of specs before their merge, written by hand or by `nbs director approve-spec`, read by the loop, REV-R6), `status.json`, `tasks/`, `fill/`, `reviews/<id>.md` and `checks/<type>/<slug>.json` (written by the loop at each push, REV-S1), `check-passes/<commit>.json` (written by `nbs-director full-check`, read and removed by the loop, never committed, CHK-D6) and `check-passes/run-<ms>-<pid>.json` (the full checks' runs with several builders, likewise, DIR-D25), `builders-proof.json` (the loop's, DIR-R16), `.nbs-prove-builders` (its request, by `nbs director prove-builders`), `cuts/` and `briefs/` (optional, the user's, installed like `roadmap.md`, `goals.md` and `settings.json` by `nbs director send`, CUT-R11), `sent/<stamp>/` (what a send replaced, CUT-R11), `.nbs-loop.lock`, `.nbs-stop-requested`; a git repo) | provision-vm (default `goals.md`, repo), director, user | director, hourly copy (→ `state/`) | the director's state | lib/director-goals.mjs:6-9, skills/director/director-loop.mjs:704-718, 431 |
| `~/.agent-workflow/logs/<project>/` (`director/sessions/`, `director/loop.log`) | agents, director | hourly copy (→ `vm-logs/agent-workflow/`) | raw agent logs | skills/director/director-loop.mjs:713-716, lib/log-serve.mjs:31 |
| `~/.agent-workflow/venv`, `~/.agent-workflow/bin/env-guard.mjs` | build (venv); the kit, `install.mjs --vm` (env-guard) | agents | shared Python venv; env-guard | lib/base-image-content.mjs:207, lib/vm-claude-settings.mjs:69 |
| `~/.claude/skills/director/` (`SKILL.md`, `TASK.md`, `director-loop.mjs`, `director-gate.mjs`, `lib/*.mjs`) | build, **root-owned** files | director | the director skill and loop | lib/base-image-content.mjs:32-54 |
| `~/.claude/projects/`, `~/.claude/settings.json`, `~/.claude.json` (600) | Claude Code; the kit, `install.mjs --vm` (settings); build and provision-vm adjust keys | hourly copy (`projects/` → `vm-logs/claude/`) | sessions; settings; folder trust | lib/log-serve.mjs:32, lib/provision-vm-plan.mjs:207, 407 |
| `~/.ssh/` (700): `authorized_keys`, `nbs_push`/`.pub`, `config`, `known_hosts` | first boot; provision-vm (log-key lines, host key) | sshd, ssh | the user's key and `factory`'s log keys (`from=…,restrict,command="log-serve …"`); push key; `Host nbs-host`; the host's key | lib/vm-content.mjs:9, 25-43, lib/log-serve.mjs:67-70, lib/provision-vm-plan.mjs:489, 519-523 |
| `~/.local/bin/` (`claude`, `ccusage`, `codex`; only with `vm.generalReview`: `codex-code-mode-host`) | build | agents | tools | lib/base-image-content.mjs:155-175 |
| `~/.local/share/nbs/` (`ccusage/`, `project-kit/`, `mise-tools.txt`, `env-guard-unattended.txt`, `director-stop-<project>.sh`) | build, provision-vm, `nbs` | log-serve (`usage`), user | factory files that are `agent`'s | lib/base-image-content.mjs:158-216, lib/provision-vm-plan.mjs:27, lib/nbs-vm-plan.mjs:524-527, lib/log-serve.mjs:20 |
| `~/.cache/nbs-director/<project>/fill-work/` | director loop | fill session | work copies | skills/director/director-loop.mjs:711 |

## 10. The old layout, and where each thing goes

| Old layout | Split layout |
|---|---|
| `<paths.root>/<project>.git` | `<root>/exchange/<project>/mailbox.git` |
| `<paths.root>/archive/<project>/` | `<root>/exchange/<project>/logs/` |
| `<paths.root>/hourly.lock`, `<paths.root>/index/to-review.md` | `<root>/exchange/state/hourly.lock`, `…/index/to-review.md` |
| the pool `libvirt.pool`: base images, VM disks, seeds, push keys, known_hosts | the pool `nbs` in `<root>/vms/` (`libvirt.pool` removed from the host file by the move) |
| the user's checkouts, anywhere | `<root>/projects/<project>-ws/<project>/` |
| `~/.local/state/nbs/` (`ui-runs/`, `provision-vm/`, `prune/`, `meetings/`, `ui/`) | `<root>/nbs-instance/state/` (`meetings/` becomes `reviews/`, PRV-R9) |
| forced command `git-gate <project> <paths.root>` | `git-gate <project> <mailbox>` (WS-R7) |
| hourly unit `ReadWritePaths=<paths.root>` | `ReadWritePaths=<root>/exchange` |
| unchanged: `/var/lib/factory/{.ssh,git-shell-commands,vm-keys}`, `/etc/nbs/*`, `/opt/nbs/*`, the other units, the VM side | |

## 11. Why so many places

- **Linux conventions (FHS).** Settings root reads go to `/etc` (`/etc/nbs`), a system account's state to `/var/lib` (`factory`'s home), root-installed software to `/opt` (`/opt/nbs`). The user's own run logs went to `$XDG_STATE_HOME` (UI-R10); the split layout puts them under the one root, in `nbs-instance/state/` (LAY-R6), so everything the user meets sits in one tree.
- **Fixed locations of other programs.** systemd reads units only from `/etc/systemd/{system,user}`; sshd only from `/etc/ssh/sshd_config.d`; sshd finds keys in the account's `~/.ssh`; git-shell finds commands only in `~/git-shell-commands`; logind's linger in `/var/lib/systemd/linger`; Claude Code's managed settings in `/etc/claude-code`; libvirt keeps its own definitions and labels its images folder for SELinux (HOST-D8, ADR-0013).
- **The `factory` boundary.** `factory` is the account closest to the VMs. It must never write a file root reads (INST-R5), the user's folders or the instance folder (WS-R6). So root's files (`/etc/nbs`, `/opt/nbs`, the hooks, the gate) and `factory`'s files sit in different places, and `factory`'s public data is published in `/etc/nbs/vm-keys` for the user (HRLY-D5). The other way, no process of the user or root runs git in `factory`'s mailbox, so refs cross only as bundles in the drop folders `from-vm/` and `to-vm/` (ADR-0015).
- **The hourly sandbox.** It may write only listed folders, never `authorized_keys`, so its state sits in `exchange/state/`, never at the top of `factory`'s home (ADR-0014's reason).
- **Per owner, under one root.** ADR-0023 splits the root by owner: the user's code (`projects/`), the running factory (`nbs-instance/`), what `factory` writes (`exchange/`), libvirt's images (`vms/`). A project's files are in its workspace and its exchange folder; the gate, keys, Node, engine and units are per host.
- **The VM side.** The image puts root-owned factory files where the VM's programs read them (`/etc`, `/usr/local`, `/opt/nbs`) and `agent`'s files in its home; the director skill is root-owned inside `agent`'s home so `agent` can't change it.
