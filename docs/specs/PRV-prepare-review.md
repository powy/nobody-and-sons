# PRV: Prepare review on demand

Scope: review
Status: slices in progress (approved 2026-12-11: every default taken by the user, PRV-Q1 to Q6; S1 to S4 merged)

## Goal

The user prepares a review whenever they choose, with one command or one button: the factory brings every VM's finished work back to the host now, then writes the review report from that fresh copy. No fixed meeting, no waiting for the next hourly copy (user, 2026-12-09: "'Prepare review' runs on demand", REV-D4).

This spec is a short one of its own rather than new lines in [REV](REV-continuous-review.md): the REV text that records the user's answers of 2026-12-09 (REV-D4, REV-R5's turns over the roadmap, ADR-0016 accepted, REV-S5) is on PR #192, not yet on `main`. Editing REV here would conflict with it (PRV-D1).

## What already exists, and what this feature changes

| Piece | Where | What it does already | What PRV changes |
|---|---|---|---|
| `nbs review prepare <project>` | REV-S5, merged (#215) | Writes the report from the **last** hourly copy (PRM-R6, R7) and prints its age; `nbs review push` runs the pushes it prepared | Brings the work back first (PRV-R2), and without a project prepares every declared project (PRV-R3) |
| The job after each hourly copy | `nbs review prepare --new` from the user timer `nbs-meeting.timer` (PRM-D7, D19) | Prepares a report when the copy brought a checks record not yet covered | Nothing (PRV-Q1: kept) |
| The hourly pass on demand | LOGS-S3a (LOGS-D6), merged (#200) | `nbs stop` and `nbs project remove` start `nbs-hourly.service` and wait for it: the same engine, config and lock as the timer; refused for a project the installed engine doesn't declare or while the timer is held; `sudo -n` without a terminal | Called by `nbs review prepare` too (PRV-R2, PRV-D2) |
| The report | PRM-R7, REV-R4, R7 (REV-S2 on `feat/review-report`) | Ready branches, the review documents and their order, what waits for the user | Nothing in its content, except a first line when the copy was not refreshed (PRV-D5) and the disk warnings (HRLY-D12); PRV adds a summary on the terminal (PRV-R6) |
| The interface | UI spec, UI-R4 | Buttons that run `nbs` commands, a dry run first (UI-S3), one run at a time (UI-R9) | A "prepare review" button, without the dry run first (PRV-R7, PRV-D10) |

## Non-goals

- The report's content (REV-R4, R7, PRM-R7) and the review documents (REV-R2, DIR-R8): unchanged, except the lines before the report's heading: a copy not refreshed (PRV-D5), the disk warnings (HRLY-D12).
- Pushing anything: the pushes stay `nbs review push`, run by the user (PRM-D4, D8).
- Verifying a branch's checks on the host: a branch stays "claimed ready, unverified" (PRM-R6); CI and the PR queue verify.
- Stopping, pausing or slowing the director during a review (REV-R4, ADR-0016).
- A notification when something is ready.

## Requirements

- PRV-R1: **One trigger, two places.** The user prepares a review with `nbs review prepare [<project>] [--no-copy] [--dry-run]` in a terminal, or with the "prepare review" button of the interface, which runs the same command (UI-D1). `nbs meeting prepare` keeps working as its old name (REV-S5).
- PRV-R2: **The work comes back first.** Unless `--no-copy` is given, the command first starts the hourly pass on demand, through LOGS-D6's manual trigger (start `nbs-hourly.service` and wait for it), and prepares only after the pass has ended. The pass copies every declared project, so one start serves them all. When the start is refused (not declared in the installed engine, the timer held, no password without a terminal) or the pass fails, the command says so, then prepares from the last copy and prints that copy's age (PRV-Q3). It never runs a second copy mechanism (PRV-D2).
- PRV-R3: **Every project, or the one named.** Without a project, the command prepares every project of the host's config, one report each (PRM-R7's file per project); with one, only that project, though the pass still copies all (PRV-R2).
- PRV-R4: **It never acts on the work.** The command never pushes (to the backup repo, GitHub or the mailbox), never writes into a VM (PRM-R8), never stops or holds the director, and never changes the mailbox or the user's checkout beyond what `nbs review prepare` already does (PRM-D12's staging repo, read only). Its pushes are prepared for `nbs review push`, as today.
- PRV-R5: **One prepare at a time.** A second `nbs review prepare` while one runs (by hand, the interface, or the timer's `--new`) is refused at once with the running one's start time; it never waits and never writes a half report (PRV-Q4). The hourly pass keeps its own lock (HRLY-R2; LOGS-S3a's exit 75 for a pass that met a live lock): a pass that met one is a refused start under PRV-R2.
- PRV-R6: **What it prints.** For each project, one line: the report's path, the copy's age, and the counts of ready branches, branches not ready, and entries waiting for the user's answer (REV-R7); then, if the copy was not refreshed, why. Exit status: 0 when every report was written (even from an old copy), 1 when one wasn't; a refused second run exits 75 (PRV-Q5).
- PRV-R7: **The interface button.** The home page offers "prepare review" for all projects, each project's line for that project. The click starts the real run, with no dry run first (PRV-D10). The interface's other rules hold: one run at a time (UI-R9), the run's output kept (UI's runs folder). After the run, the page links the reports it wrote.
- PRV-R8: **Dry run.** `--dry-run` says whether the pass would be started (and why not), and prints the plan of each project's report; it starts nothing and writes nothing (no report, no `prepared.json`).
- PRV-R9: **The names say review** (REV-D7, PRV-D8; by: user, 2026-12-11). The job's user units are `nbs-review.{service,timer}`: `nbs factory update` disables and removes the old `nbs-meeting` pair. The reports, `prepared.json` and the lock are in `<state>/reviews/`: `<state>/meetings/` is renamed once (refused when both exist). The report's heading is `# Review:`. The modules are `review-*`. `nbs meeting` stays REV-S5's old name for its one release, and a report headed `# Meeting:` is still served as is.

## Constraints

- Node, built-in modules only; `--dry-run`; idempotent; functional style ([ADR-0002](../adr/0002-node-built-in-modules-only.md), `docs/conventions.md`).
- The user's own account runs it; no new standing right (sudoers, polkit) without the user's decision (PRV-Q2).
- The host never writes into a VM; logs and state are pulled (PRM-R8).
- Text from the VM stays untrusted in the report and on the terminal (REV-R8).

## Open questions

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| PRV-Q1 | Does the timer job after each hourly copy (`prepare --new`, PRM-D7, D19) stay, now that review is prepared on demand? | **Kept**: it only writes a report when a new checks record arrived, so a report is ready before the user asks; on demand adds a trigger, it replaces nothing | The user wanted on demand *instead of* the timer: one more report per finished task than wanted; removing it is one slice (`nbs factory update` removes the units) | **Kept** (by: user, 2026-12-11): the timer job stays | Removing a working job is the less reversible side; the cautious default keeps it (default taken by the user) |
| PRV-Q2 | Starting the pass needs root (`systemctl start nbs-hourly.service`): from the interface, without a terminal, `sudo -n` fails unless sudo's ticket is fresh. Add a sudoers rule for that one start? | **No rule**: the terminal asks the password; the button prepares from the last copy and says why the copy wasn't refreshed (PRV-R2) | The button never refreshes the copy in practice | **No rule** (by: user, 2026-12-11), also for the interface's stop: without a fresh sudo ticket it reports the logs not copied | A standing right over a root service is a contract and security choice (LOGS-S3a rejected it for the same reason) (default taken by the user) |
| PRV-Q3 | When the copy can't be refreshed, prepare from the last copy, or stop? | **Prepare from the last copy and say its age and why** | The user reads a report they think is fresh: mitigated by the age and the reason on the first line | **Prepare from the last copy** (by: user, 2026-12-11), its age and why on the first line | A report with its age is more useful than none; nothing is pushed either way (default taken by the user) |
| PRV-Q4 | A second prepare while one runs: refuse, or wait for it? | **Refuse at once**, with the running one's start time | The user runs it again by hand a minute later | **Refuse at once** (by: user, 2026-12-11), with the running one's start | A wait from the interface would hold its one-run slot (UI-R9); never a half report (default taken by the user) |
| PRV-Q5 | Exit status when the copy failed but every report was written from the old copy? | **0**, with the reason printed (PRV-R6) | A script reads 0 as "fresh" | **0** (by: user, 2026-12-11), with the reason printed | The reports were written; the timer's `--new` keeps its own status (default taken by the user) |
| PRV-Q6 | Does "prepare review" with no project also cover a project whose VM is shut off? | **Yes**: its report comes from the last copy (the pass notes a VM not running, HRLY-D9) | One report per idle project the user doesn't need | **Yes** (by: user, 2026-12-11): a project whose VM is off is included | One command for the whole review; the report already says the copy's age (default taken by the user) |

## Decisions

- PRV-D1 (by: agent, 2026-12-10): a short spec of its own, referencing REV, rather than new lines in REV. Why: REV's text with the user's answers of 2026-12-09 is on PR #192, not on `main`; editing REV here conflicts with it. Alternative: fold PRV into REV after #192 merges (PRV-R1 to R8 become REV requirements). ADR: none.
- PRV-D2 (by: agent, 2026-12-10): the work comes back through LOGS-D6's manual trigger, the hourly pass started on demand and waited for; never a copy of its own. Why: one mechanism, two triggers is the user's answer for the logs (LOGS-D6); the same engine, config, lock and rules. Alternative: `ops/hourly.mjs --project <p>` as `factory` through sudo, rejected by LOGS-S3a. ADR: none.
- PRV-D3 (by: agent, 2026-12-10): no new command: on demand is `nbs review prepare` (REV-S5) with a copy first, `--no-copy` for today's behaviour. Why: the user already knows the command; one name per action. Alternative: `nbs review now`. ADR: none.
- PRV-D4 (by: agent, 2026-12-10): the timer's `--new` run never starts the pass (it runs right after one, PRM-D7); only a run without `--new` does. Why: the timer fires 20 minutes past the hour, after the hourly pass; a second pass would copy nothing new. ADR: none.
- PRV-D6 (by: agent, the director, 2026-12-10, PRV-S2; confirmed by the user, 2026-12-11, with one change: the review timer's service unit gets `SuccessExitStatus=75`, so the timer's run refused while a prepare by hand holds the lock no longer marks the unit failed): the lock is `<state>/reviews/.prepare.lock` (`meetings/` before PRV-S4) (the user's state folder, beside the reports), the pool's one-file lock scheme (`takeLock`: never waits, a dead run's lock replaced). Real runs take it, the timer's `--new` run included; a dry run doesn't, and is never refused: it writes nothing, so it can't make a half report, and says the real run would be refused (exit 75). Why: PRV-R5 guards the reports and `prepared.json`, which only a real run writes; the interface runs a dry run first (UI-S3) and must show why its real run would stop. (Since PRV-D10 the interface's prepare has no dry run; the rule serves `--dry-run` in a terminal.) Alternative: refuse the dry run too (exit 75). ADR: none.
- PRV-D7 (by: agent, the director, 2026-12-10, PRV-S3; the folder listing confirmed by the user, 2026-12-11; the plain-text display replaced: the interface renders a report from Markdown to HTML, raw HTML in it shown as text, ADR-0024; to build): the reports a real run from the interface wrote are found by listing the reports folder of each declared project for prepare reports (not `-push` ones) written since the run started, linked whatever its exit status except 75 (refused: what another prepare writes meanwhile is not its own). A report opens at `/reports/<project>/<report>`, a GET that only reads, served as plain text. Why: the folder is the record nbs keeps (PRM-R7); parsing the output would tie the page to its wording; plain text means nothing in a report runs in the page (UI-R12). Limits (review of PRV-S3): counted from the start of the run's second (a filesystem keeping whole seconds); a prepare run by the timer or in a terminal that ends in the instant between the page's start and its own lock has its report linked too; the links are on the page, not in the run file. A report that can't be read answers 500 with the reason. Alternative: parse the `report:` lines of the output; serve reports rendered as HTML. ADR: none.
- PRV-D5 (by: agent, the director, 2026-12-10, PRV-S1; confirmed by the user, 2026-12-11, with one addition: when the copy was not refreshed, the report file's first line says so too, `Copy not refreshed: <why>, <age> old.`, so a report opened later shows its data may be stale): PRV-Q3's "its age and why on the first line" is the project's summary line on the terminal (PRV-R6): `<project>: <report>; copy <age>, not refreshed (<why>); <n> ready, <n> not ready, <n> waiting for your answer`; the rest of the report file is unchanged. When the copy's time isn't known, the report's line ends with `age unknown.`; the report of `nbs review push`, which never tries to refresh the copy, has no such line (both by: agent, the director, 2026-12-25; to confirm). `--no-copy` is a reason like any other ("not refreshed (--no-copy)"), and wins over a refused start; `--no-copy` with `--new` is refused (PRV-D4: that run never copies). Why: one line holds the age and the reason together; the Non-goals keep the rest of the report's content as it is. Alternative: a first line in the report file itself ("Copy not refreshed: <why>"), one more line in `reportText`: taken too, beside the terminal's line (the addition of 2026-12-11). ADR: none.
- PRV-D8 (by: user, 2026-12-11, REV-D7's names, proposed by the director): units `nbs-review.{service,timer}`, `nbs factory update` disabling and removing the old `nbs-meeting` pair; `<state>/reviews/`, moved once by `move-user-state`'s rename (refused when both exist); the heading `# Review:`, readers accepting both for one release; `prepared.json` keeps its name; the modules renamed `review-*` (and `ops/meeting-timer.mjs`) in the same slice; `nbs meeting` stays as REV-S5's alias for its one release. Why: one change moves the installed names once, before TS-S3 converts the area (renaming twice would conflict). ADR: none.
- PRV-D9 (by: agent, the director, 2026-12-10, PRV-S4; to confirm): the rename of `<state>/meetings/` is one planner (`user-state-move.ts`), run by `move-user-state` and by `nbs factory update`'s `review-timer` step after it stops the old timer and before it enables the new one; both folders there: refused, nothing changed (the old timer kept), the user merges them by hand. `move-user-state` renames `<state>/meetings/` only when the old layout's folder was moved there (recorded, gone, or matching it); otherwise it stops naming both (LAY-D9: never guessed). When not yet recorded, the proven move is recorded under its new target (`<state>/reviews`), so a rerun finds it "already moved". A dry run under `<state>/meetings/` exits 0 and says the real run would be refused (PRV-D6's rule). While `<state>/meetings/` exists, a real `nbs review prepare` or `nbs review push` (the interface's and the timer's too: each writes into the reports' folder) is refused before writing anything, saying to run `nbs factory update`. Review of PRV-S4: the rename is refused while the old `nbs-meeting.service` runs or a live prepare holds `<state>/meetings/.prepare.lock` (either would make the old folder again), when the old folder can't be read, and when `<state>/meetings` is on another filesystem (a rename only, never a copy); the old service's failed mark is cleared whenever the old pair is retired (a job left running when nothing needs renaming is said, with how to clear its mark); a oneshot service runs as `activating`, which counts as running; after the rename, a running `nbs ui` is told to restart (it reads the folder when it starts). Why: a host already on the split layout never runs `move-user-state` again, and a prepare run before the rename would create `reviews/` and make the rename refused for good. No code reads a report's heading (the interface serves it as plain text, PRV-D7), so "readers accept both" changes no reader. Alternative: `move-user-state` alone, run by hand with `--from`; a prepare that renames the folder itself. ADR: none.
- PRV-D10 (by: user, 2026-12-11): the interface's "prepare review" runs for real on the first click, with no dry run first; PRV-R7's "a dry run first" and UI-R7's rule no longer apply to it. Like every real run, it ends the real runs other pages still offer (UI-R7; by: agent, 2026-12-27, to confirm). Reloading its page and accepting the browser's prompt to send the form again prepares again: the new report leaves out the suggestions, corrections and resolutions the first one listed, and the first report stays on disk, named in its run file (accepted; by: agent, 2026-12-27, to confirm). The dry-run-first rule stays for the buttons that change things (`start`, `stop`, `prune`, the updates). The real run from the page, with its output streamed (PRV-S3), is confirmed. Why: a prepare only copies the logs and writes reports; the real run already says why a copy wasn't refreshed (PRV-D5), so a dry run first adds a click for nothing. ADR: none.
- PRV-D11 (by: user, 2026-12-11; done in PRV-S4, #229): `prepareMeetings` (meeting-io), no longer called by `nbs` since PRV-S2, is removed with its two integration tests. Why: dead code. ADR: none.

## Rejected alternatives

- The interface's button calling the report's functions in-process: rejected by UI-D1 (one behaviour for terminal and page).
- A prepare that pushes ready branches itself: rejected by PRM-D4 (no unattended push under the user's account) and PRM-D8.
- A prepare that waits for the director to finish its current task: rejected by ADR-0016 and REV-R4 (the work never stops for review).

## Slices

Feature flag: none (each slice is a command option or a button that runs it).

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| PRV-S1 | `nbs review prepare <project>` starts the hourly pass first and waits for it, `--no-copy`, the fallback to the last copy, the summary line, the dry run | PRV-R1, R2, R4, R6, R8 | Usable alone; builds on REV-S5 (#215) and LOGS-S3a (#200), both merged | #226 | none | merged |
| PRV-S2 | Without a project: every declared project, one pass for all; one prepare at a time (the lock, refused at once) | PRV-R3, R5 | Usable alone, after S1 | #227 | none | merged |
| PRV-S3 | The interface's "prepare review" button (home page and each project), dry run first, links to the reports | PRV-R7 | Usable alone, after S2 | #228 | none | merged |
| PRV-S4 | The "meeting" names become "review": units, state folder (moved once), heading, modules (REV-D7, PRV-D8) | PRV-R9 | Usable alone; `nbs factory update` moves an installed host | #229 | [S4](../reports/PRV/S4_2026-12-10-2324Z_prv-s4-review-rename.md) | merged |

### Slicing rationale

S1 is the whole on-demand path for one project, built on the two pieces already written (REV-S5's command, LOGS-S3a's pass on demand), so it waits for their merge rather than stacking on two unmerged branches. S2 widens it to every project and adds the lock, the one new piece of state. S3 is the button, which only runs the command S2 made safe to run twice. If the user answers PRV-Q1 "remove the timer", a fourth slice removes `nbs-meeting.timer` through `nbs factory update`.

## Contracts

- `nbs review prepare [<project>] [--no-copy] [--dry-run]` (S1, S2): new flag `--no-copy`; a project becomes optional without `--new` (S2); exit status 75 for a refused second run (S2).
- The lock file of S2, in the user's state folder beside the reports: `<state>/reviews/.prepare.lock` (PRV-D6; `meetings/` before PRV-S4).
- The report's format (PRM-R7): before the heading, one line and a blank one when the copy was not refreshed (PRV-D5), then one line and a blank one for each disk warning (HRLY-D12); otherwise unchanged.
- Unchanged: `prepared.json`'s name and content (PRM-D19).
- PRV-S4 (PRV-R9): the units `nbs-review.{service,timer}` (were `nbs-meeting`), the step `review-timer` (was `meeting-timer`, `ops/review-timer.mjs`), the folder `<state>/reviews/` (was `meetings/`: `userStatePaths(...).reviews`), the heading `# Review:`.

## Test plan

| Requirement | Level(s) | Tests |
|---|---|---|
| PRV-R1 | unit (parse: the flags, the old name) | |
| PRV-R2 | unit (plan: pass started or not, each refusal and the fallback with its reason); integration (stub `systemctl`/`sudo`: a refused start, `--no-copy`; the installed engine's path is fixed, so "started and waited for" and "failed" are the test host's row) | |
| PRV-R3 | unit (every declared project, one start) | |
| PRV-R4 | unit (no push or VM write in the plan); integration (the mailbox and the staging repo unchanged) | |
| PRV-R5 | integration (a second run refused at once, exit 75, no report written) | |
| PRV-R6 | unit (summary text, exit status) | |
| PRV-D5 (the report's first line) | unit (the line, the rest unchanged); integration (`--no-copy`, each project's refusal, none on `--new`); test host (a pass that can't start) | |
| PRV-R7 | unit (the page's buttons); integration (one click runs the command for real, against a stub `nbs`; the other buttons keep their dry run first) | |
| PRV-R8 | unit and integration (dry run starts nothing, writes nothing) | |
| PRV-R9 | unit (units, the old pair's removal, the folder's rename and its refusals, the heading, the step); integration (prepare refused while `meetings/` exists; an old-heading report served); test host (`review-timer` on a migrated host: the old pair removed, the folder renamed, refused while both exist) | |
| PRV-R2 on a host | test host (the pass started on demand on the test VM, then the report from that copy) | |

## Closing
