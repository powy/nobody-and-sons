# Where the factory puts its files

This page lists every folder and file the factory creates or uses, on the host and in a project VM, with who writes it, who reads it and why it sits there. It is a reference for deciding where the factory's own state goes (WS-Q3, proposed [ADR-0014](adr/0014-factory-state-folder.md)). Every path is built in `ops/lib/layout.mjs` (WS-R2) unless a row says otherwise; each row cites the code (`file:line`, under `ops/` unless written otherwise).

Two layouts exist. **Today's** puts the mailboxes, the archive and the review index under `paths.root` (default `/srv/nbs`, `config/defaults.json`) and every image and VM disk in one libvirt pool (`libvirt.pool`, default `default`). The **WS layout** ([ADR-0010](adr/0010-per-project-workspaces.md), [WS spec](specs/WS-workspaces.md)) is switched on per host by `workspaces.root` and is being built (WS-S1 to S3a done). A user decision of 2026-12-08, not yet in the spec, changes it: **no libvirt pool per project**. By default one pool for the instance, in the instance folder, holds the base images and every VM's disk, seed and keys; it is created at instance setup, named `nbs` by default, and `libvirt.pool` can name an existing pool instead. The WS tables below follow that decision; rows it changes are marked **[12-08]**.

Status marks: *(spec only)* = named in a spec or ADR, no code yet; *(not built yet)* = a slice is planned; *(proposed)* = an ADR not accepted.

## 1. Host: the workspaces root (WS layout)

`<root>` = `workspaces.root`; `<ws>` = `<root>/<project>-ws`.

| Path | Owner:group mode | Written by | Read by | Holds | Created by | Why here | Ref |
|---|---|---|---|---|---|---|---|
| `<root>/` | user, others may pass (o+x) | user | everyone passing through | every workspace and the instance folder | the user, by hand | one root per host (ADR-0010); checked before any root step (WS-R6) | layout.mjs:83, lib/add-project-plan.mjs:152-157 |
| `<ws>/` | user:user 755 (owner of `<root>`) | user | user; `factory` and qemu pass through | one project's everything | add-project | one place per project (ADR-0010) | layout.mjs:91, lib/add-project-plan.mjs:161 |
| `<ws>/worktrees/` | user:user 755 | user | user | the user's local worktrees | add-project | next to the checkout, never inside | layout.mjs:95 |
| `<ws>/<project>/` | user | user (`git clone`) | user | the user's checkout | the user; never the factory | WS non-goal | *(spec only)* WS "Non-goals" |
| `<ws>/development-buffer.git/` | factory:factory 2750; `hooks/` root:root 755; `hooks/pre-receive` root 755 | `factory` (VM pushes through the gate) | user (group `factory`), hourly pass, UI | the mailbox: the agents' branches | add-project (root makes the empty folder, `factory` runs `git init`) | `factory` owns it inside the user's workspace; the hook stays root's (HOST-R9) | layout.mjs:96, lib/add-project-plan.mjs:50-58, 78-85 |
| `<ws>/development-logs/` (`vm-logs/agent-workflow/`, `vm-logs/claude/`, `state/`, `history/<stamp>/` (rewritten files only, LOGS), `incoming/<stamp>/`, `incoming/.partial/` and `incoming.lock` (the pass's staging folder, rsync's temporary files and the lock)) | factory:factory 750 | hourly pass | user (group `factory`) | the project's raw logs and director state, copied from the VM | add-project (`.`, `state/`); the copy makes the rest | logs stay with the project (ADR-0010) | layout.mjs:92-98, layout.mjs:133-149 (`incoming/`), lib/log-serve.mjs:30-33, lib/pull-logs-plan.mjs:46 (`history/`) |
| `<ws>/<project>-vm-development/` **[12-08]** | user 755 | create-vm | libvirt (qemu) | the VM's disk, seed, keys; pool `nbs-vm-<project>` | create-vm (WS-S2c, built) | was: the disk follows its project | layout.mjs:99-100, lib/create-vm-plan.mjs:176-199. **Dropped by the 12-08 decision**: the VM's files go to the instance pool (section 3) |
| `<ws>/drop/` | user, readable by group `factory` | user (`main.bundle`) | `factory` | `main` going into the mailbox | — | one writer per folder (ADR-0015) | *(proposed, not built yet: PRM-S0)* |
| `development-buffer-drop/` (in the workspace) | `factory`, readable by group `factory` | `factory` (`branches.bundle`) | user | branches going to the user | — | same | *(proposed, not built yet: PRM-S0)* |
| staging bare repo | user | user | user | branches taken from the bundle | — | the user never runs git in the mailbox | *(proposed, path not named yet: ADR-0015)* |

