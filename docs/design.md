# Nobody & Sons: design decisions

Versioned record of the decisions taken while designing the factory (November 2026). It is the starting state ([ADR-0001](adr/0001-design-md-as-starting-state.md)): a new or changed decision is written as an ADR in `docs/adr/`, and this file is updated in the same PR with a link to it.

## Goal

Agents move my projects forward around the clock, each while its VM is started ([ADR-0009](adr/0009-vms-started-by-hand.md)). I review, decide and learn whenever I choose to review (no fixed meeting time, [ADR-0016](adr/0016-continuous-review.md), proposed) without writing the code myself, while keeping full understanding of what was done and why.

- Priority: a factory that runs correctly. Costs come second.
- V1: one project (to be chosen), one VM, one director, reviewed whenever the user chooses.

## Names

- Project: **Nobody & Sons**, repo and folder `nobody-and-sons`.
- Short command: `nbs` (e.g. `nbs pr feat/12-x`).
- Service account on the host: `factory`. Never `nobody`, which is a system user on every Linux.
- Backup repos: `<project>-nbs-backup`.

## Roles

| Role | Does | Never does |
|---|---|---|
| The user | Product owner: vision, validates features and their priority, reviews, merges, opens PRs | Write the code |
| Director | Project manager of the VM: roadmap, proposals, launches feature agents, review report | Code; reorder the roadmap on its own |
| Feature agent | One feature, slice by slice, with the slice, check and review skills | Touch `main`, push to GitHub |
| Reviewers and arbiter | Independent read-only checks; the arbiter approves red tests | Modify the code |

## The director

Files, in a per-project state folder inside the VM, outside the repo (copied every hour to `archive/<project>/state/`):

- `vision.md`: the long-term goal, without feature detail. Set by the user, or drafted by the director for validation.
- `axes.md`: the improvement axes.
- `roadmap.md`: the ordered list of validated features.
- `features/<id>.md`: one card per feature, with its status.

