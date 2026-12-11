# Glossary

One concept, one name, everywhere: in code, specs, tests, UI and conversations (`docs/conventions.md`, rule 7). When a new domain concept appears, add it here first.

| Term | Meaning | Code name | Not to be confused with / don't use |
|---|---|---|---|
| Host | The physical machine that runs the VMs, the bare repos and the archive | `host` | "server", "machine" |
| VM | The virtual machine where one project's agents work, one VM per project | `vm` | "box", "sandbox", "container" (Docker containers run inside the VM) |
| nbs dev VM | The VM of the factory's own repo, `nbs-nobody-and-sons` (ADR-0007, ADR-0008) | `vm` of project `nobody-and-sons` | "factory VM" (the factory runs on the host) |
| Test-host profile | The extra capabilities of the nbs dev VM: nested libvirt and a host copy to run the factory's scripts against (ADR-0008) | `testHost` (`projects.<name>.testHost`) | "dev mode" |
| Host copy | A stand-in for the host inside the nbs dev VM, with its own `factory` user, root folder and test VMs; holds no real credential | to set in its spec | "staging", "the host" |
| Base image | The credential-free Ubuntu image every VM is created from; rebuilt as a new file, never changed in place | `baseImage` | "template", "golden image" |
| `factory` | The host's service account that receives pushes from the VMs and runs the hourly service | `factory` | `nobody` (a Linux system user) |
| Bare repo | The project's Git repo on the host, the only place a VM can push to (layout: `docs/layout.md`); in the split layout, the mailbox | `bareRepo` | "mirror", "origin" (origin is GitHub) |
| Backup repo | `<project>-nbs-backup` on GitHub, which receives the bare repo's branches | `backupRepo` | "mirror" (never `--mirror`) |
| Factory root | The one folder under which everything the user meets on a host sits (key `paths.root`, default `/srv/nobody-and-sons`, [ADR-0023](adr/0023-one-root-split-by-owner.md)), split by owner into `projects/`, `nbs-instance/`, `exchange/`, `vms/`; the user's. In the old layout, `paths.root` (default `/srv/nbs`) was `factory`'s folder of bare repos, archive and index | `root` (`splitFolders`) | "nbs-root" in prose only; "workspaces root", "data dir" |
| Exchange | `<root>/exchange/`, `factory`'s: everything passing between the VMs and the user, and the only folder the hourly service may write; `exchange/<project>/` holds the mailbox, the logs and the drops `from-vm/` and `to-vm/`; `exchange/state/` the hourly lock and `to-review.md` | `exchange` (`splitFolders`, `workspacePaths`) | "buffer", "inbox" |
| Workspace | One project's folder of the user's, `<root>/projects/<project>-ws/`: the user's checkout `<project>/`, `worktrees/` | `workspace` (`workspacePaths`) | "project folder" |
| Mailbox | A project's bare repo, `exchange/<project>/mailbox.git`, the only place its VM can push to (through the gate); `factory`'s | `mailbox` | "bare repo" alone (the old layout's name), "origin" |
| Instance folder | `<root>/nbs-instance/`, the user's: the running factory (`sources/`, `data/`, INST) and the user's run logs (`state/`, LAY-R6) | `instanceFolder` | "nobody-and-sons-instance" (the WS name) |
| Token file | ADR-0003's GitHub tokens in `/etc/nbs/tokens/`: no longer used ([ADR-0015](adr/0015-factory-holds-no-github-credential.md), PRM-D18): revoke them on GitHub, then remove the folder. |
| Factory's Node | The root-owned Node release in `/opt/nbs/node` that every factory script and hook runs on, [ADR-0004](adr/0004-factory-node-runtime.md) | `NODE_BIN` | "system Node", the user's Node (mise) |
| Plan | What a host script computed from the config and the observed state: stops (reasons not to change anything), actions (applied in order), notes (for the user). `--dry-run` prints it | `plan` (`stops`, `actions`, `notes`) | "diff", "changes" |
| Director | The agent that manages one project in its VM: roadmap, proposals, launches feature agents, review report. It never codes | `director` | "orchestrator", "manager", "scheduler" |
| Feature agent | The agent that builds one feature, slice by slice | `featureAgent` | "worker", "coder" |
| Reviewer | A read-only agent that checks a slice from one angle (correctness, design, risk) | `reviewer` | |
| Arbiter | The read-only agent that triages review findings and approves red tests | `arbiter` | "judge", "validator" (the validator is a separate, future role) |
| Feature | A whole piece of functionality, described by a spec and a feature card, delivered in several slices | `feature` | "ticket" |
| Task | One PR's worth of work without a spec (a standalone task, a package update); named by its task ID | `task` | "feature" (a feature has a spec and several slices) |
| Feature card | The director's file for one feature (`features/<id>.md`), with its status | `featureCard` | "spec" (the spec is in the repo) |
| Proposal card | A feature proposed by the director for a decision in a review | `proposalCard` | "feature card" (a proposal becomes one if accepted) |
| Slice | One PR: its commits plus one merge commit on `main` | `slice` | "commit", "step" |
| Pre-PR report | The report written for a finished slice, for the user's review (in the archive, not the repo) | `prePrReport` | "report" alone (the kit's report is committed in `docs/reports/`) |
| Archive | Raw logs, pre-PR reports and director state pulled from the VMs into a private Git repo; raw logs are never deleted or rewritten | `archive` | "backup" |
| Staging folder | One hourly pass's `incoming/<stamp>/` in a project's archive: where rsync writes before the pass decides what each file becomes in the archive (LOGS-R4) | `stagingDir` | "temp folder", "buffer" |
| Promotion | Moving a staged entry into the archive: new, identical (only its time set), grown (replaces the archive copy once checked), or rewritten (the archive copy to `history/<stamp>/` first) (LOGS-R5) | `promoteAll`, `promoteStaged` | "sync", "merge" |
| Review queue | `index/to-review.md`: the finished slices waiting for the user, in order | `reviewQueue` | "backlog", "roadmap" |
| Turn | The director's work on one roadmap item before the next item's turn: up to `slicesPerTurn` of its tasks, then the next item, looping back (REV-R5, ADR-0022) | `nextTurn`, `currentTurn` | "sprint", "round" |
| Chain | A roadmap item with the items chained after it by `after` (a feature's slices, REV-D6); its head is its first item. "The tasks of one item" in REV-R5 | `chainsOf` | "epic" |
| Stack, base | The unmerged branches of one chain, each made from the previous one; a branch's base is the branch it was made from (`main` when that one is merged). Each review document's `Stack:` line says its place (REV-D5) | `stack`, `base`, `stackLine` | "parent branch" |
| Review | A session the user starts whenever they choose, with no fixed time, to triage proposals, order the roadmap and review slices, from the report `nbs review prepare` writes (`docs/design.md`, ADR-0016). What keeps the old word (PRV-R9): `nbs meeting`, accepted for one release; the old layout's `~/.local/state/nbs/meetings/`; reports written before the rename, headed `# Meeting:` | `review` | "meeting" (a fixed time that no longer exists), "standup" |
| Hourly service | The host's systemd service that pulls from the VMs and pushes backups (steps: `docs/design.md`) | `hourlyService` | "cron", "sync" alone |
| Quota | The Claude usage limits (5-hour window and weekly) shared by every session on the account | `quota` | "budget", "credits" |
| Director's settings | The per-project limits of the director, `~/director/<project>/settings.json` in the VM (DIR-R1) | `settings` | "config" (the host's `config/` files) |
| Quota gate | The director's check before a new task: the 5-hour window, the week and the weekly pace, from Claude Code's `rate_limit_event`; `director-gate` (DIR-R2) | `gateDecision`, `director-gate` | "gate" alone: the git gate (`ops/gate/`) refuses pushes |
| Weekly pace | The share of the week usable so far: a percentage per day since the weekly reset, counted in whole hours, capped by the weekly limit (DIR-R2, DIR-D11) | `weeklyPacePercent` | "budget" |
| Probe session | A one-line `claude -p` session run by the quota gate only to read fresh quota data (DIR-D10) | `runProbe` | "health check" |
| Status file | The director's state for the host, `~/director/<project>/status.json` (DIR-R13) | `gateStatus` | `progress.md` (the director's report) |