## 2. Host: the instance folder (WS layout)

`<inst>` = `<root>/nobody-and-sons-instance` (`instanceFolder`, layout.mjs:111).

| Path | Owner:group mode | Written by | Read by | Holds | Created by | Why here | Ref |
|---|---|---|---|---|---|---|---|
| `<inst>/` | user 755; nothing in or above it owned or writable by `factory` | user | root, user | the running factory | the user (INST) | running apart from developing (ADR-0010); INST-R5 | layout.mjs:111, lib/workspace-check.mjs |
| `<inst>/sources/` | user | user (`main` only) | root (runs the engine) | the engine checkout the host runs | — | a branch under review never runs as root | *(spec only: WS non-goal, INST-D5)* |
| `<inst>/data/` | user | user | root (config), user | instance repo: `config/hosts/<host>.json`, later `archive/`, `index/` | — | settings versioned, `factory` has no access (ADR-0006) | *(not built yet: INST-S1)*; today the host file is read from the engine checkout, lib/config.mjs:253 |
| `<inst>/images/` → the instance pool **[12-08]** | user (WS-R4); pool folder mode to settle | build-base-image, create-vm, prune (as the user, group `libvirt`) | libvirt (qemu) | base images and, **[12-08]**, every VM's disk, seed and keys (file names in section 3) | instance setup **[12-08]** (WS-S4 planned a `create`d pool `nbs-base-images`) | one shared image (ADR-0010); one pool to manage **[12-08]** | *(not built yet: WS-S4)*; folder name inside `<inst>` not settled |

## 3. Host: the libvirt pool

Today: the pool `libvirt.pool` (`default` in the defaults, `scald` on this host). When install-host or `ops/libvirt-pool.mjs` defines a missing pool, its folder is `/var/lib/libvirt/images/nbs-<pool>`, root:libvirt 2775 (HOST-D8, lib/libvirt-pool-plan.mjs:8-13); an existing pool keeps its own folder. WS spec: pools `nbs-base-images` and `nbs-vm-<project>`; **[12-08]**: one pool, `nbs` by default. The files are the same in every case; only their folder changes.

| File in the pool folder | Mode | Written by | Read by | Holds | Ref |
|---|---|---|---|---|---|
| `ubuntu-<rel>-server-cloudimg-<arch>-<build>.img` (`.part` while downloading) | 644 | build-base-image | build-base-image | the upstream image, never modified (IMG-R3) | layout.mjs:48, lib/libvirt.mjs:99-110 |
| `nbs-base-<stamp>.qcow2`, `nbs-base-<stamp>.json` | 444 | build-base-image | create-vm, prune | a published base image and its manifest (IMG-R4) | layout.mjs:155-160, lib/libvirt.mjs:211 |
| `nbs-base-<stamp>.build.qcow2`, `.seed/`, `.seed.iso`, `.console.log`, `.status.raw` | 644 | build-base-image | build-base-image | one build's working files (the console log stays after a failure) | layout.mjs:161-165, lib/libvirt.mjs:134-167 |
| `nbs-<project>.qcow2` | libvirt's | create-vm (overlay on a base image) | libvirt | the VM's disk | layout.mjs:132 |
| `nbs-<project>.seed/`, `nbs-<project>.seed.iso` | 644 | create-vm | libvirt (first boot) | cloud-init seed | layout.mjs:133-134, lib/libvirt.mjs:134-136 |
| `nbs-<project>.push.pub`, `nbs-<project>.known_hosts` | 644 | create-vm (read from the VM) | authorize-vm, vm-log-key, provision-vm, the user's `~/.ssh/config` | the VM's push key; its pinned host key | layout.mjs:135-136, lib/libvirt.mjs:294-299 |
| `nbs-pool.lock` (`.break` while taking over a stale one) | — | build-base-image, create-vm, prune | the same | builds, prunes and VM creations exclude each other (PRN-R3) | lib/pool-lock.mjs:9, 58 |

libvirt also keeps objects of its own, defined through `virsh` but stored by libvirt: the domains `nbs-<project>` and `nbs-build-<stamp>` (layout.mjs:125, 141), the pools, the network `default`, and the standard filter `clean-traffic` (lib/create-vm-plan.mjs:40).

## 4. Host: `/var/lib/factory` (the `factory` account's home)

