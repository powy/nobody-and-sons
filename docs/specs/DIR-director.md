# DIR: The director, sequenced by a script

Scope: director
Status: spec approved

## Goal

Each project VM works through its roadmap unattended, one task at a time by default, within quota limits set per project, and leaves every finished task ready for review. A script sequences the work and enforces the limits; a model runs only where judgment is needed: doing a task, and filling the roadmap. The user reviews whenever they choose, with no fixed meeting time.

## Non-goals

- Scheduling several projects on one host (one VM runs at a time on the current host).
- Other agents than Claude Code (Codex, Antigravity): later, after the research on default models per role (`docs/todo.md`).
- An external agent runner (Cezar and the like): rejected for now, see "Rejected alternatives".
- Publishing to GitHub, the PR queue, `nbs pr`: spec PRM.
- The review interface: ADR-0011.
- Notifications to the user.

## Requirements

- DIR-R1: **Settings per project**, in a JSON file of the director's folder, written by the user or by the host: the quota limits (DIR-R2), the maximum of concurrent tasks (DIR-R6), keep going after the roadmap (DIR-R5), the limit on unreviewed work (DIR-R9). A missing file or key takes the defaults. A change applies from the next task.
- DIR-R2: **Quota gate.** A new task starts only when every limit holds, as reported by Claude Code for the subscription:
  - 5-hour window: used below 80 % (default);
  - week: used below 80 % (default), and below the weekly pace: 18 % (default) per day since the weekly reset, counted hour by hour (reset Monday 1:00 → 18 % on Tuesday 1:00, 36 % on Wednesday 1:00), never above the weekly limit.
  A running task is not stopped by the gate (simple for now). The quota data is the `rate_limit_event` of the session's `stream-json` output (DIR-Q1): `unifiedWindows.five_hour` and `seven_day`, each with `utilization` and `resetsAt`. The gate reads the last event of the latest session; with none, or one older than an hour, it runs a one-line probe session first. Data still missing counts as "over the limit": the director waits and says why.
