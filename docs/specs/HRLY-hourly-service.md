# HRLY: Hourly service

Scope: hourly
Status: draft (unattended director run: questions answered with defaults, HRLY-Q1 parked for the user)

## Goal
Step 6 of `docs/todo.md`, without its GitHub parts: a service on the host that, every hour, as `factory`, copies each project VM's logs and director state into the host's archive, records the Claude usage of each project with ccusage, and writes `to-review.md`, the queue of branches waiting for the user. Testable in the host copy of the nbs dev VM (ADR-0008, DEV spec).

## Non-goals
- Pushing the mailboxes to `<project>-nbs-backup` on GitHub, and the user's job that pushes the archive into the instance repo (INST-R6): no GitHub in this run (no credential); their own slices later, with `--dry-run` and local bare repos.
- The encrypted online backup of the raw logs (ADR-0010: storage chosen with step 6): parked by the goals ("backup storage: park").
- Moving the existing scripts to ADR-0010's workspaces: a spec of its own (goals). This feature reads the mailboxes where `add-project` puts them today.
- The meeting report and the director (step 7).

## Requirements
- HRLY-R1: `ops/hourly.mjs [--host <name>] [--dry-run]` runs one pass over every declared project, as `factory`. Run by anyone else it stops before any change and says how to run it (`sudo -u factory …`). `--dry-run` reads and prints what the pass would write, writing nothing.
- HRLY-R2: One pass at a time: a lock file in the factory's root folder, created only if absent, naming the pass (boot ID, PID and start time of the process); a lock whose process no longer lives as recorded (another boot, a PID reused) is stale and replaced. A pass that finds a live lock stops with exit 0 and a line naming it.
- HRLY-R3: A project whose step fails (VM off or unreachable, mailbox unreadable) is skipped with a line saying why, and a branch that can't be read (a corrupt object, a git error) is a row saying why, the project's other branches kept; the pass goes on with the others and ends with exit 1 if any project was skipped, 0 otherwise. Nothing is ever deleted or rewritten in the archive.
- HRLY-R4: `to-review.md` in the factory's index folder (`<root>/index/`, which INST-R6 copies), rewritten whole each pass (written to a temporary file, then renamed): for each project, in name order, the branches of its mailbox other than `main` that hold commits not in `main`, oldest last commit first, each with its number of commits ahead of `main`, its last commit's committer date (UTC, as the VM set it: the VM controls it; a date out of range is shown as `?` and listed last) and subject, ties in name order (code points, whatever the locale), and the reports (`docs/reports/**.md`) it adds. A project without such branches says "Nothing waiting". Text from a branch (names, subjects, paths) is made printable (VM-D16) and escaped for Markdown: no HTML, no column break, no link or image whose text could hide its target (`` [ ] ! ` `` escaped), no invisible character that reorders or hides text (Unicode format characters and line separators become `?`). Limits, so one VM can't flood the queue or hold the pass: 200 branches read per project and 10 minutes per pass (the rest counted: "N more branches not read."), subjects cut at 200 characters, 20 reports per branch ("+N more").
- HRLY-R5: `install-host` installs a systemd service and timer: `nbs-hourly.service` (oneshot, `User=factory`, the factory's Node running the installed engine's `ops/hourly.mjs` with `--host <host>`, 15-minute limit, sandboxed: read-only system, no home folders, only the factory's root folder writable, no devices, IPC or network shared with the host (S3 opens what the copy needs)) and `nbs-hourly.timer` (hourly, persistent, so a pass missed while the host was off runs at the next boot), enabled and started. The engine (the checkout's `ops/` scripts without their tests, and `config/`'s JSON files, regular files only: a link (or any other non-regular entry) under `ops/` or `config/` in the checkout stops the script) is installed for it per HRLY-D4. Shown by its `--dry-run`, idempotent like its other steps.
- HRLY-R6 (parked, HRLY-Q1): each pass copies from each running project VM, without deleting anything on either side: `~/.agent-workflow/logs/`, `~/.claude/projects/` and `~/director/<project>/`, into the project's archive.
- HRLY-R7 (depends on R6): each pass records the project's Claude usage with ccusage, from the copied transcripts, into the project's archive (`usage.json`, rewritten whole).

## Constraints
- Node built-in modules only (ADR-0002); `factory`'s own Node (ADR-0004).
- `factory` never holds a GitHub credential here, never joins group `libvirt` (it would control every VM): it reads VM state through libvirt's read-only socket (`virsh -r`, checked in the dev VM: works for `factory` without the group).
- The VM is hostile (VM-D9): its output never reaches a terminal or a file unescaped, and nothing it sends can make the host write outside the archive.
- ADR-0010's layout for new paths: HRLY-Q3.

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| HRLY-Q1 | How does `factory` reach a VM to copy its logs, and what may it read there? | A key of `factory`'s own, made by `install-host`, authorized by `provision-vm` in the VM's `agent` account with `restrict,command=` running a small read-only wrapper that serves only `rsync --server --sender` of the three folders of HRLY-R6. Address and state from `virsh -r`; host key from the one `create-vm` pinned (`<pool>/nbs-<project>.known_hosts`). Alternatives: run the copy as the user (their key, needs their ssh-agent unattended); `rrsync -ro ~` (would let `factory` read the VM's Claude login and push key) | A new access path from the host's service account into every VM, and what it may read there: security | parked: for the user | High impact (security), director rule: park |
| HRLY-Q2 | Where does ccusage run? | On the host as `factory`, pinned (`ccusage.version` already in `config/defaults.json`), installed by `install-host` next to the factory's Node with `--ignore-scripts`, reading the copied transcripts. Alternative: in the VM, its output copied with the logs (no npm package on the host, but numbers from the hostile side) | A third-party package on the host, reading VM-made files | to settle with Q1 | R7 depends on R6 |
| HRLY-Q3 | Where does the copy go: today's `<root>/archive/<project>/` (`pull-vm-logs`, INST-R6) or ADR-0010's `<project>-ws/development-logs/`? | ADR-0010's folder, through a per-host workspaces setting, the folder created by root (the pass prints the `sudo install -d …` line when it is missing) | INST-R6 reads `<root>/archive/`: its rule changes with it | to settle with Q1 | ADR-0010 accepted; goals: its layout for new code |
| HRLY-Q4 | Where is `to-review.md`? | `<root>/index/to-review.md`: `install-host` already makes `index/` (owned by `factory`), INST-R6 copies it | ADR-0010 moves it | `<root>/index/` | Default (agent), to confirm |
| HRLY-Q5 | What counts as "waiting for review" in V1? | Every mailbox branch other than `main` with commits not in `main`, oldest first. The director's cards (`features/<id>.md`, status "to review") come with step 7 | Merged branches the user didn't delete stay listed until a later `main` contains them | as default | Default (agent), to confirm |
| HRLY-Q6 | Two passes at once? | systemd never starts a running oneshot twice; a by-hand run is held off by the lock (R2) | — | as default | Default (agent) |

## Decisions
- HRLY-D1 (by: agent, to confirm): The pass reads every mailbox as `factory`, which owns them; branch data comes from `git for-each-ref`, `rev-list --count main..<branch>`, `log -1`, `merge-base` and `diff -z --no-renames --name-only --diff-filter=A main...<branch> -- docs/reports/` (`main..<branch>` for a branch with no common ancestor, exit 1 of `merge-base`), never by checking anything out. Why: read-only, no working tree to clean, the pre-receive hook already limits branch names. ADR: none.
- HRLY-D2 (by: agent, to confirm): `to-review.md`'s format (a contract, AGENTS.md): a title, the generation time, then one `## <project>` section per project, in name order, holding one of: a table (`Branch | Ahead | Committer date (UTC, set in the VM) | Subject | Reports`, reports separated by `<br>`; a branch that can't be read is a row `| <branch> | ? | ? | Could not be read: <reason> |  |`, after the others), "Nothing waiting.", or "Could not be read: <reason>" (escaped like the cells); then, when some branches weren't read, "N more branches not read.". The generation time changes every pass, so INST-R6's copy sees a change every hour. Why: readable as is in an editor or on GitHub (instance repo), simple to parse. ADR: none.
- HRLY-D3 (by: agent): The lock (R2) follows the UI's marker (UI-D10): boot ID and start times, not the PID alone. Its content, a contract: JSON `{"bootId", "pid", "start", "started"}`: `/proc/sys/kernel/random/boot_id`, the pass's PID, field 22 of its `/proc/<pid>/stat` as text, and the ISO time it began. Limit: two passes finding the same stale lock at once can both replace it; systemd never starts the service twice (HRLY-Q6), so it takes a by-hand run at that instant. Why: a PID reused after a reboot must never hold the lock forever. ADR: none.

- HRLY-D4 (by: agent, from S2, to confirm): The service runs an installed copy of the engine, `/opt/nbs/engine-<digest>/` (owned by root, readable by all; the digest covers every copied file's path and content) behind the link `/opt/nbs/engine`, switched atomically like the factory's Node (ADR-0004); `install-host` installs a new copy when the checkout's files differ. Why: `factory` can't read the user's checkout (a home folder), and must never run code from a folder it or a VM can change; the running service changes only when the user runs `install-host` (AGENTS.md: nothing reaches the running factory until the user runs it on the host). Alternatives: point the unit at the checkout (`factory` must read the user's home); ADR-0010's `sources/` checkout (not built yet, and writable by the user only, which is fine, but its path isn't known to the scripts). ADR: none.