| Path | Owner:group mode | Written by | Read by | Holds | Created by | Why here | Ref |
|---|---|---|---|---|---|---|---|
| `/var/lib/factory/` | factory:factory 750 | — | sshd, git-shell | `factory`'s home | install-host | FHS: a system account's state | layout.mjs:6, lib/install-host-plan.mjs:38 |
| `.ssh/`, `.ssh/authorized_keys` | factory:factory 700 / 600 | authorize-vm (as root, appends) | sshd | one line per VM: `restrict,command="git-gate <project> <mailbox>"` | install-host | sshd reads keys from the home | layout.mjs:8, lib/install-host-plan.mjs:39-40, lib/vm-access-plan.mjs:133 |
| `git-shell-commands/` (`git-gate`, `no-interactive-login`) | root:root 755, files 755 | install-host (from `ops/gate/git-gate.mjs`, shebang to the factory's Node) | git-shell | the gate | install-host | git-shell looks only there | lib/vm-access-plan.mjs:14-31 |
| `vm-keys/`, `vm-keys/<project>/` (`id_ed25519` 600, `.pub` 644, `.next`/`.next.pub` during rotation, `known_hosts` 644) | factory:factory 700 | vm-log-key (every change as `factory`) | hourly pass | `factory`'s key to copy one VM's logs; the VM's host key | install-host, vm-log-key | never in the pool, the root folder or `~/.ssh` (HRLY-R8) | layout.mjs:66, lib/vm-log-key-plan.mjs:12-23, 77 |
| `state/` (`hourly.lock`, `index/to-review.md`) | factory:factory 750 | hourly pass | user (group `factory`), UI, `nbs` | the factory's own state | install-host (WS layout) | see section 10 | *(proposed: ADR-0014, WS-R5; not built yet: WS-S3b)* |

## 5. Host: `/etc/nbs` (root-owned settings and public data)

| Path | Owner:group mode | Written by | Read by | Holds | Created by | Why here | Ref |
|---|---|---|---|---|---|---|---|
| `/etc/nbs/` | root:root 755 | — | — | — | install-host | FHS: host configuration | lib/install-host-plan.mjs:41 |
| `instance.json` | root 644 | install-host `--instance` | add-project (WS checks) | `{"path": …}` of the instance checkout | install-host | root-owned, so `factory` can't redirect it (INST-Q1) | layout.mjs:105, lib/workspace-check.mjs:51-61; *writing it: not built yet (INST-R4)* |
| `tokens/` (`<project>-project`, `<project>-backup`) | root:factory 750; files factory 600 | the user, by hand (`sudo install`) | add-project (fetch of `main`) | GitHub tokens (ADR-0003) | install-host | readable by `factory` only | layout.mjs:10, 36-37, lib/add-project-plan.mjs:121-128. *To be removed by ADR-0015 (proposed)* |
| `vm-keys/<project>.pub`, `<project>.next.pub` | root:root 755 / 644 | vm-log-key | provision-vm (as the user) | public halves of the log keys | install-host, vm-log-key | the user can't read `factory`'s home (HRLY-D5) | layout.mjs:68, lib/vm-log-key-plan.mjs:21-22, 58-59 |
| `vm-firewall.nft` | root 600 | vm-firewall | `nft -f` (the unit) | the VMs' firewall rules (tables `inet nbs_vm`, `bridge nbs_vm`) | vm-firewall | root only | lib/firewall-content.mjs:5, 12-15, lib/firewall-plan.mjs:49 |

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
| `/etc/systemd/system/nbs-hourly.service`, `nbs-hourly.timer` | root 644 | install-host | the hourly pass as `factory`, sandboxed (`ReadWritePaths=<paths.root>`) | systemd's place for local units | lib/hourly-units.mjs:7-8, 54, lib/plan.mjs:51 |
| `/etc/systemd/system/nbs-vm-firewall.service` | root 644 | vm-firewall | loads `/etc/nbs/vm-firewall.nft` at boot | same | lib/firewall-content.mjs:8-9 |
| `/etc/ssh/sshd_config.d/10-nbs.conf`, `/etc/systemd/system/ssh.socket.d/10-nbs.conf` | root 644 | install-host | sshd only on libvirt's bridge, only `factory` | sshd and systemd read only there | lib/vm-access-plan.mjs:58-61, 114-116 |
| `/etc/shells` (one line), `/etc/passwd`, `/etc/group` | system | install-host | `git-shell` as a valid shell; account `factory`; the user in group `factory` | system databases | lib/install-host-plan.mjs:85-97, 133 |
| user timers for `prune` and the meeting job; linger for the user | user | `nbs factory init\|update` | scheduled prune (PRN-R12), meeting job (PRM-D7) | systemd user units | *(spec only: PRN-S7, PRM-S5; file location not stated)* |

## 8. Host: the user's own folders

| Path | Mode | Written by | Read by | Holds | Ref |
|---|---|---|---|---|---|
| the engine checkout (`config/hosts/<host>.json`) | user | user | every script, install-host (copies the engine) | the host file until INST-S1 | lib/config.mjs:253 |
| `~/.ssh/id_ed25519.pub` | user | user | create-vm, provision-vm | the key put on `agent` in the VM | create-vm.mjs:24 |
| `~/.ssh/config` | user | the user (entry printed, never written) | ssh | `Host nbs-<project>`, `UserKnownHostsFile` = the pool's `.known_hosts` | lib/vm-content.mjs:103-105 |
| `~/.local/share/chezmoi` (or `dotfiles.source`) | user | user | build-base-image (`git archive HEAD`) | the dotfiles put in the image | build-base-image.mjs:126 |
| `$XDG_STATE_HOME/nbs/ui-runs/` (default `~/.local/state`), `running.json` | 700, files 600 | `nbs ui` | `nbs ui`, prune | the interface's run logs (UI-R10) | lib/ui-actions.mjs:211-213, 248, lib/ui-server.mjs:288-297 |
| `…/nbs/provision-vm/<project>-<stamp>.log` | 700 / 600 | provision-vm | user | each real run's plan and output | lib/provision-vm-plan.mjs:322, provision-vm.mjs:214-217 |
| `…/nbs/prune/last.json` | 700 / 600 | prune | user | the last prune report (PRN-R7) | lib/prune-state.mjs:5-12 |
| `…/nbs/meetings/<project>/` | — | meeting job | user | meeting reports (PRM-R7) | *(spec only: PRM-Q5)* |
| `~/.agent-workflow/`, `~/.config/` | — | not written by `ops/` | — | `prune` refuses to touch `~/.agent-workflow` | lib/prune-plan.mjs:77 |

## 9. In a project VM

System files, root-owned, mostly from the base image:

| Path | Mode | Written by | Holds | Ref |
|---|---|---|---|---|
| `/opt/nbs/node-v…/`, `/opt/nbs/node`; `/etc/profile.d/nbs-node.sh` | root | build | the factory's Node, on every login's PATH | lib/base-image-content.mjs:146-152 |
| `/usr/local/bin/chezmoi`, `/usr/local/bin/nbs-director` | 755 | build | dotfiles tool; the director launcher | lib/base-image-content.mjs:54, 167 |
| `/etc/systemd/user/nbs-director@.service` | 644 | build | the director's loop, a user unit of `agent` | lib/base-image-content.mjs:53, lib/nbs-vm-plan.mjs:20 |
| `/var/lib/systemd/linger/agent` | — | build | `agent`'s units run without a login | lib/base-image-content.mjs:194-195 |
| `/etc/sudoers.d/90-nbs-agent` | 440 | build | `agent` sudo without password (IMG-Q4) | lib/base-image-content.mjs:141-143 |
| `/etc/apt/apt.conf.d/20auto-upgrades`, `52nbs-no-automatic-reboot` | — | build | security updates, no reboot | lib/base-image-content.mjs:133-134 |
| `/etc/claude-code/managed-settings.json` | root 644 | build; provision-vm rewrites it | no permission prompts, unattended (IMG-R12) | lib/base-image-content.mjs:198-200, lib/provision-vm-plan.mjs:213, 458 |
| `/var/lib/nbs/first-boot.sh` | 700 | create-vm (cloud-init) | first boot: keys, `nbs-host` alias | lib/vm-content.mjs:56-61 |
| `/usr/local/libexec/nbs/log-serve`, `log-serve.conf` | root 755 / 644 | provision-vm | the one command `factory`'s log key may run (HRLY-D7) | lib/log-serve.mjs:11-12, lib/provision-vm-plan.mjs:531 |
| transient `nbs-director-stop-<project>.timer/.service` | — | `nbs director stop --at` (`systemd-run`) | a scheduled clean stop (CMD-R13) | lib/nbs-vm-plan.mjs:522, 575 |
| test host only: `/etc/nbs/test-host`, `/etc/ssh/sshd_config.d/05-nbs-dev.conf`, `/etc/systemd/system/ssh.socket.d/05-nbs-dev.conf` | root 644 | provision-vm | DEV-R4 marker and SSH drop-ins | layout.mjs:60, lib/provision-vm-plan.mjs:62-68, 611-613 |
| build VM only, removed before publishing: `/opt/nbs/build/` (`build.sh`, `dotfiles.tar.gz`), `/etc/systemd/system/nbs-build.service` | 700 / 644 / 600 | build-base-image (cloud-init) | the build | lib/base-image-content.mjs:17, 226, 264-272 |

`/home/agent` (owned by `agent` unless said):

| Path | Written by | Read by | Holds | Ref |
|---|---|---|---|---|
| `~/<project>/` | provision-vm (clone from `nbs-host:<mailbox>`), agents | director, agents | the project checkout | lib/provision-vm-plan.mjs:136 |
| `~/<project>-tasks/<id>/` | director loop | task sessions | worktrees for parallel tasks | skills/director/director-loop.mjs:710, 365 |
| `~/director/<project>/` (`goals.md`, `progress.md`, `roadmap.md`, `settings.json`, `status.json`, `tasks/`, `fill/`, `.nbs-loop.lock`, `.nbs-stop-requested`; a git repo) | provision-vm (default `goals.md`, repo), director, user | director, hourly copy (→ `state/`) | the director's state | lib/director-goals.mjs:6-9, skills/director/director-loop.mjs:704-718, 431 |
| `~/.agent-workflow/logs/<project>/` (`director/sessions/`, `director/loop.log`) | agents, director | hourly copy (→ `vm-logs/agent-workflow/`) | raw agent logs | skills/director/director-loop.mjs:713-716, lib/log-serve.mjs:31 |
| `~/.agent-workflow/venv`, `~/.agent-workflow/bin/env-guard.mjs` | build (venv); dotfiles (env-guard) | agents | shared Python venv; env-guard | lib/base-image-content.mjs:207, lib/vm-claude-settings.mjs:69 |
| `~/.claude/skills/director/` (`SKILL.md`, `TASK.md`, `director-loop.mjs`, `director-gate.mjs`, `lib/*.mjs`) | build, **root-owned** files | director | the director skill and loop | lib/base-image-content.mjs:32-54 |
| `~/.claude/projects/`, `~/.claude/settings.json`, `~/.claude.json` (600) | Claude Code; dotfiles; build and provision-vm adjust keys | hourly copy (`projects/` → `vm-logs/claude/`) | sessions; settings; folder trust | lib/log-serve.mjs:32, lib/provision-vm-plan.mjs:207, 407 |
| `~/.ssh/` (700): `authorized_keys`, `nbs_push`/`.pub`, `config`, `known_hosts` | first boot; provision-vm (log-key lines, host key) | sshd, ssh | the user's key and `factory`'s log keys (`from=…,restrict,command="log-serve …"`); push key; `Host nbs-host`; the host's key | lib/vm-content.mjs:9, 25-43, lib/log-serve.mjs:67-70, lib/provision-vm-plan.mjs:489, 519-523 |
| `~/.local/bin/` (`claude`, `ccusage`), `~/.local/share/chezmoi/`, `~/.config/chezmoi/chezmoi.toml` | build | agents | tools, dotfiles source and answers | lib/base-image-content.mjs:155-175 |
| `~/.local/share/nbs/` (`ccusage/`, `project-kit/`, `dotfiles-apply.log`, `mise-tools.txt`, `env-guard-unattended.txt`, `director-stop-<project>.sh`) | build, provision-vm, `nbs` | log-serve (`usage`), user | factory files that are `agent`'s | lib/base-image-content.mjs:158-216, lib/provision-vm-plan.mjs:27, lib/nbs-vm-plan.mjs:524-527, lib/log-serve.mjs:20 |
| `~/.cache/nbs-director/<project>/fill-work/` | director loop | fill session | work copies | skills/director/director-loop.mjs:711 |

## 10. Today vs WS layout

| Today | WS layout (spec) | WS layout with **[12-08]** |
|---|---|---|
| `<paths.root>/<project>.git` | `<ws>/development-buffer.git` | same |
| `<paths.root>/archive/<project>/` | `<ws>/development-logs/` | same |
| `<paths.root>/hourly.lock`, `<paths.root>/index/to-review.md` | `/var/lib/factory/state/…` *(proposed, ADR-0014)* | same |
| pool `libvirt.pool`: base images | `<inst>/images/`, pool `nbs-base-images` | instance pool `nbs` in `<inst>`, or `libvirt.pool` |
| pool `libvirt.pool`: VM disk, seed, push key, known_hosts | `<ws>/<project>-vm-development/`, pool `nbs-vm-<project>` | the same instance pool |
| forced command `git-gate <project> <paths.root>` | `git-gate <project> <mailbox>` (WS-R7) | same |
| host file in the engine checkout | `<inst>/data/config/hosts/` (INST) | same |
| `libvirt.pool`, `paths.root` removed at WS-S6 (WS-R9) | — | `libvirt.pool` stays, as the override |
| unchanged: `/var/lib/factory/{.ssh,git-shell-commands,vm-keys}`, `/etc/nbs/*`, `/opt/nbs/*`, units, `~/.local/state/nbs/`, the VM side | | |

## 11. Why so many places

- **Linux conventions (FHS).** Settings root reads go to `/etc` (`/etc/nbs`), a system account's state to `/var/lib` (`factory`'s home), root-installed software to `/opt` (`/opt/nbs`). A user's own logs go to `$XDG_STATE_HOME` (`~/.local/state/nbs`, UI-R10).
- **Fixed locations of other programs.** systemd reads units only from `/etc/systemd/{system,user}`; sshd only from `/etc/ssh/sshd_config.d`; sshd finds keys in the account's `~/.ssh`; git-shell finds commands only in `~/git-shell-commands`; logind's linger in `/var/lib/systemd/linger`; Claude Code's managed settings in `/etc/claude-code`; libvirt keeps its own definitions and labels its images folder for SELinux (HOST-D8, ADR-0013).
- **The `factory` boundary.** `factory` is the account closest to the VMs. It must never write a file root reads (INST-R5), the user's folders or the instance folder (WS-R6). So root's files (`/etc/nbs`, `/opt/nbs`, the hooks, the gate) and `factory`'s files sit in different places, and `factory`'s public data is published in `/etc/nbs/vm-keys` for the user (HRLY-D5). The other way, no process of the user or root runs git in `factory`'s mailbox, so refs cross only as bundles in drop folders (ADR-0015, proposed).
- **The hourly sandbox.** It may write only listed folders, never `authorized_keys`, so the state cannot sit at the top of `factory`'s home (ADR-0014).
- **Per project vs per host.** ADR-0010 groups a project's files in its workspace; the gate, keys, Node, engine and units are per host.
- **The VM side.** The image puts root-owned factory files where the VM's programs read them (`/etc`, `/usr/local`, `/opt/nbs`) and `agent`'s files in its home; the director skill is root-owned inside `agent`'s home so `agent` can't change it.

