# WS: Per-project workspaces in the scripts

Scope: workspaces
Status: draft (written unattended by the director, 2026-12-07; the defaults accepted by the user on 2026-12-08, WS-Q8 answered; **WS-Q3 provisional: to review again**)

## Goal
The scripts follow [ADR-0010](../adr/0010-per-project-workspaces.md): everything about one project sits in its workspace folder under one per-host root, the running factory has its own folder next to them, and an existing host moves to that layout in one reviewed run of a migration script.

## Non-goals
- The user's checkout and worktrees: the factory never clones, moves or edits them. `<project>/` and `worktrees/` are the user's (ADR-0010); `add-project` prints how to clone into the workspace.
- The instance repo's content and its copy job (INST spec): only its folder's place changes here.
- Running the engine from `sources/` (root's copy of `main`): the folder is named here; switching the scripts to it is its own task (it changes how `nbs` and the hourly service find the engine, ADR-0004/INST).
- The online backup of the logs (step 6, ADR-0010).
- Renaming this host's own folders (`/scald/projects/<project>/` → `<project>-ws/`): done by the user by hand (todo.md), not by the migration script.
- Pruning the disks of removed VMs (PRN-Q1).

## Requirements
- WS-R1: A per-host setting `workspaces.root` (host file, ADR-0006/INST) names the workspaces' root: an absolute path of plain segments, at least two levels deep (like `paths.root`, HOST-F3). It is the parent of every `<project>-ws/` and of `nobody-and-sons-instance/`.
- WS-R2: Every path of the layout is built in one module, `ops/lib/layout.mjs`, from the config: `workspacePaths(config, project)` (workspace, mailbox, logs and their parts, VM folder and its files, libvirt pool name) and `factoryPaths(config)` (instance folder, images folder and pool, the factory's own state). No other file builds one by hand: the forced command, the VM's clone URL, `vmPaths`, `buildPaths`, `projectPaths` callers, the hourly units and the UI all ask `layout.mjs`. The gate is the one exception: it is installed as a single file with `node:` imports only, so it receives its path in its arguments (WS-R7) and knows no layout name. A unit test reads every `ops/**/*.mjs` except `layout.mjs` and `*.test.mjs`/`*.integration.mjs`/`*.testhost.mjs`, and fails on these strings: `development-buffer`, `development-logs`, `-vm-development`, `-ws/`, `nobody-and-sons-instance`, `/archive/`, `/srv/nbs`, `nbs-base-`, and the template `}.git` (a path built as `<something>/${project}.git`; the GitHub URL in `ops/lib/add-project-plan.mjs` (`https://project@github.com/${project.owner}/${project.repo}.git`) is the one allowed match). The per-VM log keys (`/var/lib/factory/vm-keys/<project>/`, and their published halves in `/etc/nbs/vm-keys/`, both in `layout.mjs` since HRLY-S5, #34) are built there too, unchanged, and never moved.
  - S1 (today's layout, WS-D8): `workspacePaths(config, project)` gives `mailbox`, `logs`, `state` and `vmPool` (the VM folder is still the pool's folder, read from libvirt); `factoryPaths(config)` gives `imagesPool`, `hourlyLock`, `index`, `toReview`; `vmFiles(folder, project)` and `baseImageFiles(folder, stamp)` name a VM's and a build's files in their folder, with `BASE_IMAGE_FILE`, `BUILD_FILE` and `isBaseImageFile` for the base images' names, `buildVmName` and `BUILD_VM_NAME` for the build VM, and `archiveRoot(root)` (the archive's folder, which install-host creates). The callers keep `projectPaths` (a layout function) until S2 wires `workspacePaths` in; the folders inside a project's logs (`state/`, `vm-logs/`, `history/`) stay named relative to it by the log copy (pull-logs-plan, log-serve) until S2. The gate keeps building its mailbox path until S3 (WS-R7): the scan leaves `ops/gate/` out.
- WS-R3: Per project, under `<root>/<project>-ws/`:
  - `development-buffer.git/`: the mailbox (today `<paths.root>/<project>.git`): same owner, mode and hook as today (`factory`, 2750; `hooks/` root's).
  - `development-logs/`: the project's archive (today `<paths.root>/archive/<project>/`): `vm-logs/`, `state/`, `history/` inside, as pull-vm-logs writes them today; owner `factory`, 750.
  - `<project>-vm-development/`: the VM's overlay disk and files (`nbs-<project>.qcow2`, `.seed/`, `.seed.iso`, `.push.pub`, `.known_hosts`), the target of a libvirt `dir` pool of its own named `nbs-vm-<project>`; the user's, 755.
  - The workspace folder itself is the user's (755); `add-project` creates it and `worktrees/` if missing, never the checkout.
  - libvirt's `qemu` user must reach the VM files: the root, each workspace, the VM folder and `images/` are traversable by others (`o+x`), and the disks readable as libvirt needs them (as in today's pool).
- WS-R4: The running factory, under `<root>/nobody-and-sons-instance/` (the user's, 755): `sources/` and `data/` (named, not created: INST), and `images/` (WS-Q2), the base images' folder (`nbs-base-<stamp>.*`, the upstream Ubuntu image), the target of a `dir` pool named `nbs-base-images`. Project VM pools are named `nbs-vm-<project>`, so no project name can collide with it. A VM disk's backing file is the image there, by absolute path.
- WS-R5 (WS-Q3, by: user, 2026-12-08, provisional: to review again; proposed [ADR-0014](../adr/0014-factory-state-folder.md)): The factory's own state, which `factory` writes and the user reads, sits outside every workspace, in `/var/lib/factory/state/` (`factory`, 750): `hourly.lock` and `index/to-review.md` (today `<paths.root>/hourly.lock` and `<paths.root>/index/`). The hourly service's `ReadWritePaths=` lists that folder and each project's `development-logs/` and mailbox, nothing else (never `/var/lib/factory` itself: `authorized_keys` is there). Under the new layout `install-host` creates that folder instead of `<paths.root>`, `archive/` and `index/`.
- WS-R6: Before any change as root, the scripts check the workspaces root, each workspace and `<root>/nobody-and-sons-instance/` as INST-R5 checks the instance checkout: plain segments; neither the folder nor any parent owned by `factory` or writable by group `factory` or others; never a link. `factory` may only pass through them (execute), to reach its mailbox and logs folder. When `workspaces.root` is set and `/etc/nbs/instance.json` (INST-R3) names another instance checkout than `<root>/nobody-and-sons-instance/data`, the scripts stop and name both (a default, accepted by the user with the WS defaults, 2026-12-08).
- WS-R7 (WS-Q8, by: user, 2026-12-08): The forced command carries the mailbox's exact path, built by `layout.mjs`: `git-gate <project> <mailbox path>`; the gate allows exactly that path and knows no layout name. Until WS-S6, an argument that doesn't end in `.git` is read as an old-layout root (`<root>/<project>.git`), so existing lines keep working. The VM's remote is `nbs-host:<mailbox path>`. The migration rewrites only a line that is exactly `authorizedKeyLine(<project>, <old root>, <key>)` for a declared project (same key, new argument); any other line naming the project stops the run ("fix by hand", as `authorize-vm` does). The file is written whole and renamed into place, never edited in place. Today `authorize-vm` stops when a project already has a line with another restriction ("remove its line by hand"); that stays, so a hand-made line is never rewritten outside the migration.
- WS-R8: Per-project pools: `create-vm` defines and starts the project's pool `nbs-vm-<project>` (`virsh pool-define-as … dir --target`, autostart) if missing, as the user, and stops if its folder is not the user's. On a host with SELinux enforcing, the VM folder and the images folder get the `virt_image_t` label (`semanage fcontext` + `restorecon`, as root, shown in the plan) (ADR-0013).
- WS-R9: Every script reads the old keys `paths.root` and `libvirt.pool` only to find an existing host's old layout: when `workspaces.root` is set, the new layout is used; when it is not, the scripts keep today's layout and say once that the host has not moved yet (WS-D1). `paths.root` and `libvirt.pool` are removed in the last slice, after the user's host has moved.
- WS-R10: `ops/migrate-workspaces.mjs [--host <h>] [--dry-run]`, run as the user (root steps through `sudo`, printed first, CMD-D2), moves an existing host from the old layout to the new one:
  - stops before any change if a project's VM is running (or paused), if the hourly service is running, if the pool lock is held (PRN-R3), or if a target already exists with other content;
  - per project: the bare repo to its mailbox, the archive to `development-logs/`, the VM files to `<project>-vm-development/`; a move within one filesystem is a `rename` (atomic); across filesystems it copies into `<target>.nbs-new`, keeping owners and modes (`hooks/` and `pre-receive` stay root's), checks it (sizes, owners and modes; `git fsck` on the mailbox run as `factory` through `runuser`, never as root, since `factory` writes its config; `qemu-img check` on disks), renames it into place, and leaves the old copy, named in the report, for the user to remove (raw logs are never deleted by a script);
  - resumable: a leftover `<target>.nbs-new` (an interrupted copy) stops the run and says to remove it; a target that matches the left-behind source by the same checks counts as done, with a note;
  - base images to `images/`, each overlay's backing path rewritten with `qemu-img rebase -u` (metadata only), every `<source file>` of the domain that points into the old pool changed (the disk and the seed ISO; any other file there stops the run) (`virsh dumpxml` → edit → `virsh define`), the new pools defined, the old pool left defined (the user removes it);
  - the forced commands rewritten (WS-R7), the hourly units rewritten (WS-R5), the factory's state moved (WS-R5), the `.ssh/config` entry's `UserKnownHostsFile` printed for the user to change (the factory never edits the user's dotfiles);
  - the VM's remote URL is changed by `provision-vm` at the VM's next run (WS-D5): today it stops when the VM's `origin` is not the expected URL ("move it away by hand"); it learns one exception, an `origin` that is exactly this project's old-layout URL, which it sets to the new one (`git remote set-url`, shown in the plan);
  - idempotent: a second run finds everything in place and plans nothing; `--dry-run` prints the whole plan, every move and command, and changes nothing;
  - its report lists what moved, what was copied and left behind (the old `paths.root` folder included, still `factory`'s), and what the user must do: run `provision-vm` for each VM before its director resumes (until then the VM pushes to the old path and the gate refuses it), and change the `.ssh/config` line.
- WS-R11: Tested in the host copy (DEV): a `*.testhost.mjs` builds a host in the old layout with one project (bare repo with a pushed branch, archive with a file, a VM shut off), runs the migration's dry run (nothing changed), the migration, a second run (nothing to do), an interrupted copy (a leftover `.nbs-new`: stopped, then resumed), then starts the VM, pushes through the gate to the new mailbox, and pulls logs into `development-logs/`.
- WS-R12: Documentation: `config/README.md` (`workspaces.root`, the old keys' end), `docs/architecture.md` ("every path in `layout.mjs`"), `docs/glossary.md` (workspace, mailbox, workspaces root; "Root folder" retired), a runbook `docs/runbooks/move-to-workspaces.md` (the migration on a real host, step by step), `design.md`'s "Archive and backup" (the factory's state folder, once ADR-0014 is accepted); INST-R6's sources become the readable part of each `development-logs/` and the state folder (a note in the INST spec).

## Constraints
- Node built-in modules only (ADR-0002); every script that changes the system has `--dry-run`, and is idempotent.
- AGENTS.md invariants: raw logs never deleted or rewritten (the migration moves or copies, never deletes them); VMs never hold a credential; `factory` never writes a file root reads (INST-R5).
- VM disks are large: a copy across filesystems needs the room first (checked before any change: free space on the target ≥ the files' size plus 10%).
- Three stacks of unmerged branches touch these paths (director/UI/hourly, prune, libvirt-pool): the code slices start from `main` once they are merged (WS-D6). On 2026-12-08 the hourly branches (HRLY), the prune tool (PRN-S1) and the libvirt pool (HOST-S4) are merged; the director and UI branches are not yet.

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| WS-Q1 | How does `main` stay safe while the slices land: the new layout behind the setting, or all slices merged at once? | Behind the setting: `workspaces.root` unset keeps today's layout (WS-R9, WS-D1) | Two layouts to keep working for a few slices; or, at once, one very large review | Default accepted (by: user, 2026-12-08) | The user accepted run 3's WS defaults; no other reason given |
| WS-Q2 | Where do the base images live? | `<root>/nobody-and-sons-instance/images/`, its own pool `nbs-base-images` (goals.md: "default in the instance folder, to confirm") | A rebase of every overlay's backing path if moved later; or a shared folder outside the instance (e.g. `<root>/nbs-images/`) | Default accepted (by: user, 2026-12-08) | The user accepted run 3's WS defaults; no other reason given |
| WS-Q3 | Where does the factory's own state go (hourly lock, review index), now that `paths.root` disappears and `factory` can't write the instance folder (INST-R5)? A security boundary (the hourly sandbox) and a design.md decision. | Recommended: `/var/lib/factory/state/` (proposed ADR-0014), never the top of `/var/lib/factory` (`authorized_keys`) | The hourly sandbox could reach `authorized_keys`; or the state is scattered | `/var/lib/factory/state/` (by: user, 2026-12-08, provisional: to review again); ADR-0014 stays proposed | The user: build on it, and review it again |
| WS-Q4 | The VM pools' names | `nbs-vm-<project>` per project, `nbs-base-images` for the images (no project name can collide) | A rename later redefines pools (no data moves) | Default accepted (by: user, 2026-12-08) | The user accepted run 3's WS defaults; no other reason given |
| WS-Q8 | What does the gate's forced command carry? The gate's security boundary and a listed contract. | Recommended: the mailbox's exact path (`git-gate <project> <mailbox path>`), built by `layout.mjs`; an argument not ending in `.git` read as an old root until WS-S6 | The gate would need layout names (it can't import `layout.mjs`) and could not tell the two layouts apart | The mailbox's exact path, as recommended (by: user, 2026-12-08) | The recommended option; no other reason given |
| WS-Q5 | Across filesystems, does the migration remove the old copy once checked? | No: it leaves it and names it; the user removes it (raw logs are never deleted by a script) | Disk space used twice until the user cleans up | Default accepted (by: user, 2026-12-08) | The user accepted run 3's WS defaults; no other reason given |
| WS-Q6 | `development-logs` (ADR-0010: name to confirm) | Kept | One constant in `layout.mjs` and a rename in the migration | Default accepted (by: user, 2026-12-08) | The user accepted run 3's WS defaults; no other reason given |
| WS-Q7 | Does `add-project` create the workspace folder and `worktrees/`? | Yes (as the user, 755), never the checkout; it prints the clone command | The user creates them by hand | Default accepted (by: user, 2026-12-08) | The user accepted run 3's WS defaults; no other reason given |

## Decisions
- WS-D1 (by: agent, WS-Q1; accepted by the user, 2026-12-08): the new layout is switched on per host by `workspaces.root`; until then every script keeps today's layout. Why: each slice merges without moving a running host, and the migration is the one moment a host changes. The old branch of each path is removed in the last slice (flag cleanup). ADR: none (ADR-0010 covers the layout).
- WS-D2 (by: user, 2026-12-08, provisional: to review again, WS-Q3): the factory's state in `/var/lib/factory/state/`, as the agent recommended; the slices build on it. Why: `factory` owns it, outside the workspaces and the instance (INST-R5), and the hourly sandbox then never reaches `authorized_keys`. ADR: [ADR-0014](../adr/0014-factory-state-folder.md) (proposed).
- WS-D3 (by: agent): one `dir` pool per workspace VM folder plus one for the images. Why: ADR-0010 ("one libvirt storage pool per workspace"); libvirt sees each disk in a pool it knows, so `vol-*` commands and pool refreshes keep working.
- WS-D4 (by: agent): every layout path comes from `layout.mjs` (the gate gets its path as an argument), and a test enforces it. Why: the goal's "every path in one place"; on `main` the bare repo path is built in three files (`git-gate.mjs`, `provision-vm-plan.mjs`, `layout.mjs`), and `vm-access-plan.mjs` passes the root into the forced command.
- WS-D7 (by: user, 2026-12-08, WS-Q8): the forced command carries the mailbox's exact path, as the agent recommended. Why: the gate is one file with `node:` imports only, so it can't ask `layout.mjs`; with the exact path it allows one path and knows nothing of either layout. ADR: none yet (it changes HOST-D6's forced command: an ADR to write with WS-S3).
- WS-D5 (by: agent): the VM's remote URL is fixed by `provision-vm`, not by the migration. Why: the migration runs with every VM shut off and never boots one; `provision-vm` already probes the VM's `origin` (VM-R7) and runs in the VM. Only the exact old URL of the same project is rewritten; any other origin still stops it.
- WS-D6 (by: agent): the code slices wait for the three open stacks to merge into `main` (2026-12-08: hourly, prune and libvirt pool merged; director and UI not yet). Why: they change the same files (`nbs-vm.mjs`, `create-vm-plan.mjs`, `image-pool.mjs`, `hourly-*`, `ui-server.mjs`); slices built beside them would conflict on every path. PR 0 (this spec) is docs only and merges now.
- WS-D9 (by: agent, 2026-12-08): S2 is split in three (S2a paths and setting, S2b add-project with the WS-R6 checks, S2c create-vm's pool), each behind the setting, so each PR stays reviewable alone. `workspacesRoot` appears in the parsed config only when set, so the old layout's parsed config is unchanged. The instance folder is `instanceFolder(config)` (null in the old layout), not a key of `factoryPaths`, so `factoryPaths` changes only with S3 and S4. Why: S2 touched config, two scripts and a security check at once. ADR: none
- WS-D8 (by: agent, 2026-12-08, from S1): in today's layout the VM folder and the images folder are the libvirt pool's folder, known only by asking libvirt; S1's `workspacePaths` and `factoryPaths` name the pool and leave the folder to the pool (`vmFiles` and `baseImageFiles` take it). Why: S1 changes no behaviour, and reading libvirt in `layout.mjs` would make it impure. ADR: none

## Rejected alternatives
- One big PR moving every path at once: one review of 40+ files, and a host can't run `main` between merge and migration.
- A symlink from the old paths to the new ones: root follows links the user (or `factory`, for the mailbox's parent) could change; INST-R5 forbids it.
- The migration deleting the old copies after a check: raw logs are never deleted by a script (AGENTS.md).
- Base images inside each workspace: one copy per project of a 3 GB file; ADR-0010 keeps the image shared.

## Slices
Feature flag: the setting `workspaces.root` (WS-D1) — cleanup: WS-S6, after the user's host has moved.

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| WS-S1 | Every path from `layout.mjs` (today's values, no change of behaviour), with the test that enforces it | WS-R2 | Usable alone (refactor; every existing test unchanged) | | | done (review: correctness, 1 round, none blocking) |
| WS-S2a | `workspaces.root` read and checked (documented in `config/README.md`); `layout.mjs` gives the new layout's paths when it is set (workspace, worktrees, mailbox, logs, state, VM folder and pool, the instance folder) and the old-layout note (WS-R9); no script uses them yet | WS-R1, R3 (paths), R9 (note) | Behind the setting (no caller yet) | | | done (review: correctness, 1 round, none blocking) |
| WS-S2b | `add-project` with the setting: the workspace, `worktrees/`, mailbox and logs in it; the WS-R6 checks before any change as root | WS-R3, R6, R9 | Behind the setting | | | todo |
| WS-S2c | `create-vm` with the setting: the project's pool `nbs-vm-<project>` and its folder, the SELinux label | WS-R8, R9 | Behind the setting | | | todo |
| WS-S3 | With it set: the gate's two-form argument and the forced command, provision-vm's origin rewrite, the factory's state folder and `install-host` creating it, the hourly units, the UI, pull-vm-logs. WS-Q8 answered; WS-Q3 provisional, to review again (user, 2026-12-08). | WS-R5, R7, R10 (origin) | Behind the setting | | | todo |
| WS-S4 | Base images in `images/` with their pool | WS-R4 | Behind the setting | | | todo |
| WS-S5 | `migrate-workspaces` with `--dry-run`, its test-host run, the runbook | WS-R10, R11, R12 | Usable alone (only run by hand) | | | todo |
| WS-S6 | The old layout removed (`paths.root`, `libvirt.pool`, the gate's old-root form), after the user's host has moved | WS-R9 | Flag cleanup | | | todo |

### Slicing rationale
S1 is a pure refactor: it makes the later slices small (each changes values in one module plus the code that creates folders) and proves nothing changes, with every existing test untouched. S2 to S4 bring the new layout in behind the setting, by area: the project's folders and pool first (what `create-vm`/`add-project` make), then what `factory` touches (gate, hourly, state), then the shared images. Main keeps running today's layout until the setting is set. S5 is the one step that changes a real host, and it runs only by hand after the user's review; its test-host run exercises S2 to S4 end to end. S6 removes the old branch once nothing uses it.

## Contracts
- Config keys: `workspaces.root` (new, S2); `paths.root`, `libvirt.pool` (removed, S6). `config/README.md`.
- The forced command `git-gate <project> <root>` becomes `git-gate <project> <mailbox path>` (S3, WS-Q8; the old form accepted until S6).
- ADR-0014 (proposed): the factory's state folder.
- Files under the root and `/var/lib/factory/` (AGENTS.md "Contracts": `ops/` script interfaces).
- `ops/migrate-workspaces.mjs` flags (S5).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| WS-R1 | unit (config check) | |
| WS-R2 | unit (paths; a scan of `ops/` for layout names outside `layout.mjs`) | |
| WS-R3, R4, R5 | unit (plans with the setting set and unset) | |
| WS-R6 | unit (observed owners and modes), integration (scratch folders) | |
| WS-R7 | unit (gate decision), integration (gate in a scratch root) | |
| WS-R8 | unit (plan), test host (pool defined, VM started from it) | |
| WS-R9 | unit (both layouts) | |
| WS-R10 | unit (migration plan from observed facts), integration (scratch folders, same and other filesystem via a tmpfs if available), test host | |
| WS-R11 | test host | |

## Closing
