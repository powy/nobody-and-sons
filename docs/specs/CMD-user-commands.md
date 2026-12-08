# CMD: The user's commands (`nbs`)

Scope: nbs
Status: draft, open questions answered by default during an unattended director run (2026-12-04); slices built on these defaults, to confirm at the next meeting

## Goal
One entry point, `nbs`, for the few things the user does with the factory ([ADR-0011](../adr/0011-user-commands-and-review-interface.md)): set up or update the factory on a machine, set up or update a project from its GitHub address, start the work on a project and stop it. Each command composes the scripts that exist, does everything it can, and where only the user can act (a token, the Claude login, a line of config, a `sudo` password) it stops with the exact lines to copy, then goes on when run again.

## Non-goals
- Moving the scripts to the workspaces' layout of [ADR-0010](../adr/0010-per-project-workspaces.md): a spec of its own. The commands keep `/srv/nbs` and one libvirt pool, as the scripts do today (CMD-R9 keeps that move small).
- The review interface (ADR-0011): its own spec, built on these commands.
- `nbs pr`, the PR queue, the local copy of each project's branches: no GitHub credential in the dev VM; later.
- Updating the dotfiles or the factory's VM layer in a running VM (`todo.md`: "Dotfiles update in a running VM"); start updates `main` only (CMD-D7).
- Writing the host's config file, or anything in the instance repo (ADR-0006): the commands print what to add.
- Putting `nbs` on the user's PATH: the command is `node ops/nbs.mjs …`; `--help` prints the alias line to add to the shell.

## Requirements
- CMD-R1: One entry point, `ops/nbs.mjs`: `nbs factory init|update`, `nbs project init|update <address|name>`, `nbs start <project>`, `nbs stop <project>`, each with `--host <name>` and `--dry-run`; `--help` prints the usage. An unknown command or a wrong argument prints the usage and exits 2, before anything runs.
- CMD-R2: A command composes the existing scripts as child processes, in a fixed order, with their own flags; each script stays usable alone. Every command is printed before it runs (`+ …`). At the first step that fails or stops, `nbs` stops, names the step, and says to run the same `nbs` command again once the cause is fixed (the scripts skip what is already done). Exit code 1.
- CMD-R3: A step that needs root runs as `sudo <node> ops/<script>.mjs …`, with the factory's Node (`/opt/nbs/node/bin/node`) once it exists, the running Node before that. `nbs` itself never runs as root: started with `sudo`, it refuses and says why.
- CMD-R4: `--dry-run` runs every step with its own `--dry-run`, as the user, never with `sudo`, and changes nothing. It shows every step's plan even when one of them stops, and says that later steps depend on the earlier ones (a plan may stop only because an earlier step hasn't run). A step that can't be planned without root says so.
- CMD-R5: `nbs factory init` and `nbs factory update` run the same steps: `install-host` (root), `vm-firewall` (root), then `build-base-image` only when the libvirt pool holds no published base image. An existing image is never rebuilt by these commands: a new one is built with `ops/build-base-image.mjs` alone.
- CMD-R6: `nbs project init|update` takes a GitHub address (`owner/repo`, `https://github.com/owner/repo[.git]`, `git@github.com:owner/repo[.git]`) or the name of a declared project. The project is the one whose `github` matches the address (case-insensitive), or with that name. An undeclared name stops with the list of declared projects. When no project has the address, it stops before any step and prints the exact JSON to add to `config/hosts/<host>.json` (unless that name is already taken, CMD-D11), with the project's name from the repo's name (lowercased; a name the config would refuse stops with the rule). Then the steps: `add-project` (root), `create-vm`, `authorize-vm` (root), `vm-log-key` (root, HRLY-R10), `provision-vm`. The manual steps (token files, Claude login) are printed by those scripts.
- CMD-R7: `nbs start <project>`:
  1. If the VM is not running: the host's available memory (`MemAvailable`) must cover the VM's memory (its config) plus a margin of 512 MiB, or it stops with both numbers and the running VMs. Then `virsh start`.
  2. Wait until the VM answers over SSH (at most 5 minutes).
  3. Update `main` in the VM's checkout from its `origin` (the host's bare repo): fetch, then fast-forward `main` only (checked out: only with a clean tree; otherwise the ref alone). Never touches another branch, never merges anything else.
  4. Start the director when it is not running: the same tmux session as `nbs-director` (VM-D8), detached. Without `~/director/<project>/goals.md` in the VM, it stops and says where to write it.
  5. Print how to join the director (`ssh -t nbs-<project> nbs-director`).
