# HRLY: Hourly service

Scope: hourly
Status: slices in progress (HRLY-Q1 answered by the user on 2026-12-06; Q2 and Q3 taken by default, to confirm)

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
- HRLY-R6 (with the key of R8 and R9): each pass copies from each running project VM, without deleting anything on either side: `~/.agent-workflow/logs/`, `~/.claude/projects/` and `~/director/<project>/`, into the project's archive.
- HRLY-R7 (depends on R6): each pass records the project's Claude usage with ccusage, run in the VM (HRLY-Q2), into the project's archive (`usage.json`, rewritten whole).
- HRLY-R8 (HRLY-Q1): one SSH key per project VM, for `factory` only, managed by its own tool `ops/vm-log-key.mjs <project> [--host <name>] [--rotate | --remove | --check] [--dry-run]`, run as root (through sudo). Its folder is `/var/lib/factory/vm-keys/<project>/` (`id_ed25519`, `id_ed25519.pub`, `known_hosts`), owned by `factory`, folders 700, the private key 600; never under the root folder, in the libvirt pool or in `~/.ssh/`, and no backup (a lost key is made again).
  - Default: creates the key when missing (as `factory`, comment `nbs-log-copy:<project>`), fixes modes (as `factory`; a path of its folder owned by another account stops: root never takes it over, HRLY-F1), refreshes the `known_hosts` copy from the one `create-vm` pinned (`<pool>/nbs-<project>.known_hosts`; a recreated VM has a new host key; a missing pin is a note, not a stop), and publishes the public half for `provision-vm` (HRLY-D5). Idempotent.
  - `--rotate`: never locks the factory out (HRLY-D6). A first run makes the next key next to the current one and publishes it; `provision-vm` then authorizes both; a second run logs into the VM with the next key and, only when that works, makes it the current key and drops the old one; `provision-vm` then removes the old key from the VM.
  - `--remove`: deletes a project's folder and published keys, only for a project no longer in the host config.
  - `--check`: read-only: fingerprint, owners and modes, the `known_hosts` copy against the pin, the published half against the key; exit 1 when something is wrong.
  - `--dry-run`: prints the plan, changes nothing.
  - `install-host` runs it for every project of the host config (the shared folders planned once; a project whose key can't be put right is a note there, HRLY-D8); it runs alone for one project.
  - Inside `factory`'s home, every change runs as `factory` (folders, modes, key, copies, deletion), and its files are read as `factory`, only when plain files, with a size and time limit (HRLY-F1, F2, F4): `factory` owns that home and could swap a link in at any moment.
  - Every ssh with the key names it and its `known_hosts` (`-i`, `IdentitiesOnly=yes`, `UserKnownHostsFile`); address and state through `virsh -r`.
- HRLY-R9 (HRLY-Q1): `provision-vm` authorizes the published key(s) in the VM's `agent` account: one `authorized_keys` line per key, marked by the comment `nbs-log-copy:<project>`, with `restrict,command=` the VM's `nbs-log-serve` (HRLY-D7), which serves only `rsync --server --sender` of `.agent-workflow/logs/`, `.claude/projects/` and `director/<project>/` under `agent`'s home, with options from a fixed list (never the Claude login, never the push key, nothing deleted); marked lines of keys no longer published are removed, other lines are kept. Skipped when already in place, checked by the probe.
- HRLY-R10 (HRLY-Q1): `nbs project init|update` run `vm-log-key` (root) after `create-vm` and before `provision-vm`; `nbs factory init|update` get it through `install-host`; the interface shows it among the sudo lines like the other root steps.

## Constraints
- Node built-in modules only (ADR-0002); `factory`'s own Node (ADR-0004).
- `factory` never holds a GitHub credential here, never joins group `libvirt` (it would control every VM): it reads VM state through libvirt's read-only socket (`virsh -r`, checked in the dev VM: works for `factory` without the group).
- The VM is hostile (VM-D9): its output never reaches a terminal or a file unescaped, and nothing it sends can make the host write outside the archive.
- ADR-0010's layout for new paths: HRLY-Q3.

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| HRLY-Q1 | How does `factory` reach a VM to copy its logs, and what may it read there? | A key of `factory`'s own, made by `install-host`, authorized by `provision-vm` in the VM's `agent` account with `restrict,command=` running a small read-only wrapper that serves only `rsync --server --sender` of the three folders of HRLY-R6. Address and state from `virsh -r`; host key from the one `create-vm` pinned (`<pool>/nbs-<project>.known_hosts`). Alternatives: run the copy as the user (their key, needs their ssh-agent unattended); `rrsync -ro ~` (would let `factory` read the VM's Claude login and push key) | A new access path from the host's service account into every VM, and what it may read there: security | **One SSH key per VM, automatic, no management by the user** (user, 2026-12-06): keys in `/var/lib/factory/vm-keys/<project>/`, a tool of its own called by `install-host` (R8), the VM side in `provision-vm` with a read-only `restrict,command=` (R9), `virsh -r` | Each VM's key opens only that VM, and only its log folders; nothing for the user to keep or back up |
| HRLY-Q2 | Where does ccusage run? | In the VM (the base image has it, pinned), its output brought back with the copy (user's default, 2026-12-06). Alternative: on the host as `factory`, installed with npm | Numbers come from the hostile side: shown as the VM's report, never trusted for quota rules | in the VM (default, to confirm by the user) | No npm package on the host (ADR-0002) |
| HRLY-Q3 | Where does the copy go: today's `<root>/archive/<project>/` (`pull-vm-logs`, INST-R6) or ADR-0010's `<project>-ws/development-logs/`? | Today's `<root>/archive/<project>/`, named in one place (`projectPaths` in `ops/lib/layout.mjs`), moved with the other paths by the workspaces spec | INST-R6 reads `<root>/archive/`: its rule changes with it | `<root>/archive/<project>/` (agent, to confirm; the user left the choice) | No workspace-root setting exists yet: introducing one for this folder alone would split a project between two layouts; the move is a spec of its own (goals) |
| HRLY-Q4 | Where is `to-review.md`? | `<root>/index/to-review.md`: `install-host` already makes `index/` (owned by `factory`), INST-R6 copies it | ADR-0010 moves it | `<root>/index/` | Default (agent), to confirm |
| HRLY-Q5 | What counts as "waiting for review" in V1? | Every mailbox branch other than `main` with commits not in `main`, oldest first. The director's cards (`features/<id>.md`, status "to review") come with step 7 | Merged branches the user didn't delete stay listed until a later `main` contains them | as default | Default (agent), to confirm |
| HRLY-Q6 | Two passes at once? | systemd never starts a running oneshot twice; a by-hand run is held off by the lock (R2) | — | as default | Default (agent) |

## Decisions
- HRLY-D1 (by: agent, to confirm): The pass reads every mailbox as `factory`, which owns them; branch data comes from `git for-each-ref`, `rev-list --count main..<branch>`, `log -1`, `merge-base` and `diff -z --no-renames --name-only --diff-filter=A main...<branch> -- docs/reports/` (`main..<branch>` for a branch with no common ancestor, exit 1 of `merge-base`), never by checking anything out. Why: read-only, no working tree to clean, the pre-receive hook already limits branch names. ADR: none.
- HRLY-D2 (by: agent, to confirm): `to-review.md`'s format (a contract, AGENTS.md): a title, the generation time, then one `## <project>` section per project, in name order, holding one of: a table (`Branch | Ahead | Committer date (UTC, set in the VM) | Subject | Reports`, reports separated by `<br>`; a branch that can't be read is a row `| <branch> | ? | ? | Could not be read: <reason> |  |`, after the others), "Nothing waiting.", or "Could not be read: <reason>" (escaped like the cells); then, when some branches weren't read, "N more branches not read.". The generation time changes every pass, so INST-R6's copy sees a change every hour. Why: readable as is in an editor or on GitHub (instance repo), simple to parse. ADR: none.
- HRLY-D3 (by: agent): The lock (R2) follows the UI's marker (UI-D10): boot ID and start times, not the PID alone. Its content, a contract: JSON `{"bootId", "pid", "start", "started"}`: `/proc/sys/kernel/random/boot_id`, the pass's PID, field 22 of its `/proc/<pid>/stat` as text, and the ISO time it began. Limit: two passes finding the same stale lock at once can both replace it; systemd never starts the service twice (HRLY-Q6), so it takes a by-hand run at that instant. Why: a PID reused after a reboot must never hold the lock forever. ADR: none.

- HRLY-D4 (by: agent, from S2, to confirm): The service runs an installed copy of the engine, `/opt/nbs/engine-<digest>/` (owned by root, readable by all; the digest covers every copied file's path and content) behind the link `/opt/nbs/engine`, switched atomically like the factory's Node (ADR-0004); `install-host` installs a new copy when the checkout's files differ. Why: `factory` can't read the user's checkout (a home folder), and must never run code from a folder it or a VM can change; the running service changes only when the user runs `install-host` (AGENTS.md: nothing reaches the running factory until the user runs it on the host). Alternatives: point the unit at the checkout (`factory` must read the user's home); ADR-0010's `sources/` checkout (not built yet, and writable by the user only, which is fine, but its path isn't known to the scripts). ADR: none.

- HRLY-D5 (by: agent, from S5, to confirm): the tool publishes each key's public half as `/etc/nbs/vm-keys/<project>.pub` (and `<project>.next.pub` during a rotation), root-owned, 644. Why: `provision-vm` runs as the user, who can't read `factory`'s 700 folder; a public key is no secret, and a root-owned folder can't be changed by `factory` or a VM. Alternatives: next to the push key in the pool (`<pool>/nbs-<project>.push.pub`; the pool is writable by group `libvirt`, so root would write where others can plant links); `provision-vm` reading it through sudo (a root step in a script that has none). ADR: none.
- HRLY-D6 (by: agent, from S5, to confirm): `--rotate` is two runs of the tool around a `provision-vm` run, its state being whether `id_ed25519.next` exists. Why: the tool has no access to the VM's `authorized_keys` (the user's key, through `provision-vm`, has), and the old key must stay current until the new one is proven by a login. ADR: none.
- HRLY-D7 (by: agent, from S6, to confirm): the forced command is a POSIX shell script, `/usr/local/libexec/nbs/log-serve` (root, 755, written by `provision-vm` with `sudo -n`), taking the project as its argument. It accepts `check` (prints `nbs-log-serve ok`, for the rotation's test login) and `rsync --server --sender` with short flags among `b n r t v` (never `s`, which would pass the paths outside the command line, `L` or `k`, which follow links), the capability string after `e`, the long options `--timeout=<n>`, `--ignore-missing-args` and `--backup-dir <path>` (sender-side no-ops the copy sends), then `.` and paths among the three folders, written exactly and not links; anything else is refused with exit 1. Why: `rrsync -ro` limits a folder, not a list of three, and would let any client option through. ADR: none.

- HRLY-D8 (by: agent, from S5 review, to confirm): in `install-host`, a project whose key can't be put right (half a key, a foreign owner, a bad pin) becomes a note naming `vm-log-key <project>`, and the rest goes on; run alone, the tool stops on it. Why: one project's key must not hold the host's firewall, SSH server or the other projects' keys. Alternative: stop `install-host`, as its other checks do. ADR: none.

## Rejected alternatives
- `flock` around the service: holds off two systemd starts, which systemd already does, and a by-hand run only if every caller goes through it.
- `factory` in group `libvirt`: equivalent to control over every VM.

## Slices
Feature flag: none (the timer is installed only by a real `install-host` run, which the user starts).

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| HRLY-S1 | `ops/hourly.mjs`: the pass, the lock, `to-review.md` from the mailboxes | HRLY-R1–R4 | usable alone: run by hand as `factory` | branch `feat/hourly-review-queue` | none | reviewed (1 round + arbiter triage); test-host chain 18/18 |
| HRLY-S2 | `install-host` installs the engine copy, the service and the timer | HRLY-R5, D4 | usable alone: the pass of S1, hourly | branch `feat/hourly-timer` | none | reviewed (1 round + arbiter triage); test-host chain 18/18 |
| HRLY-S5 | `ops/vm-log-key.mjs`: the per-VM key, run by `install-host` | HRLY-R8 | usable alone: keys made, nothing uses them yet | branch `feat/hourly-vm-log-key` | | in progress |
| HRLY-S6 | `provision-vm` authorizes the key behind `nbs-log-serve` | HRLY-R9 | usable alone: a read-only access nothing uses yet | | | todo |
| HRLY-S7 | `nbs` and the interface run `vm-log-key` | HRLY-R10 | usable alone | | | todo |
| HRLY-S3 | Copy from the VMs as `factory` | HRLY-R6 | usable alone: the hourly pass copies | | | todo (after S6) |
| HRLY-S4 | ccusage | HRLY-R7 | after S3 | | | todo |

### Slicing rationale
S1 is the pass with what needs no new access: the mailboxes are `factory`'s already, so it is useful alone (the user's review queue) and testable in the host copy without a VM. S2 schedules it: a separate change to `install-host`, the one script that writes systemd units. S3 needed HRLY-Q1's answer, a security choice left to the user: answered, it adds three slices built before S3 (IDs are never renumbered, hence S5 to S7 before S3): the key on the host (S5), its authorization in the VM (S6), and the user's commands (S7, on the CMD stack). S4 needs S3's copy.

