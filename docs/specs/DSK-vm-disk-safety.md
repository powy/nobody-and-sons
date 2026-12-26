# DSK: VM disk safety

Scope: disk
Status: spec approved

Extends the director (`docs/specs/DIR-director.md`) and the base image (`docs/specs/IMG-base-image.md`); each requirement here names the requirement or contract of theirs it changes.

## Goal

A project VM's director never stops because its disk filled up, and never crash-loops when a git step fails at the end of an attempt.

Seen on 2026-12-18: a project VM's disk (38 GB cap) filled at 09:01 UTC; Docker held 27 GB, most of it 116 untagged images left by rebuilds of the project's app image (each e2e run and image scan moves the name to the new build; Docker never deletes the old one). Other space: `/tmp/pytest-of-agent` (1.5 GB), `/tmp/node-compile-cache` (1.5 GB), worktrees left in `/tmp` (1.3 GB), stopped containers (0.7 GB). When the attempt ended, `commitLeftovers` (`skills/director/director-loop.mjs`) ran `mustGit(checkout, "add", "-A")`, which threw on the full disk; the loop exited, systemd restarted it a minute later (`Restart=on-failure`, `RestartSec=60`, no start limit), it met the same ended attempt and crashed again, for more than 6 hours. The same night, the loop's work-in-progress commit was refused by a project's `commit-msg` hook (no body), which throws through the same path. Nothing was lost; the work was committed by hand.

## Non-goals

- Showing VMs' disk use and the director's state on the host (`nbs ui`, `nbs start`): the hourly service's disks record is a contract; later, its own change.
- A Docker cleanup on a timer (rejected by the user, DSK-D1).
- A project's own image cleanup (its scripts, its choice).
- Growing the VM disk cap: VM disks are thin, but the host's SSD is tight; cleanup comes first.
- Removing stopped containers, `docker system prune`, any removal of volumes.

## Requirements