- CMD-R8: `nbs stop <project>`, when the VM is running (shut off: nothing to do, exit 0; any other state stops with it, CMD-D13):
  1. Stop the director: interrupt Claude in its tmux session (Ctrl-C twice), wait at most 60 seconds for it to exit, then close the session. The VM is then read again, so the branches pushed are those the director left.
  2. Bring back the work: push each local branch of an allowed type (the `pre-receive` hook's types; never `main`) to `origin`, each on its own, without force. A branch that can't be pushed is reported and the others go on. Then `pull-vm-logs` copies the logs and the director's files; a partial copy is reported and the shutdown goes on (the logs stay on the VM's disk). Anything not brought back is listed at the end, with exit 1.
  3. Shut the VM down (`virsh shutdown`) and wait at most 3 minutes. If it is still running, stop with the command to force it (`virsh destroy`), never run by `nbs`.
- CMD-R9: `nbs` computes no host path of its own: the root folder, the bare repo, the pool and the VM's files come from `ops/lib/config.mjs`, `ops/lib/layout.mjs` and `vmPaths`, the scripts' names and their root flag from one table (`ops/lib/nbs-steps.mjs`). Moving to ADR-0010's layout changes those modules, not the commands.
- CMD-R10: `nbs start|stop --dry-run` reads the VM's state (libvirt, one read-only SSH call when it runs) and prints the plan, changing nothing.
- CMD-R11 (goal 2c of 2026-12-07): `nbs director start <project>`: the VM must be running (otherwise it stops and says `nbs start <project>`). It starts the director in its tmux session, the same as `nbs-director` (VM-D8), detached; refused (exit 1, with the way to join it) when one already runs; without `~/director/<project>/goals.md` it stops and says where to write it. It never touches `main` or the VM.
- CMD-R12 (goal 2c): `nbs director stop <project>`: a clean stop. With no director running, nothing to do (exit 0). Otherwise, in the VM: (1) the director is asked to wrap up: a request file `~/director/<project>/.nbs-stop-requested` is written and a message typed into Claude's prompt (tmux), which wakes an idle director and queues behind a busy one; (2) the command waits for the director's answer, the file `~/director/<project>/.nbs-wrapped-up` (its step finished, its work committed, `progress.md` updated, its folder committed, its loop stopped), at most `CMD-D14`'s limit; (3) then Claude is ended with Ctrl-C (CMD-D5's sequence) and the session closed; (4) the two files are removed. A director that didn't answer in time is still stopped, and the command says so (its work since its last commit stays in the VM's tree). The director skill carries the wrap-up (`skills/director/SKILL.md`, "Stopping"); `.nbs-*` files are nbs's, never committed in the director's folder.
- CMD-R13 (goal 2c): `nbs director stop <project> --at <time>` schedules that same clean stop in the VM, as a systemd timer of the system (`sudo systemd-run --uid=agent --on-calendar=<time>`, unit `nbs-director-stop-<project>`), replacing one already scheduled; `<time>` is a systemd calendar time (`systemd-analyze calendar` checks it in the VM before anything changes). `nbs director stop <project> --cancel` removes it. The scheduled stop is shown: by `--at` once set, and by `nbs director start|stop` and `nbs start|stop` (dry run included) whenever one is pending.
- CMD-R14 (goal 2c): `nbs stop <project>` stops the director with CMD-R12's clean stop instead of CMD-D5's Ctrl-C alone (CMD-D5 stays the fallback after the wait), and cancels a scheduled stop (CMD-R13) of the VM it shuts down.