## Rejected alternatives
- `flock` around the service: holds off two systemd starts, which systemd already does, and a by-hand run only if every caller goes through it.
- `factory` in group `libvirt`: equivalent to control over every VM.

## Slices
Feature flag: none (the timer is installed only by a real `install-host` run, which the user starts).

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| HRLY-S1 | `ops/hourly.mjs`: the pass, the lock, `to-review.md` from the mailboxes | HRLY-R1–R4 | usable alone: run by hand as `factory` | branch `feat/hourly-review-queue` | none | reviewed (1 round + arbiter triage); test-host chain 18/18 |
| HRLY-S2 | `install-host` installs the engine copy, the service and the timer | HRLY-R5, D4 | usable alone: the pass of S1, hourly | branch `feat/hourly-timer` | none | reviewed (1 round + arbiter triage); test-host chain 18/18 |
| HRLY-S3 | Copy from the VMs as `factory` | HRLY-R6 | waits for HRLY-Q1 | | | parked |
| HRLY-S4 | ccusage | HRLY-R7 | after S3 | | | parked |

### Slicing rationale
S1 is the pass with what needs no new access: the mailboxes are `factory`'s already, so it is useful alone (the user's review queue) and testable in the host copy without a VM. S2 schedules it: a separate change to `install-host`, the one script that writes systemd units. S3 needs HRLY-Q1's answer, a security choice left to the user; S4 needs S3's copied transcripts.

## Contracts
- `ops/hourly.mjs`: its flags; the lock file `<root>/hourly.lock`; `<root>/index/to-review.md` and its format (HRLY-D2) (S1).
- `install-host`: the units `nbs-hourly.service` and `nbs-hourly.timer`, the engine copy `/opt/nbs/engine` (S2).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| HRLY-R1, R3 | unit (plan, refusals); test host (a pass as `factory` in the copy) | `ops/lib/hourly-plan.test.mjs`, `ops/lib/host-copy.testhost.mjs` |
| HRLY-R2 | unit (stale or live lock); integration (a live lock of this process, a stale one, in a scratch root) | `ops/lib/hourly-plan.test.mjs`, `ops/lib/hourly.integration.mjs` |
| HRLY-R4 | unit (format, order, escaping); integration (a scratch bare repo with branches) | `ops/lib/to-review.test.mjs`, `ops/lib/hourly.integration.mjs` |
| HRLY-R5 | unit (units, engine files, plan); test host (timer active in the copy, the service run once) | `ops/lib/hourly-units.test.mjs`, `ops/lib/host-copy.testhost.mjs` |

## Closing