- DSK-R1: **Docker cleanup between tasks** (amends DIR-R3's step). In the step that starts a task, before its worktree is prepared and its base merged, and only when no task is running: `docker image prune -f` (untagged images only: never a named image or one a container uses) and `docker builder prune -f -a` with a size cap that keeps the newest 2 GB of build cache (DSK-D5; ~~5 GB, without `-a`~~: that freed nothing for a day on a managed project whose disk was filling). The cap counts what no image shares. Never `docker container prune`, `docker system prune`, `-a` on images (it would remove the tagged ones) or `--volumes`. Each command has a timeout; a failure, or no Docker, is written to the loop's log (bytes freed, or the error) and never blocks the task: DSK-R2 decides.
- DSK-R2: **A disk hold in the gate** (amends DIR-R2, DIR-R13). Measured after DSK-R1: when the free space of the filesystem holding the agent's home or Docker's root (`/var/lib/docker`) is under the floor (DSK-Q1), no new task starts. The hold has no `freesAt`: it is checked again at each step. The status file shows it as a hold (`limit: "disk"`, with the free and floor bytes); the loop's log says it once when it starts and once when it lifts. A running task is not stopped (as DIR-R2).
- DSK-R3: **No crash on a git step that fails at an attempt's end** (amends DIR-R11, DIR-D16). When `commitLeftovers` (`git add -A`, `git commit`) fails, for lack of space or because a hook refuses the commit, the loop records the failure in the task (DSK-Q3), leaves the work in its checkout or worktree, and keeps running. It never deletes or resets the session's work to make room.
- DSK-R4: **A restart limit on the loop service** (amends DIR's contract "The loop service"). `nbs-director@.service` gets `StartLimitIntervalSec=` and `StartLimitBurst=` in `[Unit]` (DSK-Q5): after repeated crashes systemd gives up and the unit shows as `failed`. `nbs director start` and `nbs start` clear a unit that hit the limit (`systemctl --user reset-failed nbs-director@<project>`) before starting it, and a failed unit shows plainly in what reports the director's state.
- DSK-R5: **Size limits in the base image** (amends IMG-R14's files, `ops/lib/base-image-content.mjs`):
  - `/etc/docker/daemon.json`: container log limits (`json-file` with `max-size` 10m, `max-file` 3, or the `local` driver) and BuildKit's cache garbage collection; key names for the installed Docker version (`docker.io` from Ubuntu, IMG-Q2). Written before Docker starts in the build, or Docker restarted after; checked with `docker info` in the build's verification.
  - `/etc/systemd/journald.conf.d/nbs.conf`: `SystemMaxUse=500M`, once checked that no raw log the host pulls lives only in the journal (invariant: raw logs are never deleted).
  - `/etc/tmpfiles.d/nbs.conf`: age the known caches only (`/tmp/pytest-of-*`, `/tmp/node-compile-cache`, 2 days), never all of `/tmp` (agents keep worktrees there). It runs from systemd's daily `systemd-tmpfiles-clean.timer`: a timer, but it removes only files older than 2 days, so it can't hit a running task's files (the reason DSK-D1 rejected a timer doesn't apply).

## Constraints

- The decisions are pure (clean now? hold? from the running tasks and the measured space), with unit tests; Docker, `statfs` and git are at the boundary, injected so integration tests replace them (`docs/conventions.md`).
- `agent` is in the `docker` group (IMG-R; `base-image-content.mjs`); the loop's unit environment must reach the Docker socket: check it.
- DSK-R1 to R4 reach an existing VM at its next `provision-vm` (VM-R18: the director's files and the unit template are its layer). DSK-R5 is base-image content: it reaches only VMs built from a new image (a rebuilt image is a new file).

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| DSK-Q1 | The free-space floor: which value, fixed or a setting? | 5 GiB, a constant in the gate (as the host's floor for its hourly copy, HRLY-D9). A settings key later if a project needs another. | A key is a contract change of `settings.json` (DIR-R1): one more slice. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |
| DSK-Q2 | The build-cache cap? | Keep the newest 5 GB. The flag depends on the Docker version (`--keep-storage` on older, `--max-used-space` / `--reserved-space` on newer): pick the one the image's Docker has. | Rebuilds slower (cap too small) or space left (too big): a constant to change. | The default (user, 2026-12-18); for the loop's cleanup, 2 GB since 2026-12-25 (DSK-D5) | Approved with the requirements and the slicing |
| DSK-Q3 | What a task whose end-of-attempt commit failed becomes? | `blocked`, its question naming the git error; the work stays uncommitted in its place. With one task at a time, the loop's existing "uncommitted changes in … nothing starts" holds the next start until it is dealt with. | `failed` with a retry would start a session on top of uncommitted work. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |
| DSK-Q4 | The loop's work-in-progress commit vs a project's commit hooks? | Committed with `--no-verify` (the director's rescue commit, never pushed as it is: the branch is pushed only after `done`), and the next attempt's prompt asks the session to fold it into proper commits before `done`. Its message: DSK-D4. | A project's CI refuses the commit title later; or the hook's checks are skipped for content: the project's checks still run before the push. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |
| DSK-Q5 | The restart limit? | 5 starts in 1 hour: with `RestartSec=60`, systemd gives up after about 5 minutes of crashing. | Too strict: a flaky boot network ends the loop (the loop already retries the network itself). | The default (user, 2026-12-18) | Approved with the requirements and the slicing |
| DSK-Q6 | A new spec, or extend DIR and IMG? | This small spec, linking DIR and IMG: the user asked for small specs, and DIR is long. Each requirement names what it amends. | Two homes for the loop's behaviour: DIR links here from DIR-R2, R3, R11 and its unit contract. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |
| DSK-Q7 | How far DSK-R3 goes: only the git steps at an attempt's end, or every write the loop makes (status file, tasks file)? | The git steps at an attempt's end, plus the status and task files written whole (`writeWhole`) failing without a throw. | Another write fails on a full disk and the crash loop comes back; the restart limit (DSK-R4) bounds it. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |

## Decisions
- DSK-D1 (by: me, 2026-12-18): the Docker cleanup runs in the director loop, between tasks, next to the base merge; not on a timer, not in each project's scripts. Why: a timer could run in the middle of a task; projects' scripts don't cover every project, and sessions build images by hand too. ADR: none
- DSK-D2 (by: me, 2026-12-18): both a free-space check in the gate and a restart limit on the loop service. Why: the check avoids the crash, but a task can still use more space than the margin while it runs, so the restart limit stays as the last resort. ADR: none
- DSK-D3 (by: agent, 2026-12-18, to confirm): only the safe prunes (untagged images, capped build cache; `-a` on the build cache alone since DSK-D5). Why: a stopped database container can hold a project's data when the project gave it no volume; `system prune`, `-a` and `--volumes` delete volumes and the shared base images. ADR: none
- DSK-D4 (by: me, 2026-12-25; the `Result:` label by: agent, to confirm): the work-in-progress commit is titled `chore: keep the unfinished work of <id>`, with the body `The work as it stood when the session ended; the next attempt goes on from here.` and `Result: <result>` on its second line; nothing in it names the director or an agent, and the earlier title is still recognized. Why: a managed project's `commit-msg` hook refused a commit without a body (2026-12-17), and its rules keep agents' names out of the history. ADR: none
- DSK-D5 (by: me, 2026-12-25; the base image left at 5 GB by: agent, to confirm): the loop's cleanup prunes the build cache with `-a`, down to 2 GB (it was 5 GB, without `-a`). Why: on a managed project on 2026-12-25 the cleanup freed nothing all day, the same prune with `-a` run by hand freed gigabytes, and the director paused twice on the disk's floor. Without `-a`, Docker skips the images of Dockerfile frontends (`# syntax=`) and the entries an image shares, whatever the cap. Everything in the build cache can be rebuilt or downloaded again, so `-a` loses no data there. The base image's own cap (DSK-R5) stays at 5 GB: it bounds the cache while a task runs. ADR: none

## Rejected alternatives
- A cleanup timer: could run during a task (DSK-D1).
- `docker system prune -a --volumes`: frees the most, deletes databases and base images.
- Ageing all of `/tmp`: agents keep worktrees there; uncommitted work would be lost.

## Slices
Feature flag: none

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| DSK-S1 | The loop survives a failing end-of-attempt commit; the unit's restart limit; `nbs` clears a failed unit | DSK-R3, R4 | usable alone | | docs/reports/DSK/S1_2026-12-18-1604Z_none_dsk-s1.md | in review |
| DSK-S2 | Docker cleanup between tasks and the disk hold in the gate | DSK-R1, R2 | usable alone | | docs/reports/DSK/S2_2026-12-19-0042Z_none_dsk-s2.md | in review |
| DSK-S3 | Size limits in the base image | DSK-R5 | usable alone (new images only) | | docs/reports/DSK/S3_2026-12-19-0100Z_none_dsk-s3.md | in review |

### Slicing rationale
S1 first: it ends the outage class seen (6 hours of crash loop) whatever fills the disk, and it is the smallest. S2 removes the cause and stops new work before the disk is full; it needs S1's no-crash path to be safe when a task overruns the margin. S3 is image content, independent, and lands with the next image (any new host builds new VMs from it). Each slice works on its own; none needs a flag.

## Contracts
- `nbs-director@.service` (DIR, Contracts, "The loop service"): two `[Unit]` lines (S1).
- The status file (DIR-R13): a `disk` hold with its bytes (S2).
- `settings.json` (DIR-R1): no new key unless DSK-Q1 asks for one.
- Base image files: `daemon.json`, `journald.conf.d/nbs.conf`, `tmpfiles.d/nbs.conf` (S3).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| DSK-R1 | unit, integration | clean now only with no task running; the prune commands, never a forbidden one; a failing or missing Docker logged, the task starts |
| DSK-R2 | unit, integration | hold under the floor, none above; no `freesAt`; logged once on start and lift; a running task untouched |
| DSK-R3 | integration | a refused commit (a `prepare-commit-msg` hook that exits 1: `--no-verify` doesn't skip it) and a failing `git add`: the loop keeps running, the task as DSK-Q3, the work in place |
| DSK-R4 | unit, test host | the unit's lines (`ops/lib/base-image-content.test.mjs`, "DIR-S2b: the unit runs the loop…"); `nbs director start` resets a failed unit |
| DSK-R5 | unit, test host | the image's files; `docker info` shows the limits in the build's verification |

## Closing