## 12. What could be grouped

| Option | What moves | Constraint it must respect |
|---|---|---|
| All of `factory`'s own state under `/var/lib/factory` | `state/` (lock, index) next to `vm-keys/` | the hourly sandbox lists `state/` only, never the home or `.ssh/` (ADR-0014) |
| All root-owned host settings under `/etc/nbs` | already: `instance.json`, `vm-keys/`, `vm-firewall.nft`; `tokens/` goes with ADR-0015 | units, sshd drop-ins and `/etc/shells` must stay where systemd and sshd read them |
| All root-installed programs under `/opt/nbs` | already: Node, engine; ADR-0015's wrappers could join | the gate must stay in `git-shell-commands`, the hook in each mailbox |
| One libvirt pool **[12-08]** | base images and VM files in one pool in `<inst>` | qemu must reach the folder (o+x); SELinux label (WS-R8); `factory` never writes `<inst>` (INST-R5); a project's disk no longer sits in its workspace (ADR-0010 changes) |
| The user's state in the instance folder | `~/.local/state/nbs/*`, meeting reports | `<inst>/data/` is a git repo (only readable files go there, INST-R6); raw run logs are not meant for Git (ADR-0010) |

**The factory's state folder (WS-Q3), not decided.** The lock and the review index belong to no project; `factory` writes them and the user reads them.

| Choice | For | Against |
|---|---|---|
| `/var/lib/factory/state/` (proposed ADR-0014, provisional WS-D2) | `factory` owns it; outside the workspaces and the instance; the sandbox lists it alone | one more folder in `factory`'s home |
| The top of `/var/lib/factory/` | simplest | the sandbox would reach `authorized_keys` |
| A `factory`-owned folder under the workspaces root (e.g. `<root>/nobody-and-sons-state/`) | next to everything else | the root is the user's (WS-R6); `factory`'s files spread over two trees |
| Inside the instance folder | with the running factory | refused by INST-R5 |
