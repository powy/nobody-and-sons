# PRN: Pruning the factory's disks

Scope: prune
Status: slices in progress (director run 3, 2026-12-07: written with default answers; the parked PRN-Q1 and Q2 answered by the user on 2026-12-08; PRN-R3's lock takeover accepted provisionally, **to review again**)

## Goal
The factory's disks never fill up by neglect. One place says what is kept (config); one tool, `prune`, applies it with a `--dry-run` that lists what goes and the space freed; it runs regularly where the factory's rights allow; and the user sees each disk's use and what the last prune freed. Covered: base images on the host, the host copy's test pool, the interface's run logs, and the disks of removed VMs.

## Non-goals
- The hourly copy's archive (`<root>/archive/<project>/`, its `history/`): how logs are copied and kept is a separate task (`docs/todo.md`), and raw logs are never deleted (AGENTS.md invariant).
- `~/.agent-workflow/logs/`, the VMs' own folders, the bare repos `<root>/<project>.git` and their backup: never touched.
- A quota or a filesystem of its own for the archive (HRLY-Q7, parked separately).
- ADR-0010's per-workspace pools: not built yet; the rules are written per pool so they apply there unchanged when they come.

## Requirements
- PRN-R1: One config section `prune` holds every keep rule and limit, parsed once like the rest (`config/README.md`):
  - `prune.baseImages.keepNewest` (whole number ≥ 1, default 1): published base images kept by age, on top of every image a VM disk uses (IMG-R17);
  - `prune.baseImages.buildFreeGiB` (whole number, default 14): free space a build needs (replaces IMG-D6's constant);
  - `prune.uiRuns.keepNewest` (default 200) and `prune.uiRuns.keepDays` (default 30): an interface run log is kept if it is among the newest N or younger than D days;
  - `prune.removedVms.mode`: `report`, the only value accepted: `prune` never deletes a VM disk on its own (PRN-Q1, user, 2026-12-08); a project's VM and disk go only with `nbs project remove` (PRN-R11).
- PRN-R2: `node ops/prune.mjs [--host <name>] [--dry-run] [--only <target>]` runs as the user (group `libvirt`, like `build-base-image`), computes one plan over every target (`base-images`, `ui-runs`, `removed-vms`), prints it (what goes, why each kept item stays, the space freed per target and in total), and applies it unless `--dry-run`. A target that cannot be read safely stops its own part with the reason; the other targets go on. It replaces `prune-base-images` (IMG-S6, #44; removed by PRN-S1, #46), whose keep rule it keeps as is (IMG-R17) plus `keepNewest`.
- PRN-R3: Builds, prunes and VM creations in one pool exclude each other: `build-base-image`, `prune` and `create-vm` hold `<pool>/nbs-pool.lock` (created exclusively, holding the PID and the boot ID; stale when that process is gone) for their whole run; a run that finds it held stops with who holds it (IMG-F2). The takeover of a stale lock (replaced under a second, short lock, `.break`, as built in PRN-S1): accepted provisionally, to review again (user, 2026-12-08; PRN-D9).
- PRN-R4: The host copy's test pool follows the same rule: the test-host chain runs `prune` before each run's base-image check, so the copy never holds more than the kept images (the 2026-12-06 full disk).
- PRN-R5: The interface's run logs (`<state>/nbs/ui-runs/*.log`, UI-R10) are pruned by PRN-R1's rule. Never pruned: a run still in progress (named in `running.json`), `running.json` itself, and any file whose name does not match the interface's run-file pattern. UI-R10 changes to "the interface never deletes; `prune` does, by PRN-R5".
- PRN-R6: Removed VMs: files `nbs-<project>.{qcow2,seed,seed.iso,push.pub,known_hosts}` in the pool whose project is no longer in the host config and that no libvirt domain uses are listed with their size and age, as "removed VM, kept until you remove it" (PRN-Q1). `prune` never removes anything of theirs (PRN-Q1, user, 2026-12-08); the report names `nbs project remove` (PRN-R11).
- PRN-R7: Each run (dry or real) writes its result to `<state>/nbs/prune/last.json`, whole, through a temporary file: when, dry or real, per target what went, what stayed and why, bytes freed; and the use of each filesystem it touched (total, used, free, for the pool's folder and the run logs' folder).
- PRN-R8: The hourly service records the factory's disk use each pass in `disks.json` in its index (`<root>/index`; with `workspaces.root`, the state folder's, WS-R5), written whole through a temporary file: one entry per folder it can see (`<root>` and the archive; with `workspaces.root`, its state folder and each project's logs) with its filesystem's total, used and free bytes, and the libvirt pool's (read with `virsh -r pool-info --bytes`); what can't be read is recorded with why (PRN-D14). It reads only, never deletes, and never changes the pass's status (HRLY-R3 and its hardening unchanged).
- PRN-R9: The interface's home page shows each disk's use (from `disks.json`, its age) and the last prune (from `last.json`: when, dry or real, freed per target), and offers `prune --dry-run` and `prune` like its other commands (UI-R5's dry-run-first rule).
- PRN-R10: `prune` never removes a path outside the pool's folder and the run logs' folder, nor anything under `<root>`, the archive or `~/.agent-workflow/`: the plan refuses such a path (a stop), whatever produced it.
- PRN-R11 (PRN-Q1, by: user, 2026-12-08): Removing a project from the factory is a command of its own, `nbs project remove <project> [--dry-run]`, run as the user: it deletes the project's VM (its libvirt domain) and its disk files (`nbs-<project>.{qcow2,seed,seed.iso,push.pub,known_hosts}`), only after checking that the mailbox holds every branch of the VM (for each branch of the VM's checkout, the mailbox's branch of the same name contains its tip); otherwise it refuses and names the missing branches. A check it can't make (the VM off or unreachable, its checkout unreadable) refuses too, saying why: a disk is never deleted on an unverified check. The domain is stopped only after the check passes. `--dry-run` prints the check and the plan and changes nothing. The mailbox and the archive are kept (PRN-D10).
- PRN-R12 (PRN-Q2, by: user, 2026-12-08): A systemd **user** timer runs `prune` daily, as the user, installed by `nbs factory init|update`, which also runs `loginctl enable-linger <user>` once (the one root step, sudo asked once) so the timer runs while the user is logged out. Idempotent; shown by `--dry-run`.

## Constraints
- Node built-in modules only (ADR-0002), pure plan and thin shell (`docs/architecture.md`), idempotent, `--dry-run` everywhere.
- The hourly service stays as hardened as HRLY-D10: `factory`, not in group `libvirt`, writes only under `<root>`, cannot read the user's home.
- Checks what the system offers (ADR-0013): `qemu-img`, `virsh`, statfs; nothing distribution-specific.

## Open questions
Ordered by cost of being wrong. "default" = taken by the director run, reversible; "parked" = high impact, the dependent slice waits for your answer.

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| PRN-Q1 | May `prune` delete the disks of removed VMs, and when? A VM disk can hold work never pushed. | Report only (PRN-R6). Recommended for later: `mode: "delete"` with `graceDays` (default 30): a disk goes only when its project left the config, no domain uses it, it is older than the grace period, and its bare repo has no branch the VM pushed after the disk's last change. | Deleting a disk loses work for good; reporting only costs disk space. | **`prune` never deletes a VM disk on its own.** Removing a project from the factory (`nbs project remove`, with `--dry-run`) deletes its VM and disk, after checking that the mailbox holds every branch of the VM, refusing otherwise and naming the branches (by: user, 2026-12-08; PRN-R11, PRN-D7) | No reason given; proposed by the agent, to confirm: a disk is deleted only by an explicit act, and only once no work of the VM can be lost with it |
| PRN-Q2 | Who deletes on a schedule? The hourly service (`factory`) can't write the pool or read your home (HRLY-D10, HRLY rejected alternative: no group `libvirt`). | Until answered: the hourly service records disk use (PRN-R8, read-only); you run `prune` (command or interface button); builds prune when short (IMG-R16). Recommended: a systemd **user** timer (daily `prune`) installed by `nbs factory init\|update`, which needs `loginctl enable-linger <you>` once (a root change). Alternatives: a root timer running `prune` as you (`User=` you); give `factory` group `libvirt` (rejected by HRLY). | Without it, pruning waits for you; a wrong choice widens the service's rights. | **A daily systemd user timer runs `prune`, installed by `nbs factory init\|update`, with `loginctl enable-linger` done once there (sudo asked once)** (by: user, 2026-12-08; PRN-R12, PRN-D8) | The recommended option; no reason given; proposed by the agent, to confirm: the hourly service's rights stay as they are |
| PRN-Q3 | Defaults of the keep rules? | `keepNewest` 1 base image (plus every image in use); run logs: newest 200 or younger than 30 days; build needs 14 GiB. | Too few: a rollback image gone (it can be rebuilt, 11 min); too many: space. | default | Rebuilding is cheap; run logs are small. |
| PRN-Q4 | One tool, or one per target? | One `prune` with `--only <target>`; `prune-base-images` (IMG-S6, #44) is replaced, not kept as a second entry point. | Two commands to learn otherwise. | default | Goal: "one tool". |
| PRN-Q5 | Where does a user-run prune write its report, given `<root>` is `factory`'s (you only read it)? | `<state>/nbs/prune/last.json` in your state folder (`$XDG_STATE_HOME` or `~/.local/state`), next to the interface's run logs; the hourly writes `disks.json` in `<root>/index/` (PRN-R8: the state folder's index with workspaces). | The interface reads two places. | default | Each writer writes where it may. |
| PRN-Q6 | Does the lock (PRN-R3) cover `create-vm`? | Yes: a VM created on an image between the prune's read and its delete would lose its backing file. | A rare race left open. | default | Same pool, same rule. |
| PRN-Q7 | The interface's spec says run logs are never deleted (UI-R10). | Changed by this goal: the interface itself still never deletes; `prune` does (PRN-R5). | — | default (your goal names them) | |

## Decisions
- PRN-D1 (by: agent): One `prune` section in the config and one plan per target composed into one printed plan, each target's facts observed separately so a target that can't be read stops only itself. Why: the goal asks for one place and one tool; a stuck target (an unreadable VM disk) must not stop the run-log cleanup. ADR: none.
- PRN-D2 (by: agent): Disk use is observed twice, by whoever can: the hourly service (`factory`) for `<root>` and the pool's filesystem, every hour; `prune` for what it touched, when it runs. Why: `factory` can't read your home or delete in the pool (HRLY-D10), and the interface should still show the factory's disks every hour. ADR: none.
- PRN-D3 (by: agent; made permanent by the user's answer to PRN-Q1, 2026-12-08): The `removed-vms` target only reports. Why: deleting a VM disk is irreversible and may lose work. ADR: none.

- PRN-D4 (by: agent, from the S1 test gate): A dry run neither takes nor waits for the pool's lock; a real run takes it before observing anything and keeps it until it ends. Why: a dry run changes nothing (like the hourly pass's dry run, HRLY); observing under the lock means the plan can't go stale before it is applied. ADR: none.
- PRN-D5 (by: agent, from the S1 test gate): `keepNewest` counts the newest published images by age, whatever their use; every image a VM disk uses is kept on top. Why: the rule stays predictable ("the N newest, plus those in use"); counting only unused images would keep old images nobody asked for. ADR: none.
- PRN-D6 (by: agent): A target not pruned (PRN-R2) makes `prune` exit 1 after the other targets were applied; the report marks the run failed. Why: a regular run must show up as failing while a target can't be pruned, without holding the others back. ADR: none.
- PRN-D7 (by: user, 2026-12-08, PRN-Q1): `prune` never deletes a VM disk on its own; removing a project (`nbs project remove`, `--dry-run`) deletes its VM and disk, refused unless the mailbox holds every branch of the VM, naming the missing ones (PRN-R11). Why: no reason given; proposed, to confirm: a disk goes only by an explicit act, and only once none of the VM's work can be lost with it. ADR: none.
- PRN-D8 (by: user, 2026-12-08, PRN-Q2): a daily systemd user timer runs `prune`, installed by `nbs factory init|update`, with `loginctl enable-linger` done once there (sudo asked once) (PRN-R12). Why: the recommended option; no reason given; proposed, to confirm: the hourly service keeps its rights (HRLY-D10). ADR: none.
- PRN-D9 (by: user, 2026-12-08, provisional: to review again): PRN-R3's takeover of a stale pool lock, as built in PRN-S1 (stale when its process no longer runs as recorded, replaced under a second short lock `.break`), is accepted provisionally, to be reviewed again. ADR: none.
- PRN-D10 (by: agent, 2026-12-08, from PRN-Q1's answer, to confirm): `nbs project remove` keeps the project's mailbox and archive. Why: the user's answer names the VM and its disk only; raw logs are never deleted (AGENTS.md), and the mailbox is what the check relies on. Alternative: remove the mailbox too, after the same check. ADR: none.
- PRN-D11 (by: agent, from S2; numbered PRN-D7 on its branch): A run log's age is the date in its name (the run's start, UI-R10), not its mtime; the run in progress is the log whose name starts with the live marker's `started`, to the second (UI-D10, as the interface judges it, a command left by a killed server included). A marker that isn't JSON stops the target; a stale one counts as none. Why: names don't move when a file is copied; one run at a time (UI-R9). ADR: none.
- PRN-D12 (by: agent, from S2's review; numbered PRN-D8 on its branch): A real run takes the pool's lock (PRN-R3) only when `base-images` is among its targets: the run logs aren't in the pool. The report keeps one disk entry per folder (the pool's, the run logs'), even when both are on one filesystem, so each folder is found by its path (PRN-R9). For run logs, "why kept" is a count and the rule, not one line per file (hundreds of small files). Why: what PRN-R3 protects is the pool; one entry per folder is what PRN-R7 names. ADR: none.
- PRN-D13 (by: agent, 2026-12-08, from S3's test gate, to confirm): a removed VM's age is its newest file's last change (mtime), in whole days rounded down ("today" under a day); its files are those named `nbs-<name>.{qcow2,seed,seed.iso,push.pub,known_hosts}`, whatever `<name>` (a project named `build-x` is a project: only `nbs-base-*` are a build's files). Why: the newest change says when the VM was last used; the names are layout's `vmFiles`. Known limit: a project named `base-…` has VM files the base images' names cover (`nbs-base-…`), so once removed it is never reported. Open for PRN-S8 (from S3's review): `nbs project remove` checks the VM's checkout (PRN-R11), so it can't act on a VM whose domain is already gone; until then the report says to delete such files by hand once sure no work is left. ADR: none.
- PRN-D14 (by: agent, 2026-12-08, from S5's test gate, to confirm): `disks.json` has one entry per folder, not per filesystem (as PRN-D12 for prune's report): the interface finds each folder by its path and never adds up entries that share a filesystem. Free is `bavail` (what a writer other than root gets), used is `blocks - bfree`, as libvirt counts a directory pool. With `workspaces.root` the pass sees only its state folder and the projects' logs and mailboxes (WS-R5): the logs stand for the workspace (the mailbox sits next to them, almost always on the same filesystem); the pool's folder is hidden, so the pool comes from libvirt. A refused project (WS-R5) is recorded with its refusal and never read through; a missing folder is an error, never the filesystem above it; an inactive pool is an error, never zeros. A failed read or write changes neither the other entries nor the pass's status: the record's age shows it (PRN-R9). Known limits (from S5's risk review): the pool's figures are libvirt's as of its last pool refresh (a build, a VM's creation), not a live reading, since VM disks grow without libvirt seeing it and the service's read-only connection can't refresh; PRN-S6 shows them as such, and with `workspaces.root` the projects' logs, on the instance pool's filesystem, give the live figure. Sizes assume statfs's block size is its fragment size, as the pass's free-space floor does. A network filesystem that stops answering can hold the statfs until the unit's 15 minutes (the queue and the copies are done by then). The test host covers the old layout's sandbox only. Why: what R8 is for is seeing a disk fill before it is full; a pass that fails for its record would hide the review queue's state. ADR: none.

## Rejected alternatives
- The hourly service deletes (group `libvirt` or `ReadWritePaths` on the pool): widens a hardened service's rights; HRLY already rejected group `libvirt`.
- Age-only keep rule for base images: an old image a VM still uses must stay whatever its age (IMG-R17).
- A cron job: systemd timers are what the factory already uses (HRLY), with logs in the journal.

## Slices
Feature flag: none (nothing runs on a schedule until PRN-S7's timer; each slice is a command you run, or a read-only record).

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| PRN-S1 | `prune` with the `base-images` target, the `prune` config section, the pool lock (build, prune, create-vm) | PRN-R1 (base images), R2, R3, R7 (base images), R10 | Usable alone: a command; the build reads its limit from config | #46 | [S1](../reports/PRN/S1_2026-12-07-0056Z_prune-tool-base-images.md) | merged; reviewed (3 rounds); test-host rerun pending |
| PRN-S2 | The interface's run logs as a target | PRN-R1 (uiRuns), R5, R7 | Usable alone | not pushed yet (branch `feat/prune-ui-runs`: `feat/prune-tool` + a merge of `feat/ui-real-runs`) | none | done: reviewed (1 round, no blocking finding); integration rerun 2026-12-08 with no test VM: 196 pass, 1 skipped (the failing-dry-run case: nbs-sample exists on this VM) |
| PRN-S3 | Removed VMs reported | PRN-R1 (removedVms), R6, R7 | Usable alone: reports only | | | done (`feat/prune-removed-vms`) |
| PRN-S4 | The host copy's chain prunes before each run | PRN-R4 | Test code only | | | in progress (`test/prune-host-copy`) |
| PRN-S5 | The hourly service records disk use | PRN-R8 | Read-only, within HRLY's hardening | | | done (`feat/hourly-disk-use`) |
| PRN-S6 | The interface shows disk use and the last prune, and runs `prune` | PRN-R9 | Usable alone | | | todo |
| PRN-S7 | Scheduled pruning: a daily systemd user timer runs `prune`, installed by `nbs factory init\|update` with `loginctl enable-linger` once | PRN-R12 | Usable alone: prunes only by the keep rules | | | todo |
| PRN-S8 | `nbs project remove <project> [--dry-run]`: the VM and its disk deleted, refused unless the mailbox holds every branch of the VM (the missing ones named) | PRN-R11 | Usable alone: run by hand, refuses on any missing branch | | | todo |

### Slicing rationale
S1 is the simplest complete path and the one that matters most (base images are 6–7 GB each): it turns IMG-S6's narrow tool into the factory's one tool, with its config and the lock IMG-F2 asked for. S2 and S3 add a target each, behind the same plan. S4 makes the host copy use it (the copy's disk filled on 2026-12-06). S5 and S6 give the user the view: S5 rides the hourly service (read-only, no new rights), S6 the interface. What changes the host's security boundary (S7) or deletes real data (S8) follows your answers of 2026-12-08: a user timer, no new right for `factory` (S7); a disk deleted only when you remove its project, after the mailbox check (S8).

Bases: S1 on `feat/prune-base-images` (IMG-S6); S2 and S6 need the interface (`feat/ui-real-runs` stack) merged in; S5 the hourly stack (`feat/hourly-usage`); S4 the chain (`test/test-host-full-chain`). On 2026-12-08 S1, the hourly stack and the chain are merged, so S4 and S5 start from `main`; S7 and S8 need `nbs` (the CMD stack). The user left the merge order of the rest (S2's base among them) to the agent (2026-12-08).

## Contracts
- CLI: `node ops/prune.mjs [--host <name>] [--dry-run] [--only base-images|ui-runs|removed-vms]` (S1); `prune-base-images` removed (S1); `nbs project remove <project> [--dry-run]` (S8).
- The user timer running `prune` daily, installed by `nbs factory init|update` (S7).
- Config keys `prune.baseImages.keepNewest`, `prune.baseImages.buildFreeGiB` (S1), `prune.uiRuns.keepNewest`, `prune.uiRuns.keepDays` (S2), `prune.removedVms.mode` (S3).
- Files: `<pool>/nbs-pool.lock` (S1); `<state>/nbs/prune/last.json` (S1); `<index>/disks.json` (S5, PRN-D14: `{at, disks: [{what, path | pool, totalBytes, usedBytes, freeBytes} | {what, path | pool, error}]}`, one entry per folder).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| PRN-R1 | unit (config parsing) | |
| PRN-R2, R6, R10 | unit (plans from given facts); integration (scratch pool and state folder) | |
| PRN-R3 | integration (two processes, stale lock) | |
| PRN-R4 | test host (the chain) | |
| PRN-R5 | unit; integration (scratch state folder with a running marker) | |
| PRN-R7, R8 | unit (report content); integration (written whole) | |
| PRN-R8 | unit (folders, statfs, pool arguments, record); integration (written whole, failures, workspaces); test host (the service's pass, in its sandbox, records the copy's disks) | `ops/lib/disks-plan.test.mjs`, `ops/lib/hourly.integration.mjs`, `ops/lib/host-copy.testhost.mjs` |
| PRN-R9 | unit (page content from given files) | |
| PRN-R11 | unit (plan and refusal from observed branches); test host (a VM with a branch missing from the mailbox refused, then removed once pushed) | |
| PRN-R12 | unit (units and plan); test host (timer active, linger set once) | |

## Closing