Feature lifecycle: proposed → to discuss → prioritized or rejected (with its reason, so it doesn't come back) → in progress → to review → merged.

Proposals: when idle, one to three per axis, guided by the vision, until at least one day of work is queued. Nothing is coded without validation in a review.

Proposal card: what (plus a mockup or diagram for UI), why (every claim sourced or marked unverified), rejected alternatives, effort and code area, decision asked (yes, no, refine).

Review, in two passes: triage the cards (yes, no, refine), then order the yeses in the roadmap. At first, an interactive session with the director in the VM. Features on different axes may run in parallel once their code areas are checked for overlap.

Loop: a service relaunches the director headless every few minutes; each turn starts from a fresh context and reads its state from the files.

Two roles ([ADR-0026](adr/0026-builder-and-corrector.md), proposed): a builder takes the roadmap and delivers each branch with its report as the last commit; a corrector owns every delivered branch until its merge (corrections, following `main`). By default only one works at a time, and a known correction, whoever or whatever caused it, interrupts the builder. Built so far, inside the director's single loop: the report as the last commit, the corrector's own worktree, the walk of a stack, the interruption, the pause (`docs/specs/ROL-builder-and-corrector.md`, S1 to S10, S24 and S29). The record of a delivered branch and the two processes are still to come.

## Feature agent autonomy

- Choices are identified in the spec, each with a default assumption, and settled by the user in a review together with the spec approval. This is the only mandatory stop for the user.
- Unforeseen reversible choice: take the most cautious option, write it in the report, raise it at the next review.
- Irreversible or high-impact choice (data model, security, major dependency, contract): the feature becomes "blocked" and the agent takes another one.
- Red tests are approved by the arbiter.

## Slices and continuous integration (trunk-based)

- Kit vocabulary kept: one slice = one PR, several commits on its branch.
- The feature agent chains its slices without waiting; each one passes its tests, check, review and the arbiter, and starts from the previous one.
- When they review, the user reads the finished slices and merges, in order, those they accept. The gap with `main` never exceeds half a day of work.
- A rejected slice puts the slices built on it back in question; the stack stays short because slices are merged at every review.
- Safeguards: feature flag (`FLAG-CLEANUP` comment) as soon as a slice exposes something unfinished; two-step migrations (add in a compatible way, remove later in a separate task); never a destructive migration in a slice.
- A pushed branch is never rebased: the agent merges `main` into it.
- PRs are merged with one merge commit each, keeping every commit of the branch; so every commit message is a permanent record ([ADR-0017](adr/0017-merge-commits.md), proposed). Read `main` with `git log --first-parent`.

## Git flow and security

1. The agent pushes its branch to the host's bare repo (user `factory`, `git-shell`, dedicated key).
2. The `pre-receive` hook accepts the branch types of `CONTRIBUTING.md` (feat, fix, refactor, perf, test, docs, build, ci, chore, revert) and refuses `main`, history rewrites and deletions.
3. The user reviews, pushes the branch to GitHub under their own account, opens the PR and merges it with a merge commit ([ADR-0017](adr/0017-merge-commits.md); `nbs pr`, to come; with the PR queue of [ADR-0011](adr/0011-user-commands-and-review-interface.md), proposed).
4. After each merge, the user brings `main` in: fetched from GitHub with their own credentials, handed over as a bundle, taken into the bare repo by `factory`, fast-forward only (`nbs pr`, [ADR-0015](adr/0015-factory-holds-no-github-credential.md), proposed).

- No GitHub credential, personal key or production secret in a VM. Test keys only (third-party sandbox keys). A rule forbidding to read `.env` is not a protection.
- Firewall on the host, not in the VM (the agent is root in its VM through Docker): the VMs reach the internet freely; they can't reach the host (except SSH to `factory`), the LAN or each other ([ADR-0005](adr/0005-vm-open-internet.md)). A domain allowlist is the option for a sensitive project, later.
- Two identities on the host: `factory` (service account, nobody logs in; no GitHub credential, [ADR-0015](adr/0015-factory-holds-no-github-credential.md), proposed, replacing ADR-0003's two tokens per project) and the user (their usual credentials, unreadable by `factory` and the VMs; member of group `factory` to read the bare repos and the archive).
- From the second project on: one Git user per project.
- Install: `ops/install-host.mjs` (once per machine, with `sudo`) creates `factory`, its folders and its own Node runtime ([ADR-0004](adr/0004-factory-node-runtime.md)); its first run uses your own Node, which must strip types: Node 24, the factory's pinned line, or newer (`node -p process.features.typescript` prints a value, not `undefined`; once its modules are converted, an older Node stops with `ERR_UNKNOWN_FILE_EXTENSION` before anything runs, TS-R5, TS-D10); `ops/add-project.mjs <project>` adds a project. Both are idempotent. The systemd units (`User=factory`) come with the hourly service.

## Host and VMs

- Any Linux host with KVM + libvirt: the scripts check what the system offers instead of assuming a distribution; tested on Ubuntu 24.04, Bazzite next ([ADR-0013](adr/0013-any-linux-host.md)).
- Each VM disk has a size cap, with discard enabled.
- VMs: Ubuntu Server LTS, one per project, from a base image without any credential. Docker inside the VM for tests. Claude login done once by hand per VM.
- Inside each VM: the factory's agent configuration from `kit/agent-setup/` (rules, skills, review agents, env-guard active, VM settings) and the factory's own tool list; the user's dotfiles are optional, copied by hand ([ADR-0019](adr/0019-vm-agent-config-from-the-kit.md), proposed). Plus the factory's VM layer (Claude Code without permission prompts, IMG-R12); one shared Python venv. Agent logs go to `~/.agent-workflow/logs/<repo>/`, which the host pulls into the archive.
- A project lives on one host. Configuration per host, in the instance repo ([ADR-0006](adr/0006-instance-repo.md)).
- On reboot, systemd units restart on their own; VMs don't, the user starts the one they work on ([ADR-0009](adr/0009-vms-started-by-hand.md)). Once a VM is started, its director service restarts on its own.
- Automatic security updates on the host and in the VMs; reboots when no feature is running; project package updates are tasks on their own branch, reviewed like features.
- Every folder and file the factory uses, on the host and in a VM, with its owner and its reason: [layout.md](layout.md).

## Archive and backup

One factory root per host, split by owner ([ADR-0023](adr/0023-one-root-split-by-owner.md), [LAY](specs/LAY-layout.md); it replaces ADR-0010's target layout, keeping its workspaces):

```
<root>/                                    paths.root, the user's, per host (an SSD, ext4 or XFS)
  projects/                                the user's
    <project>-ws/                          one workspace per project (nobody-and-sons-ws/ for the factory itself)
      <project>/                           the user's checkout
      worktrees/                           local work by the user or an agent the user runs
  nbs-instance/                            the factory running on this machine (the user's)
    sources/                               the engine as root runs it: main only
    data/                                  private instance repo: host settings, archive of readable files
    state/                                 the user's run logs: ui-runs/, provision-vm/, prune/, reviews/
  exchange/                                factory's: everything passing between the VMs and the user
    state/                                 hourly.lock, index/to-review.md
    <project>/
      mailbox.git/                         the bare repo the VMs push to (no remotes)
      logs/                                pulled from the VM: pre-PR reports, director state, raw logs
      from-vm/, to-vm/                     the bundles' drops (factory's, the user's)
  vms/                                     the libvirt pool nbs: base images and every VM's disk, seed and keys
```

- `factory` writes only in `exchange/` (the hourly service may write nothing else); root's files and the user's stay out of its reach (INST-R5). A pool the host file names replaces `vms/` (WS-D13). A host on the old layout (`/srv/nbs`) moves once with `ops/migrate-layout.mjs` ([runbook](runbooks/move-layout.md)).
- What gets merged lives in Git (code, specs, ADRs, kit reports when they add something). The pre-PR report and raw logs live in the archive.
- Hourly service on the host (`factory` account): rsync from the VMs without deletion, ccusage, index. Lock file; an unreachable VM is skipped. The backup push `--all --tags` to `<project>-nbs-backup` (never `--mirror`) runs with `nbs review push` (formerly `nbs meeting push`, which still works), under the user's account, from a bundle of the mailbox that `factory` writes on demand ([ADR-0015](adr/0015-factory-holds-no-github-credential.md), proposed).
- The installation's own data lives in one private **instance repo** (`data/`, `nobody-and-sons-data` on GitHub), written only by the user ([ADR-0006](adr/0006-instance-repo.md)): the host settings and the readable archive (director state, reports, `to-review.md`). A job running as the user copies them in and pushes; `factory` has no access to it.
- How a log reaches the archive ([LOGS](specs/LOGS-log-retrieval.md), [ADR-0020](adr/0020-append-only-log-archive.md)): the hourly pass is the only copy, started by its timer or on demand (`nbs stop`, `nbs project remove`). rsync writes into a staging folder of the pass (`incoming/<stamp>/`, the archive's copy as its basis, so an unchanged file isn't sent again), then the pass promotes each staged file under the archive's lock (`incoming.lock`): a new file moves in; a file that only grew replaces the archive's copy once checked to start with all its bytes (LOGS-D5); only a rewritten file (shorter, other bytes, another type) moves its archive copy to `history/<stamp>/`. So `history/` holds rewrites only, no longer a copy of every file that grew; what it held before stays as it is. A file that can't be promoted stays staged, named, until a later pass.
- Raw logs go to an encrypted file backup toward online storage, mirroring the factory root, never into Git; storage chosen with step 6 (ADR-0010). Backups leave out `vms/` (the VM disks and the shared base images) and a move's leftovers (the old root, `.nbs-move/`).
- Deferred: long-term backup.

## How the user runs the factory (proposed, [ADR-0011](adr/0011-user-commands-and-review-interface.md))

- Principles: action first, automation second; as few manual steps as possible (a command stops, prints exactly what the user must do, waits and goes on); every command re-runnable and idempotent, with `--dry-run`.
- Commands: factory init/update on a machine; project init/update from a GitHub address; start the work on a project (memory check, VM start, files updated, director started); stop it (director stopped properly, latest work brought back, VM shut down).
- A local copy of each project's branches, reports and logs, kept up to date and read-only from the VM's side, so reviewing never needs the VM.
- One review interface in the factory (technology to choose): every project's state, review of finished slices with their impacts and decisions ranked, creating the PR, the to-do list. Until it exists, the review report and `to-review.md` carry the same information.
- Notifications on the user's phone: what changed between two snapshots of the board, sent as messages encrypted on the host for one paired device, made of names only, never a report's or a question's text ([ADR-0029](adr/0029-events-leave-as-encrypted-push-messages.md), proposed; spec [NTF](specs/NTF-notifications.md)).
- The interface from a phone: only through Tailscale Serve, from the tailnet to the interface's loopback address, and only for a device paired with a code printed on the host; never from a VM or the open Internet ([ADR-0027](adr/0027-remote-access-through-serve-and-paired-devices.md), proposed; spec [RMT](specs/RMT-remote-interface.md)). An interface shows one factory; its pages switch to the user's other factories, one per distant computer, which the host's file names (RMT-R14).
- PR queue: creating a PR merges the current `main` into the branch first, then merges it with a merge commit once CI passes ([ADR-0017](adr/0017-merge-commits.md)), one PR after the other, under the user's account.
- The board: every unmerged branch with its stage and its next action; the user approves a send, a correction or a merge from the interface, each act that reaches GitHub from one prepared plan shown in full. The queue is the project's own; a project without one is merged directly, behind a warning ([ADR-0028](adr/0028-acts-approved-from-the-interface.md), proposed; spec [BRD](specs/BRD-board.md)).

## Rhythm and quota

- No fixed meeting time ([ADR-0016](adr/0016-continuous-review.md), proposed; it replaces ADR-0012's meeting times): a review report is prepared after each hourly copy that brings a finished task, and by hand with `nbs review prepare`; the user reviews whenever they choose, and the work never stops for it. Without an answer, work goes on and only low-impact decisions apply by default.
- Review report: decisions needed, then slices to review with their estimated time, then information (progress, blockers, consumption per task, quota).
- One quota shared by chat, interactive Claude Code and headless (a split announced for June 2026 was suspended; to watch). Max plan for now.
- Rules enforced by the loop script, thresholds in configuration: the director's quota settings, per project (DIR-R1, DIR-D2: by default no new session at 80 % of the 5-hour window, at 90 % of the week, or ahead of a weekly pace of 14 % a day). The script follows the limits actually reported (Max or Ultra).
- Consumption: raw Claude Code logs archived, ccusage per task, quota state in the review report.

## This repo

- A project of the factory like any other, in its own VM; nothing reaches the running factory until the user merges it and runs it on the host. The orchestrator never schedules work on the factory itself ([ADR-0007](adr/0007-factory-developed-as-a-project.md)).
- Its VM, the nbs dev VM, has a test-host profile set in the config: libvirt and nested KVM, a host copy to run the factory's scripts against. Same trust boundaries as every project; the copy never cuts the dev VM's own access; nothing built in it reaches the host. Nested virtualization stays available in every VM ([ADR-0008](adr/0008-nbs-dev-vm-test-host-profile.md)).
- Script if deterministic, skill if it needs judgment, configuration if it varies per host or project. Secrets outside the repo.
- Scripts in Node, built-in modules only at run time; configuration in JSON ([ADR-0002](adr/0002-node-built-in-modules-only.md)). `ops/lib/` becomes TypeScript, run by Node's type stripping and checked by a dev-only `tsc` in CI; the entry scripts stay `.mjs` ([ADR-0018](adr/0018-typescript-dev-only-typecheck.md), proposed). The review interface may use pinned npm packages, installed with `npm ci --ignore-scripts` (the first: a Markdown renderer for the reports); the scripts that change the system stay on built-in modules ([ADR-0024](adr/0024-interface-may-use-npm-packages.md)).
- The kit (multi-tool agent-setup, and project-kit) is copied in `kit/` and evolves separately from the personal version. Later, the other tools of the kit (Codex, Antigravity, Vibe) will give second opinions, such as a multi-model validator. The first is the general review by Codex, optional: the one case where Codex runs unattended, read-only ([ADR](adr/NNNN-general-review-runs-codex-unattended.md), proposed; CUT-R7).