## Constraints
- Node built-in modules only (ADR-0002), JSON config; pure core, imperative shell (`docs/architecture.md`).
- Idempotent: every command, run twice or after a failure, finishes the job without breaking what exists (ADR-0011).
- Any Linux host (ADR-0013): nothing distribution-specific in `nbs` itself; the scripts it runs carry their own checks.
- Testable in the host copy of the nbs dev VM; nothing reaches GitHub.

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| CMD-Q1 | Does `nbs` run the root steps itself with `sudo` (password asked in the terminal), or print the `sudo` command and stop? | It runs `sudo` itself, printing the command first (CMD-D2) | One more stop per root step; a small change in the runner | default, to confirm | The password prompt is already the user acting; printing and stopping would mean three re-runs for a fresh project |
| CMD-Q2 | How is the director stopped "properly"? | Ctrl-C twice to Claude, wait 60 s, close tmux (CMD-D5) | A director interrupted mid-edit leaves uncommitted changes in the VM's tree (kept on disk, resumed at next start) | answered by goal 2c (2026-12-07): asked to wrap up first (CMD-R12), Ctrl-C only after the wait | The user's goal |
| CMD-Q3 | Who pushes the branches back at stop, since the director never pushes? | `nbs stop` runs the push in the VM over SSH, through the VM's push key and the gate (CMD-D6) | Branches the user didn't want on the host get there; the hook already limits them to allowed types | default, to confirm | Keeps "VMs push only to the bare repo"; the director stays without push |
| CMD-Q4 | Command names | `nbs factory init|update`, `nbs project init|update`, `nbs start`, `nbs stop` | Renaming is cheap before the interface uses them | default, to confirm | ADR-0011 leaves names to the spec |