## Contracts
- `ops/hourly.mjs`: its flags; the lock file `<root>/hourly.lock`; `<root>/index/to-review.md` and its format (HRLY-D2) (S1).
- `install-host`: the units `nbs-hourly.service` and `nbs-hourly.timer`, the engine copy `/opt/nbs/engine` (S2).
- `ops/vm-log-key.mjs`: its flags; `/var/lib/factory/vm-keys/<project>/` and `/etc/nbs/vm-keys/<project>[.next].pub` (S5).
- The VM's `authorized_keys` lines marked `nbs-log-copy:<project>` and `/usr/local/libexec/nbs/log-serve`'s accepted commands (S6).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| HRLY-R1, R3 | unit (plan, refusals); test host (a pass as `factory` in the copy) | `ops/lib/hourly-plan.test.mjs`, `ops/lib/host-copy.testhost.mjs` |
| HRLY-R2 | unit (stale or live lock); integration (a live lock of this process, a stale one, in a scratch root) | `ops/lib/hourly-plan.test.mjs`, `ops/lib/hourly.integration.mjs` |
| HRLY-R4 | unit (format, order, escaping); integration (a scratch bare repo with branches) | `ops/lib/to-review.test.mjs`, `ops/lib/hourly.integration.mjs` |
| HRLY-R5 | unit (units, engine files, plan); test host (timer active in the copy, the service run once) | `ops/lib/hourly-units.test.mjs`, `ops/lib/host-copy.testhost.mjs` |
| HRLY-R8 | unit (plan per mode and state); test host (key made by install-host, check; rotation with the test VM comes with S6, which authorizes the key) | `ops/lib/vm-log-key-plan.test.mjs`, `ops/lib/host-copy.testhost.mjs` |
| HRLY-R9 | unit (lines, probe, plan); integration (the wrapper refuses and serves, with a local rsync); test host (factory copies from the test VM, can't read the Claude login) | `ops/lib/provision-vm-plan.test.mjs`, `ops/lib/log-serve.integration.mjs`, `ops/lib/host-copy.testhost.mjs` |

## Closing