- DIR-R3: **The loop is a script.** It runs in the VM as a service that restarts after a crash or a reboot of the VM. Each step: check the running tasks, apply the gate, start the next task. Each task is one headless `claude` session (the unmodified binary, the VM's own login) with a fresh context, given its task and the unattended skills (DIR-R7).
- DIR-R4: **Next roadmap item.** The script takes the first roadmap item that is neither done, nor blocked, nor waiting for something unmerged it depends on. The roadmap is a file of the director's folder, in an order the user may change; the format is parseable by the script.
- DIR-R5: **Filling the roadmap.** When no item is left, a model session fills the roadmap from the project's goals and long-term goals. Keep going after the roadmap, per project (default: no):
  - no: the director fills nothing, writes that the roadmap is done, and waits;
  - yes: an item that serves a stated goal or long-term goal (it names which) goes into the roadmap; any other idea goes to the suggestions for the next review, never coded before the user accepts it.
  Filling also waits while too much is unreviewed (DIR-R9).
- DIR-R6: **Concurrent tasks**: at most the configured number at once (default 1), and only tasks whose declared code areas don't overlap.
- DIR-R7: **Unattended skills.** Versions of the feature and slice skills (and the review skill they call) that never stop to ask: spec choices take their default answer and go to "to confirm"; red tests are approved by the arbiter; a high-impact choice parks the task as blocked with one question and a recommended answer. The director's rules of today (`skills/director/SKILL.md`: never wait, never without asking, default rules) carry over.
- DIR-R8: **A review document per task, always ready.** When a task ends, its branch carries what the reviewer needs: what and why, decisions to confirm, how to check it, its test results, an estimated review time. The task's branch is pushed to the mailbox only when its checks pass.
- DIR-R9: **Limit on unreviewed work.** Unreviewed branches never stop the roadmap: while it has items, the director keeps working through them. The limit (default 20 branches waiting for review) applies only to filling an empty roadmap (DIR-R5): at the limit, the director invents no new item, writes why, and waits.
- DIR-R10: **Main follows.** At the start of each task, the director fetches `main` from the mailbox and merges it into the branch it works on (never a rebase).
- DIR-R11: **A task that doesn't finish.** Each task has a state file (started, attempts, session, branch, outcome). An attempt fails when its session:
  - dies or is killed (crash, VM reboot): no live session for a task marked running;
  - runs past the time limit (default 3 hours): stopped by the script, its work committed on the branch;
  - ends without the task done (checks still failing, nothing to review, no blocked question).
  A failed attempt is retried from its branch, with what failed given to the new session. After 2 failed attempts (default) the task is blocked with what failed and a question, and the director goes on with the next item. A session ended by the subscription's limit (`rate_limit_event` status not `allowed`) is not a failed attempt: the task waits for the reset (DIR-R2) and resumes.
- DIR-R12: **Controlled from the host.** Through files only, written over SSH: settings, goals, roadmap, the stop request of `nbs director stop` (clean stop: the running task wraps up). The director's folder stays under git (VM-R14): each change from outside is committed with a message saying so.
- DIR-R13: **Status for the host**: a status file in the director's folder (state, current tasks, quota state and the limit that holds the work back, last step time), copied by the hourly service with the rest of the folder.
- DIR-R14: **Blocked and waiting work never stops the rest**: a spec waiting for the user blocks only its own slices; the director goes on with the next item.
- DIR-R15: **A stop item in the roadmap.** A roadmap item "stop" (with an optional reason) halts the director when it becomes the next item: no new task starts while it is there; the running tasks finish. Removing the item resumes the work. It is the simple way to stop from anywhere (an edit of the roadmap); `nbs director stop` (CMD-S5) stays for stopping the running task too.

## Constraints

- Node, built-in modules only; JSON settings; every script that changes something has `--dry-run`; functional style ([ADR-0002](../adr/0002-node-built-in-modules-only.md), `docs/conventions.md`).
- Claude Code with the subscription login of the VM, the unmodified binary, no permission prompts (IMG-R12). Nothing extracts or reuses its token.
- The VM's trust boundaries don't change: pushes only to the mailbox through the gate, never `main`, no GitHub credential.
- Quota rules are enforced by the script, never by the model (`AGENTS.md`, invariants).
- Raw logs stay where the hourly copy reads them; the director never deletes them.

## Open questions

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| DIR-Q1 | Where does the quota data come from in headless sessions? | Verified 2026-12-08 in the nbs dev VM: `claude -p --output-format stream-json --verbose` emits a `rate_limit_event` with `unifiedWindows.five_hour` and `seven_day` (`utilization` 0–1, `resetsAt` epoch seconds, `status`). | — | The session's own `rate_limit_event`; a one-line probe session when the last one is older than an hour (DIR-R2). | Anthropic's numbers, no estimate, no statusline needed. |
| DIR-Q2 | One task = one slice, or one whole feature? | One slice per session (fresh context, reviewable unit); a feature spans several tasks; its spec is a task of its own. | Sessions too long or too short; more context to carry between tasks. | | |
| DIR-Q3 | Limits per task: time and attempts? | 3 hours per session; 2 attempts, then blocked (DIR-R11). | Tasks cut short, or stuck sessions burning quota. | | |
| DIR-Q4 | Roadmap and goals: one file or two? | `goals.md` stays the user's (goals, long-term goals, rules); `roadmap.md` is the ordered list of items, written by the director, editable by the user; suggestions in `suggestions.md`. | The user edits the wrong file; items drift from the goals. | | |
| DIR-Q5 | How does a task declare its code area, for DIR-R6? | A line per roadmap item listing the folders it touches; overlap = a common folder prefix. Unused while the maximum is 1. | Concurrent tasks conflict on merge. | | |
| DIR-Q6 | Who pushes a finished branch to the mailbox? | The loop script, after the task's checks pass (the skill no longer says "never push"). | Branches reach the host only at `nbs stop`, so review is not continuous. | | |
| DIR-Q7 | The loop service: systemd in the VM, or the tmux session of today? | A systemd service of the VM, run as `agent`; `nbs director start|stop` (CMD-S5) drive it. | `nbs director` and its clean stop are reworked. | | |
| DIR-Q8 | Weekly pace counted hour by hour, or in daily steps? | Hour by hour (18 % × hours since the reset / 24). | Tasks start a little earlier or later in the day than expected. | | |

## Decisions

- DIR-D1 (by: me, 2026-12-08): the director triggers scripts and skills; a script sequences the work, a model runs only where judgment is needed. Which step is a script and which a skill may still change. Why: the director looked more than the job needs. ADR: none
- DIR-D2 (by: me, 2026-12-08): quota limits come with the director's settings, per project; defaults 80 % of the 5-hour window, 80 % of the week, weekly pace 18 % per day since the reset; a new task starts only under every limit. Why: adjust per project later; a simple rule first. ADR: none
- DIR-D3 (by: me, 2026-12-08): a maximum of concurrent tasks, only when they don't overlap; one at a time for now. Why: parallel work later without redesign. ADR: none
- DIR-D4 (by: me, 2026-12-08): keep going after the roadmap, yes or no per project; work aligned with stated goals is built, invented work becomes a suggestion for the next review. Why: progress without input, without coding unvalidated ideas. ADR: none
- DIR-D5 (by: me, 2026-12-08): review is continuous: a review document always ready per task, the user reviews when they choose; no fixed meeting time. Why: fixed meetings at 9:00 and 18:00 were temporary and stop the work for no reason. ADR: [ADR-0016](../adr/0016-continuous-review.md) (proposed)
- DIR-D7 (by: me, 2026-12-08): unreviewed branches never stop the roadmap; the limit (20) only stops inventing new items when the roadmap is empty. Why: work the user asked for goes on; only unasked work waits for review. ADR: none
- DIR-D8 (by: me, 2026-12-08): a "stop" item in the roadmap halts the director when it is next. Why: a simple way to tell the director to stop, by editing the roadmap. ADR: none
- DIR-D9 (by: director, 2026-12-07, from S1, to confirm): an unknown settings key or an invalid value stops the gate and names it, instead of taking the default. Why: a typo (`fiveHour` for `fiveHourPercent`) would otherwise silently run with the default limit. ADR: none
- DIR-D10 (by: director, 2026-12-07, from S1, to confirm): the sessions' `stream-json` outputs are kept in the VM's log folder (`~/.agent-workflow/logs/<project>/director/sessions/`), so the host pulls them with the other raw logs; the probe runs `claude -p` with the smallest model (`haiku`) and one turn. Why: the quota is per account whatever the model; the probe should cost as little as possible. ADR: none
- DIR-D11 (by: director, 2026-12-07, from S1, to confirm): the weekly pace counts whole hours since the reset (59 minutes into an hour count as the hour before), and the gate says when each limit frees: the window's reset, or the first whole hour at which the pace passes the week's use. "Below the pace" means 0 % used still holds in the first hour after a weekly reset. Why: DIR-Q8's default, on the cautious side; the time lets the loop sleep until then. ADR: none
- DIR-D12 (by: director, 2026-12-07, from S1 review, to confirm): a probe that gave no quota data is not run again for 15 minutes; meanwhile the gate holds as `no-data` until the next probe is allowed. The subscription's refusal is read per window: a refusing window holds until its own reset; a window without its own status takes the event's (the cautious side: a bare refusal holds until the later reset). Why: a logged-out VM would otherwise run a probe, spending quota and adding a raw-log file never deleted, at every step; the weekly window's refusal would otherwise free at the 5-hour reset. ADR: none
- DIR-D13 (by: director, 2026-12-07, from S2a, to confirm): `checkCommand` defaults to none, so a session's own `done` pushes its branch; a project sets it to have the loop run its checks first. Why: the checks differ per project, and a wrong default command would block every push; the gate on the host still refuses `main` and bad names. Alternative: `node --test` by default. ADR: none
- DIR-D14 (by: director, 2026-12-07, from S2a, to confirm): DIR-S2 is built in two slices: S2a the loop script (by hand, `--once`, tested against a stub `claude`), S2b the systemd service `provision-vm` installs and `nbs director start|stop` drive. Why: S2 alone was too big for one review; S2a is usable by hand. ADR: none
- DIR-D15 (by: director, 2026-12-07, from S2b, to confirm): DIR-Q7 taken as its default: the loop is a **user** unit of `agent` (`nbs-director@<project>.service`, a template from the image, `agent` lingering so it runs from boot without a login), not a system unit: `agent` drives its own director over SSH without sudo, and the unit file stays root's. A VM made from an older image (no unit) keeps the tmux director: `nbs` reads which one the VM has. ADR: none
- DIR-D16 (by: director, 2026-12-07, from S2b, to confirm): the unit keeps systemd's default kill mode: stopping the loop (or its crash) ends its sessions too, so no session ever runs without the loop that bounds it; the restarted loop finds the attempt ended and commits what it left (DIR-R11). Alternative: `KillMode=process`, sessions outliving a restart, rejected: a session nobody bounds while the loop is down. ADR: none
- DIR-D6 (by: me, 2026-12-08): our own director, not an external runner, for now. Why: one task at a time uses none of an external runner's parallel work, and it would bring its own branch names, state folders and control channel. ADR: none

## Rejected alternatives

- Cezar (or Oh My Symphony) as the runner inside the VM: rejected for now because the factory runs one task at a time, and Cezar's `cez/*` branches, its state folders and its cockpit add integration work for little gain. To reconsider with parallel tasks (the build-vs-reuse study of 2026-12-08 compared it with our director).
- The director as a long interactive session (`claude '/loop /director'` in tmux, today): rejected because it is driven by keystrokes, has no supervisor, and leaves the quota rules to the model.
- The model sequencing its own work: rejected because the quota rules must be enforced by a script.

## Slices

Feature flag: none (the loop service replaces the tmux director only when installed by `provision-vm`).

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| DIR-S1 | Quota gate: settings file, the sessions' `rate_limit_event` read (probe when stale), `director-gate [--dry-run]` says go or which limit holds; run from the checkout, installed in the VM by S2 | DIR-R1, R2, R13 | usable alone (read-only) | | none | ready for PR |
| DIR-S2a | Loop script, one task at a time: next roadmap item, stop item, headless session, task state, recovery, push to the mailbox; run by hand (`director-loop`) | DIR-R3, R4, R11, R12, R14, R15 | usable alone (by hand, next to the tmux director) | | none | done (review: correctness + risk, 1 round, 4 blocking fixed) |
| DIR-S2b | The loop as a systemd service of the VM, installed by `provision-vm`, driven by `nbs director start\|stop` | DIR-R3, R12 | replaces the tmux director in new VMs (older VMs keep it); also: reap ended sessions, signal a group whose leader has exited, take a stale lock atomically, tell a check `sh` couldn't start (S2a review) | | none | in progress |
| DIR-S3 | Unattended skills and the review document per task | DIR-R7, R8 | usable alone | | none | todo |
| DIR-S4 | Filling the roadmap; keep going; suggestions; no new item past the unreviewed limit | DIR-R5, R9 | usable alone | | none | todo |
| DIR-S5 | Main merged at task start | DIR-R10 | usable alone | | none | todo |
| DIR-S6 | Concurrent tasks without overlap | DIR-R6 | default stays 1 | | none | todo |

### Slicing rationale

The gate comes first: it is small, read-only, settles DIR-Q1 (where the quota data comes from), and enforces the invariant every later slice relies on. The loop (S2) is the simplest complete path: one item, one session, one branch pushed. S3 makes those sessions truly unattended and reviewable. S4 and S5 add what runs out over time (the roadmap, with its brake on invented work) or goes stale (`main`). Concurrency comes last, since the default is one task at a time.

## Contracts

- The director's settings file (DIR-R1, S1): `~/director/<project>/settings.json`, every key optional:
  `{ "quota": { "fiveHourPercent": 80, "weekPercent": 80, "weeklyPacePercentPerDay": 18 }, "maxConcurrentTasks": 1, "keepGoing": false, "unreviewedLimit": 20 }`.
  Percentages are numbers from 0 to 100; `maxConcurrentTasks` a whole number from 1; `unreviewedLimit` a whole number from 0. An invalid value or an unknown key stops the gate (exit 2) and names the key (DIR-D9).
- Where the gate reads the quota (DIR-R2, S1): the `stream-json` output of every director session, one file per session in `~/.agent-workflow/logs/<project>/director/sessions/` (raw logs, pulled by the hourly copy, never deleted). The latest event counts: the last `rate_limit_event` of the newest of the last 5 files (by last change) that holds one, timed by its `written_at` (or the file's last change); an event dated more than a minute ahead counts as no data. The probe session is saved there too, as `<UTC stamp with milliseconds>-<pid>-probe.jsonl` (DIR-D10); a probe that gave no data is not run again for 15 minutes (DIR-D12).
- `director-gate [--dry-run] [project]` (S1): prints `go`, or `wait` and each limit that holds with the time it frees; exit 0 go, 1 wait, 2 usage, settings or unexpected error (never 1, so a crash never reads as a wait). `--dry-run` never runs the probe and never writes the status file. The project is the only folder of `~/director/` when not named.
- The status file (DIR-R13, S1): `~/director/<project>/status.json`: `updatedAt`, `state` (`ready` or `waiting-for-quota` in S1; S2 adds the task states), `gate` (`go`, `holds`: `limit` = `five-hour`, `week`, `weekly-pace`, `subscription` or `no-data`, with `usedPercent`, `limitPercent`, `freesAt`), `quota` (`observedAt`, `fiveHour`, `week` with `pacePercent`, `null` when unknown), or `null` without data. A `no-data` hold has a `freesAt` only while a probe may not run yet (DIR-D12).
- `roadmap.md` (DIR-R4, R15, S2a): `~/director/<project>/roadmap.md`, in the user's order. An item is a line `- <id>: <title>` at the start of the line; its options are the lines `  - <key>: <value>` under it: `branch` (`<type>/<slug>`, default `feat/<id>`), `after` (ids it waits for, comma-separated), `areas` (folders it touches, DIR-Q5, unused while the maximum is 1). A stop item is `- stop` or `- stop: <reason>`. A line starting with `- ` is an item or an error, and so is an option line (`  - `) with no item above it; every other line (headings, prose, blank) is ignored. The branch's type is one the mailbox's gate accepts (`feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`, `revert`: `ops/hooks/pre-receive.mjs`). `<id>`: lowercase letters, digits and dashes, starting with a letter or digit, at most 63 characters; `stop` is reserved. A duplicate id, an unknown option, an `after` naming no item, or a bad branch stops the loop, which says the line (a typo must not reorder the work). `suggestions.md` comes with S4.
- Task state files (DIR-R11, S2a): `~/director/<project>/tasks/<id>.json`, written only by the loop: `{"id", "branch", "state": "running"|"waiting"|"done"|"blocked", "attempts": [{"startedAt", "endedAt", "session", "pid", "startTicks", "bootId", "result", "reason"}], "question"}`. `result` is `done`, `blocked`, `failed` (counts), or `quota` or `stopped` (don't count); `session` names the session's output file in the sessions folder; `pid` with `startTicks` (field 22 of `/proc/<pid>/stat`) and `bootId` tell the session from a later process with its pid: an attempt is running only while all three match, and only the process group it leads is ever signalled. The roadmap's branch wins over the task file's. A task is `done` once its branch is pushed to the mailbox; `blocked` after `maxAttempts` failed attempts or when its session says so; `waiting`: a failed attempt to retry, or a refused quota or a stop holds it.
- A task's session (DIR-R3, S2a): `claude -p <prompt> --output-format stream-json --verbose`, in the checkout `~/<project>`, on the task's branch (the loop switches to it first, made from `origin/main` when new; a checkout with uncommitted changes starts nothing and says so), its output saved as `<UTC stamp>-<pid>-<id>.jsonl` in the sessions folder (DIR-D10). Its environment carries `DIRECTOR_TASK` (the id), `DIRECTOR_BRANCH` and `DIRECTOR_OUTCOME` (the answer's path); the prompt names the task, its title, the director's rules (`~/.claude/skills/director/SKILL.md`), the answer to write and, on a retry, what failed before.
- The session's answer (DIR-R11, S2a): before it ends, a task's session writes `~/director/<project>/tasks/<id>.outcome.json`: `{"outcome": "done"|"blocked", "summary", "question"}` (`question` when blocked). No file, or anything else in it, makes the attempt failed, with what was wrong given to the next attempt. A valid answer wins over a quota refusal seen in the same session (the work is done or the question asked); `allowed_warning` is no refusal. A stop requested after the session ended doesn't change its result: its answer is judged.
- `director-loop [--dry-run] [--once] [project]` (S2a): each step: (1) commits what changed in the director's folder from outside (DIR-R12); (2) ends the running task's attempt when its session is gone, past `taskHours`, or a stop is requested; (3) with nothing running, no stop item next and no stop requested, runs `director-gate` and, on go, starts the next item's session. A step that ends an attempt starts nothing: the next step does. An attempt ends (time limit or stop request) with SIGINT to its session's process group, SIGTERM 60 s later, SIGKILL 10 s after that (a group still alive then leaves the attempt running, with an error); then, whatever its result, what the session left uncommitted is committed on the task's branch (`chore(director): work in progress of <id>, <result>`), before the check, the push or any branch switch. "Merged" (DIR-R4): after a fetch of `origin`, a done task's branch in the mailbox is an ancestor of `origin/main`. The loop commits the director's folder (its `tasks/`, and `status.json` with them) when an attempt starts or ends; a change from outside gets its own commit first (`outside: <files> changed`), so `status.json` alone never makes a commit. `--once`: one step, then exit. `--dry-run`: prints the step it would take and changes nothing (the gate in its dry run). Exit 0; 2 for usage, a bad roadmap or settings, or an unexpected error.
- The stop request of `nbs director stop` (CMD-S5) reused as is: with `.nbs-stop-requested` in the director's folder, the loop starts nothing; a running session gets SIGINT (then SIGTERM after 60 s), its branch's work is committed (`chore(director): work in progress of <id>, stopped`), the attempt counts as `stopped`; the loop writes `.nbs-wrapped-up` and exits 0. `.nbs-*` files are never committed. With nothing running, a stop request is answered at once. The director's folder is committed before `.nbs-wrapped-up` is written.
- Settings added by S2a (DIR-R1, R11): `taskHours` (default 3, a number above 0), `maxAttempts` (default 2, a whole number from 1), `checkCommand` (default `null`: a shell command run in the checkout on the task's branch; its branch is pushed only when it exits 0; `null`: the session's own `done` is enough, DIR-D13).
- Push (DIR-Q6, S2a): the loop pushes a done task's branch to the mailbox (`git push origin <branch>` in the checkout, never forced); a push the mailbox refuses blocks the task at once, its question carrying the gate's answer (a new session wouldn't change a refusal), and the next item goes on; a push that fails otherwise (connection) fails the attempt. The check and the push are of the task's branch; the check's output is appended to `<session>.check.log` next to the session's, its time bounded by `taskHours`. One loop runs per project: `.nbs-loop.lock` (never committed) holds its pid and identity; a stale one is taken over. The dry run never fetches.
- The loop service (DIR-R3, R12, S2b, DIR-D15): the image installs `/etc/systemd/user/nbs-director@.service` (root's, 644) and the loop's files next to the skill in `~/.claude/skills/director/` (`director-loop.mjs`, `director-gate.mjs`, `lib/*.mjs` without tests; root's), and makes `agent` linger. The unit: `ExecStart=/opt/nbs/node/bin/node %h/.claude/skills/director/director-loop.mjs %i`, `WorkingDirectory=%h/%i`, `PATH` with the image's Node and `%h/.local/bin` (claude), `Restart=on-failure` after 60 s, `TimeoutStopSec=60`, `WantedBy=default.target`. `nbs director start` (and `nbs start`) on such a VM removes a stale stop request and answer, then `systemctl --user enable --now nbs-director@<project>`: it runs until stopped, across reboots of the VM. The director counts as running while the unit is active (or activating, deactivating). The clean stop (CMD-R12) on such a VM writes the stop request, waits for `.nbs-wrapped-up` (the loop's answer) or the unit to end, at most CMD-D14's time, then `systemctl --user disable --now`: the loop, and any session it left, end (SIGTERM, SIGKILL after 60 s); same result line `wrapped-up=yes|no|gone`. The scheduled stop (CMD-R13) runs the same. `nbs-director` in such a VM starts nothing: it shows the unit's state and how to follow it (`journalctl --user -fu nbs-director@<project>`). (`NBS_DIRECTOR_UNIT_TEMPLATE` names another template path, for its tests only.) Every `systemctl --user` call sets `XDG_RUNTIME_DIR` when the caller has none (the scheduled stop runs outside a login).
- The loop in service (S2b, from S2a's review): its pause between steps lets Node reap ended sessions (no zombie) and ends at once on a stop request (checked each second); a session whose leader has exited while its group lives on is still running (its group is signalled, never a later process: the group outlives its leader only on the same boot, and a group's id is never reused while it lives); the lock is taken by whoever wrote it last, each taker checking 200 ms later that it still holds it; a check `sh` can't start says so.

## Test plan

| Requirement | Level(s) | Tests |
|---|---|---|
| DIR-R1 | unit | settings parsing, defaults, invalid values |
| DIR-R2 | unit | gate decisions over limits, pace, missing or stale data |
| DIR-R3 | integration | loop against a stub `claude` in a scratch folder |
| DIR-R4 | unit | next-item selection (done, blocked, dependencies) |
| DIR-R5 | integration | roadmap refill with a stub; keep going yes and no |
| DIR-R6 | unit | overlap of code areas |
| DIR-R7 | review | the unattended skills read against the director rules |
| DIR-R8 | integration | review document present on a finished branch; no push when checks fail |
| DIR-R9 | unit | the roadmap goes on past the limit; no new item invented at the limit |
| DIR-R10 | integration | `main` merged at task start, never rebased |
| DIR-R11 | integration | each failure kind (killed, time limit, ended undone) retried, then blocked after two attempts; a quota stop waits without counting |
| DIR-R12 | integration | settings and stop request written from outside, committed in the folder |
| DIR-R13 | unit | status file content |
| DIR-R14 | unit | a blocked item doesn't block the next one |
| DIR-R15 | unit, integration | a stop item as next item starts nothing; the running task finishes; removing it resumes |

## Closing