## Decisions
- CMD-D1 (by: agent): Compose by running the scripts as child processes, not by importing their plans. Why: the scripts observe the system inside their `main()`; the goal says to compose them as they are, and a child process keeps each script's own checks, root test and output. ADR: none.
- CMD-D2 (by: agent, to confirm, CMD-Q1): Root steps run through `sudo` from `nbs`, printed first. Why: fewest manual steps (ADR-0011) while the user still types the password. The interface (its own spec) shows the command instead of running it. ADR: none.
- CMD-D3 (by: agent): `factory update` is `factory init`; the base image is built only when none exists. Why: every step is idempotent, so one sequence covers both; rebuilding an image takes long and makes a new file (IMG), so it stays an explicit act. ADR: none.
- CMD-D4 (by: agent): `nbs` never writes `config/hosts/<host>.json`; it prints the JSON to add. Why: the host file is the user's (instance repo, ADR-0006), and a factory checkout under review must not change the running host's config. ADR: none.
- CMD-D5 (by: agent, to confirm, CMD-Q2): The director is stopped with Ctrl-C twice to Claude in its tmux session. Why: Claude Code exits on two Ctrl-C and writes its transcript; the director's work is in Git and `progress.md` after each piece (director skill), and uncommitted changes stay on the VM's disk. ADR: none.
- CMD-D6 (by: agent, to confirm, CMD-Q3): `nbs stop` pushes the VM's branches of allowed types from inside the VM, over SSH, one push per branch, never forced. Why: the director never pushes; per-branch pushes keep one refused branch from blocking the others; the hook stays the guard. ADR: none.
- CMD-D7 (by: agent): `nbs start` updates `main` only (fast-forward). Dotfiles and the factory layer are a todo item of their own. Why: they need a design (same source as IMG-R9) that doesn't exist yet. ADR: none.
- CMD-D8 (by: agent): Memory margin 512 MiB over the VM's configured memory, measured on `MemAvailable`. Why: the host keeps room for itself and libvirt; ADR-0009 (11.7 GiB host, 4 to 6 GiB VMs) shows the risk is running two VMs, which this check catches. ADR: none.
- CMD-D9 (by: agent): `nbs` never runs `virsh destroy`. Why: a forced stop can lose the VM's unwritten data; it is the user's choice. ADR: none.
- CMD-D14 (by: agent, from goal 2c, to confirm): The wrap-up wait is 15 minutes. Why: a director finishes its step (a test run, a commit), not its piece of work; the test host's longest chain takes 15 min, which a director's step should not exceed. Ctrl-C on the command (or its SSH limit, the wait plus 4 min) cancels the stop: the script in the VM prints a heartbeat line each second, and the first one written after the host has gone ends it (SIGPIPE trap): the request file is removed, Claude is left running, though it was already asked to wrap up and may stop its loop (from S5's review). Ctrl-C needs a terminal on the remote side to arrive as a signal (`ssh -tt`), which would also mix the VM's output with the terminal's; the heartbeat keeps the plain pipe. ADR: none.
- CMD-D15 (by: agent, from goal 2c): The wrap-up request is both a file and a typed message. Why: the message wakes a director idle between `/loop` turns (up to 30 min) and queues behind a busy one; the file is the request a director reads at the start of a turn if the message was lost (a Claude prompt not ready). The answer is a file, not the pane's text: the command never parses Claude's screen. ADR: none.
- CMD-D16 (by: agent, from goal 2c): The scheduled stop is a system timer run as agent (`sudo systemd-run --uid=agent`), not a user timer. Why: the goal's own way (the stop set by hand); a user timer would need `loginctl enable-linger` in each VM. Agent has passwordless sudo in its VM (the base image). ADR: none.
- CMD-D18 (by: agent, from S5's review): the clean stop also: removes a request or answer left by a stop cut off midway when a director starts (`nbs start`, `nbs director start`), so it doesn't stop at once; adds `/.nbs-*` to an older director repo's `.git/info/exclude` (never through a linked `.git`); skips the message and the wait when the pane holds a shell (Claude not running), reporting `gone`; bounds each wait by the clock as well as its rounds. `nbs director stop` on a paused or crashed VM stops with its state, as `nbs stop` does (CMD-D13). Why: review findings CMD-F40 to F46. ADR: none.
- CMD-D17 (by: agent, from S5): tmux pane targets are written `=<session>:` (send-keys, display-message); session targets stay `=<session>` (has-session, kill-session). Why: tmux 3.4 finds no pane for `=<session>` alone ("can't find pane"), which S5's integration test showed. Until S5, `nbs stop`'s Ctrl-C (CMD-D5) never reached Claude: `display-message` printed nothing, the wait ended at once, and `kill-session` killed Claude outright, without its clean exit. S5's integration test now runs the whole sequence against real tmux (with a fake director, not Claude). ADR: none.
- CMD-D13 (by: agent, from S4, to confirm: it changes CMD-R8 in three ways: (a) a VM neither running nor shut off stops `nbs stop` instead of "nothing to do"; (b) a partial or failed log copy no longer prevents the shutdown, it is reported; (c) anything not brought back is listed at the end, with exit 1): `nbs stop` on a VM that is neither running nor shut off (paused, crashed) stops with its state instead of reporting "nothing to stop"; which branches are pushed is decided by the `pre-receive` hook's own rule (`refusal()`, imported), so the two never drift; a VM still running after the 3-minute wait, or found `in shutdown` on a rerun, stops `nbs` with the `virsh destroy` command for the user. A branch name the probe can't trust (in the list, or checked out, then read as none) is never printed and never blocks start or stop. Why: a paused VM may hold unpushed work; a copy of the hook's pattern would drift; one odd branch must not lock the user out of their VM (review CMD-F31). Unverified until DEV-S4: that two Ctrl-C 0.3 s apart make Claude Code exit; a second pair follows after 3 s if it hasn't (the sequence itself reaches the pane since S5, CMD-D17). ADR: none.
- CMD-D12 (by: agent, from S3): When `main` can't be fast-forwarded in the VM (diverged, or a fetch failure), `nbs start` says so and still starts the director, on the `main` it has. A missing `goals.md` stops before anything changes in the VM, `main` included (a plan's stops change nothing, `ops/lib/plan.mjs`). Why: a stale `main` costs the director nothing it can't merge later; a diverged `main` in the VM is for the user to look at, not for `nbs` to force. ADR: none.
- CMD-D11 (by: agent, from S2): An undeclared name stops with the list of declared projects; an undeclared address whose derived name is already another project's stops without JSON. Why: the user sees what exists; JSON naming a taken project would replace its entry instead of adding one. ADR: none.
- CMD-D10 (by: agent, from S1 review, CMD-F1): Each step is prepared only when its turn comes (the factory's Node, the base image), and a libvirt pool that can't be read stops a real `factory init` instead of skipping the image; a dry run still shows `build-base-image`'s own plan. Why: `install-host` installs libvirt and the factory's Node, so state read before it is wrong on a fresh host; `build-base-image` always builds a new image, so it never runs on a guess. On a fresh host the first run usually stops there, until the user logs in again to join group `libvirt`. ADR: none.

## Rejected alternatives
- **Import the scripts' plan functions and apply them in one process:** one plan for the whole command, but each script's observation lives in its shell; moving it out is a refactor of every script, against the goal "compose them as they are".
- **Read the scripts' `--dry-run` output to skip done steps:** parses human text; the scripts already skip what is done.
- **Write the host config from `nbs project init`:** fewer steps, but writes the user's instance data (CMD-D4).

## Slices
Feature flag: none (each slice adds a command; nothing existing changes)

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| CMD-S1 | Entry point and `nbs factory init|update` | CMD-R1–R5, R9 | Usable alone: a new script | branch `feat/nbs-factory-commands` | none | in review |
| CMD-S2 | `nbs project init|update` from a GitHub address | CMD-R6 | Usable alone | branch `feat/nbs-project-commands` | none | in review |
| CMD-S3 | `nbs start` | CMD-R7, R10 | Usable alone | branch `feat/nbs-start` | none | reviewed (2 rounds); not yet run against a real VM (needs DEV-S4) |
| CMD-S4 | `nbs stop` | CMD-R8, R10 | Usable alone | branch `feat/nbs-stop` | none | reviewed (1 round + arbiter re-check); not yet run against a real VM (needs DEV-S4) |
| CMD-S5 | `nbs director start|stop`, the clean stop, `nbs stop` using it | CMD-R11, R12, R14 | Usable alone | branch `feat/director-start-stop` (the nbs stack + a merge of `feat/director-folder-git`, for the skill) | none | reviewed (2 rounds + arbiter, no blocking finding open); not run against a real director (a test VM has no Claude login) |
| CMD-S6 | `nbs director stop --at|--cancel`, the scheduled stop shown | CMD-R13, R14 (cancel) | Usable alone | stacked on CMD-S5 | none | todo |

### Slicing rationale
S1 builds the runner (printing, `sudo`, dry-run, stop at the first failure) on the simplest command, so S2 only adds an address parser and a step list. S3 and S4 add the commands that talk to a running VM; they share VM observation (S3 introduces it). Each slice adds a command and touches no existing script, so `main` stays as it is for everything else. The slices stack (each branch starts from the previous one) because they share `ops/nbs.mjs`.

## Contracts
- `ops/nbs.mjs` command line (CMD-R1): a new `ops/` script interface (AGENTS.md, Contracts).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| CMD-R1 | unit (argument parser), integration (exit codes of `node ops/nbs.mjs`) | `ops/lib/nbs-plan.test.mjs`, `ops/lib/nbs.integration.mjs` |
| CMD-R2–R4 | unit (step lists, commands built), integration (runner against scratch scripts) | same |
| CMD-R5 | unit | `ops/lib/nbs-plan.test.mjs` |
| CMD-R6 | unit (address parser, project lookup, config snippet), integration (undeclared address) | `ops/lib/nbs-project.test.mjs`, `ops/lib/nbs.integration.mjs` |
| CMD-R7, R8, R10 | unit (start and stop plans from observed state, memory parser) | `ops/lib/nbs-vm-plan.test.mjs`, `ops/lib/nbs-stop.test.mjs`; for real in the host copy once DEV-S4 gives it a test VM |
| CMD-R9 | review | |

## Closing
