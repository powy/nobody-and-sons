# REV: Continuous review

Scope: review
Status: approved (S0 merged; REV-Q7 to Q10 answered by the user, 2026-12-09)

## Goal

Review happens whenever the user chooses, with no fixed meeting time (`docs/todo.md`, "Continuous review", 2026-12-08). Every branch waiting for review has its review document ready on the host, the review report is always one command away, and what the fixed meetings also carried keeps working without them: a limit on unreviewed work, a spec that blocks only its own slices, and one list of what waits for the user's answer.

The decision itself is [ADR-0016](../adr/0016-continuous-review.md) (accepted); how the director moves between items is [ADR-0022](../adr/0022-turns-over-the-roadmap.md) (accepted), which supersedes the limit on unreviewed work first proposed, [ADR-0021](../adr/0021-unreviewed-work-bounded-per-stack.md). This spec is how both are built on the pieces that already exist.

## What already exists, and what this feature changes

| Piece | Where | What it does already | What REV changes |
|---|---|---|---|
| ADR-0016 | `main`, proposed | No fixed meeting time; review document per task; spec blocks only its slices; suggestions wait for the next review | Nothing (never rewritten); its acceptance is parked (REV-Q7) |
| ADR-0012 | `main`, accepted | Meeting times as a setting, default 9:00 and 18:00 | Superseded once ADR-0016 is accepted. It was never built: no config key, no script reads meeting times |
| DIR spec | `main` (spec approved); slices S1 to S6 done on the `feat/director-*` chain, up to `feat/director-concurrent-tasks`, unmerged | DIR-R8 review document on each branch (DIR-D18: `docs/reports/<stamp>_<id>.md`, five headings); DIR-R9 unreviewed limit (20 branches) on invented items only; DIR-D7 the roadmap never stopped by unreviewed branches; DIR-R14 a waiting spec blocks only its slices; DIR-R5 `suggestions.md`; DIR-R4 an item waits until its `after` items are merged | REV-S1: at each push, the loop also copies the review document into its folder and writes PRM's checks record. REV-S3: DIR-R4's `after` rule allows bounded stacking; new setting (parked, REV-Q8) |
| PRM spec | `main` (older draft); newer version and code on `feat/prm-meeting` (PRM-S4) and `feat/meeting-timer` (PRM-S5), unmerged | PRM-R5 checks records `checks/<branch>.json`, written by the tmux director's skill; PRM-R6 `nbs meeting prepare` by hand or after each hourly copy that brings a new record (PRM-D6, D7, D19), `nbs meeting push` by the user; PRM-R7 report from the hourly copy, with `progress.md`'s "Blocked" and "To confirm" | REV-S1 makes the loop write the records the job waits for. REV-S2 adds to the report each branch's review document and base, and the list to settle from the loop's files. Command names unchanged (REV-Q9) |
| HRLY spec | `main`, S1 merged | HRLY-R4 `index/to-review.md`: mailbox branches ahead of `main`, with the reports they add | Nothing (REV-Q10) |
| CMD spec | branches of the `nbs` stack | CMD-R13 `nbs director stop --at`: a stop the user schedules; CMD-R5's `meeting-timer` step | Nothing: a scheduled stop is the user's choice, not a meeting time |

Two gaps found between these branches, closed by REV-S1 and REV-S2:
- the loop director (DIR-S2a onwards) writes no checks record, and the meeting job acts only on a new record (PRM-D19): with the loop, the job never fires by itself;
- the loop writes no `progress.md`, which PRM-R7 reads for "Blocked" and "To confirm": with the loop, the report's list of questions is empty.

## Non-goals

- How the user's answers reach the director: still edits of `goals.md`, `roadmap.md` and `settings.json` over SSH (DIR-R12); the two-way channel is its own todo item.
- The review interface (ADR-0011, UI spec): it will read the same files.
- Notifications to the user when something is ready.
- The PR queue, and merging on GitHub (always the user's act).
- The proposal rule against a director that invents its own goals ("Review later" in `docs/todo.md`): unchanged; DIR-R5 already keeps invented ideas in the suggestions.

## Requirements

- REV-R1: **No fixed meeting time.** Nothing in the factory schedules or holds work at a time of day for review: no setting of meeting times, no director rule tied to a meeting, no job at a meeting hour. The hourly copy and the job after it (PRM-D7) run on their own period, which is not a review time. The documents that still carry the meeting rule change with ADR-0016's acceptance (REV-S4, parked: REV-Q7).
- REV-R2: **A review document ready on the host for every branch.** When the loop pushes a task's branch to the mailbox (DIR-R8), it also copies that branch's review document to `~/director/<project>/reviews/<id>.md` and records in the task's state file the pushed tip and the branch's base (`main`, or the branch it is stacked on, REV-R5). The hourly copy brings both to the host with the rest of the director's folder; the host never reads the mailbox for them (PRM-D10).
- REV-R3: **The review job runs after each finished task.** When the loop pushes a branch, it writes PRM-R5's checks record for the pushed tip. The loop pushes only after its check command passed, or with no check command set (DIR-R8, DIR-D13), so the record is `result: pass` with `kind` that command's name, or `kind: none` when the project sets no check command; a failed check pushes nothing and writes no record. The job of PRM-S5 then prepares the review after the next hourly copy. A `none` record counts as "no checks run": the report says so and never calls the branch ready (PRM-R6 pushes only ready branches).
- REV-R4: **The user starts a review whenever they choose.** `nbs meeting prepare <project>` by hand (PRM-R6) writes the current report from the last copy and prints its age. For each branch waiting for review, the report gives its review document (its path in the copy, and its "Review time" line), its base, its checks, and the order to review in: bases before the branches stacked on them, then oldest first. The director goes on during a review; nothing in the VM stops or waits for it.
- REV-R5: **Turns over the roadmap** (ADR-0022, REV-Q8, by: user, 2026-12-09). The director works on one item at a time (no parallel features) and takes turns over the roadmap's items in their order:
  - **A turn:** up to `slicesPerTurn` tasks of one item (a project setting, a whole number from 1, default 4; 1 alternates after every task), each stacked on the item's previous unmerged task, or from `main` when nothing of the item is unmerged. Then the next item in the roadmap takes its turn.
  - **Looping:** after the last item, the first one again; its next task stacks on what of it is still unmerged. The count is per turn: there is no maximum depth of a stack.
  - **Skipped for a turn:** an item that needs (`after`) an item higher in the list that isn't merged yet, an item whose spec waits for approval (REV-R6), an item that is done or blocked.
  - **When every other item is skipped,** the current item goes on past `slicesPerTurn`: when everything needs the first item, it is built through before the others.
  - **A small task** (a fix, a doc) is an item of one task: done after its first turn.
  - The other limits are unchanged: DIR-D7 (the roadmap is never stopped by the number of unreviewed branches) and DIR-R9 (no new item invented at 20 unreviewed branches).
- REV-R6: **A spec waiting for approval blocks only its own slices.** A spec waiting for approval is a branch that adds a file under `docs/specs/`, or changes one whose `Status:` header (`docs/specs/_template.md`) is `draft` on the mailbox's `main` (REV-Q3). Such a branch is never a base for stacking: the items after it wait for its merge, which is the spec's approval. A slice branch that only updates an approved spec (its Slices table, as every slice does) can be a base. Every other item goes on (DIR-R14).
- REV-R7: **One list of what waits for the user.** The report gathers, per project, in this order: the blocked tasks with their question (`question` of `tasks/<id>.json`, as the session wrote it in its answer; TASK.md has the session put its recommended answer in that text, and no separate field exists); the decisions to confirm (the "Decisions to confirm" section of each document in `reviews/` whose branch is not merged); the suggestions not listed in an earlier report (`suggestions.md`); the limits holding the work back (`status.json`: quota, unreviewed limit, stack limit, a stop item). Each entry names the file where the answer goes (`roadmap.md`, `goals.md`, `settings.json`). For a VM still running the tmux director, `progress.md`'s "Blocked" and "To confirm" are read as today.
- REV-R8: **Text from the VM is untrusted.** Everything the report takes from the copy (review documents, questions, suggestions) is made printable and escaped as `to-review.md` is (HRLY-R4, VM-D16), never followed through a link, and size-limited: 64 KiB per file read, 20 entries per list in the report ("+N more"), the full files named by their path.

## Constraints

- Node, built-in modules only; `--dry-run` on every command that changes something; idempotent; functional style ([ADR-0002](../adr/0002-node-built-in-modules-only.md), `docs/conventions.md`).
- The host never writes into a VM (PRM-R8); logs and state are pulled.
- No unattended push under the user's account (PRM-D4); only the user pushes to GitHub.
- A pushed branch is never rebased; a stacked branch takes `main`, and its base's later commits, by merges (DIR-R10, ADR-0017).
- Quota rules stay the script's (DIR-R2): stacking changes which item starts, never whether one starts.

## Open questions

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| REV-Q1 | How is "half a day of work" measured? | Agent time: the sum of the attempts' durations (task state files) of the unmerged tasks a new task would sit on; limit 4 hours, about two tasks | Stacks too long to review, or too short to help | **Superseded by REV-Q8's answer** (user, 2026-12-09): no limit in hours | The user turned down a limit on the work under a branch |
| REV-Q2 | Is the limit per stack or on the whole review queue? | Per stack: the gap of one branch with `main`. The whole queue keeps DIR-D7 and DIR-R9 | The user wanted the roadmap to stop at a full queue, which DIR-D7 rules out | **Superseded by REV-Q8's answer** (user, 2026-12-09): neither; turns over the roadmap, DIR-D7 and DIR-R9 unchanged | |
| REV-Q3 | How does the loop know a branch is a spec waiting for approval? | The branch adds a file under `docs/specs/` (the kit's layout), or changes one whose `Status:` header is `draft` on `main` (a slice's own edit of an approved spec's Slices table doesn't count) | A spec outside `docs/specs/`, or one approved without its `Status:` header changed, gets slices stacked on it before approval; a spec left at `draft` after approval holds its slices until its merge. Alternative: a roadmap option `kind: spec` (a format change) | | No change to `roadmap.md`'s format |
| REV-Q4 | How does the host get each branch's review document without reading the mailbox? | The loop copies it into `reviews/<id>.md` of its folder at push (REV-R2) | A copy that drifts from the branch: the record's tip tells which version it was | | No new host contract; the job reads only the copy (PRM-D10) |
| REV-Q5 | What does a checks record say when the project sets no check command? | `kind: none`, shown as "no checks run", never ready | Branches never reach the backup repo's draft PRs until a check command is set | | Ready must mean that checks ran |
| REV-Q6 | What happens to branches stacked on a base the user rejects? | Nothing automatic: the user marks the base item blocked or removes it in `roadmap.md`; the items after it wait; the report lists the branches stacked on an unmerged base | Stacked work left waiting until the user acts | | The design already puts them back in question; no automatic deletion |
| REV-Q7 | Accept ADR-0016, supersede ADR-0012, and change `design.md`'s meeting rules ("Goal", "The director", "Slices", "Rhythm and quota") and the glossary's "Meeting"? | **Parked for the user.** Recommended: accept; "meeting" becomes "review" in those texts; ADR-0012's status becomes "superseded by ADR-0016" | Docs keep describing meetings at 9:00 and 18:00 that nothing runs | **Accepted** (by: user, 2026-12-09) | The per-task documents, the waiting list, the questions' list and `nbs pr` need no fixed time. What the meetings did that is still needed is refreshing the waiting branches against `main`: a "prepare review on demand" job, a `docs/todo.md` item (REV-D4) |
| REV-Q8 | Accept ADR-0021 (bounded stacking) and the director's new setting `stackLimitHours` (a whole number from 0, default 4; a contract of the director's settings, DIR-R1)? | **Parked for the user.** Recommended: accept, default 4 | With no stacking, a feature moves one slice per merge; with a larger default, longer stacks to review | **No hours limit: turns over the roadmap** (by: user, 2026-12-09; REV-R5, REV-D5): `slicesPerTurn` (default 4, per project), the count per turn, an item needing a higher one skipped; ADR-0021 superseded by ADR-0022 (accepted), `stackLimitHours` dropped | The user: a limit in hours is not the right tool; alternating items of similar priority keeps stacks shorter; parallel features cost too much |
| REV-Q9 | Rename `nbs meeting prepare|push` (public commands, CMD-R5's `meeting-timer` step, `nbs-meeting.timer`) to `review`? | **Parked for the user.** Recommended: no, keep the names until the review interface (ADR-0011) replaces them | A word that no longer matches the practice | **Rename to `review`** (by: user, 2026-12-09) | No meetings any more (REV-Q7): the commands follow the practice |
| REV-Q10 | Add each branch's base and review time to `index/to-review.md` (HRLY-D2's format)? | **Parked for the user.** Recommended: no; the review report carries them (REV-R4) | Two lists of branches with different detail | **No change** (by: user, 2026-12-09, with the run's other items to confirm) | The review report carries them; each review document also says where its branch sits in its stack (REV-D5) |

## Decisions

- REV-D1 (by: agent, 2026-12-08, to confirm): ADR-0016 is not rewritten nor duplicated: it already holds the decision of the todo item; only the limit on unreviewed work, which it doesn't cover, gets its own ADR (ADR-0021). Why: an ADR merged on `main` is never rewritten; one decision, one record. ADR: ADR-0016, ADR-0021
- REV-D2 (by: agent, 2026-12-08; **superseded by REV-D5**, user, 2026-12-09): "stops stacking and turns to independent work when the queue is full" is read as a limit per stack that allows bounded stacking, since the director as built never stacks. Why: the todo item speaks of stacking that stops at a limit, and `design.md` ("Slices") already has the feature agent chain its slices, each starting from the previous one; a limit per stack keeps DIR-D7 (the roadmap goes on). Alternative: no stacking at all (the director today), equally consistent with DIR-D7 and needing no limit; its cost is pace, one slice per merge. ADR: ADR-0021
- REV-D3 (by: agent, 2026-12-08, to confirm): the loop, not the host, closes the two gaps with PRM (checks records, the questions' list), with files in its own folder. Why: the host's job reads only the copy (PRM-D10), and no host contract changes. ADR: none
- REV-D4 (by: user, 2026-12-09, REV-Q7): no fixed meeting. Its preparation is replaced by a job run on demand, "prepare review": for each waiting branch, merge the current `main`, resolve conflicts (the director, in the VM), run the checks, rebuild the list; triggered by the user when they sit down to review, and after each merge. Why: a waiting branch goes stale while `main` moves (on 2026-12-09 about fifteen PRs needed conflicts resolved or checks started by hand); a meeting was the moment to refresh them all. A feature of its own, spec first: a `docs/todo.md` item. ADR: ADR-0016
- REV-D5 (by: user, 2026-12-09, REV-Q8): turns over the roadmap (REV-R5), with two additions: a small task is an item of one task, and each review document says where its branch sits in its stack and on which base (`3 of 6 on feat/x, base feat/x-s2`), so the user reviews from the bottom and the prepare-review job knows the order. Why: the user rejects a limit in hours; items of similar priority alternate, which keeps stacks shorter; one task at a time, since parallel features cost too much. The count is per turn, so a stack has no maximum depth: the prepare-review job (REV-D4) keeps long stacks mergeable. Rejected: counting a feature's unmerged tasks rather than each turn's (a limit again). ADR: ADR-0022 (supersedes ADR-0021)
- REV-D6 (by: user, 2026-12-10, REV-S3): "the tasks of one item" (REV-R5) are one feature's slices: a roadmap item plus the items chained after it by `after`, up to `slicesPerTurn`, stacked each on the previous one's branch; then the next independent item takes its turn. A small task stays an item of one task. No change to the roadmap's format. Why (proposed by the director, to confirm): `roadmap.md` already lists a feature's slices as items chained by `after` (TASK.md), so a turn follows that chain and nothing new has to be written or parsed. Rejected: items with sub-lines (a roadmap format change).
- REV-D7 (by: user, 2026-12-10, REV-S5): the internal names that still say "meeting" (the `nbs-meeting` units, the `meetings/` folder, `prepared.json`, the config keys, the `# Meeting:` heading) stay as they are after REV-S5; they are renamed in one go within PRV (prepare review on demand). Why (proposed by the director, to confirm): renaming them touches installed units and files on the host; one change with PRV, which replaces the timer anyway, moves them once.
- REV-D8 (by: agent, 2026-12-10, from S3, to confirm): `slicesPerTurn` lives in the director's `settings.json` (DIR-R1), per project like the other keys of the loop; the host file's project entry stays the host's. Why: only the loop in the VM reads it, and settings.json is already per project and validated (DIR-D9). Rejected: the host file (the loop would read a host contract).
- REV-D9 (by: agent, 2026-12-10, from S3, to confirm): an item with several `after` items joins the chain of the last of them in roadmap order and stacks on it; the others must be merged before it starts. A chained item starts once the task it stacks on is done (never while it runs, waits or is blocked). Why: the parent is then the latest dependency, whatever order the `after` line names them in. Rejected: the last of the `after` list (depends on how it is written).
- REV-D10 (by: agent, 2026-12-10, from S3, to confirm): the current turn is read from the task state files, no new file: the chain of the task first started last, and how many tasks of it were first started in a row. A retry is not a new task: a task started in the turn goes on past the count. With `maxConcurrentTasks` above 1 (DIR-R6) the same count holds, and a chain runs one task at a time. There, a retry whose turn was taken by a task of another chain finishing first waits for its chain's next turn instead of coming back at once. Why: the state files already hold each first start; a turn file could drift from them.
- REV-D11 (by: agent, 2026-12-10, from S3, to confirm): the stack line is `Stack: <n> of <m> on <first branch of the item>, base <base>`, counting the item's merged tasks too (the base changes on a merge, not the place). In an item whose slices branch (two after the same one), the place is the roadmap's order within the item, and the base names the real parent. The loop writes it into the review copy, after its title, and tells the session in its prompt. Why: only the loop knows the stack, and the copy is rewritten at each push. Rejected: the session alone writing it (it could drift).

## Rejected alternatives

- The hourly pass reading each branch's review document from the mailbox into `index/`: rejected by default (REV-Q10), a contract change, and PRM-D10 already chose the copy.
- A review command that stops the director while the user reviews: rejected, the review needs only the copy, and stopping the work is what ADR-0016 removes.
- Keeping `progress.md` as the only source of the questions: rejected, the loop director doesn't write it.

## Slices

Feature flag: none. REV-S3's turns with `slicesPerTurn` at 1 are the closest to today's behaviour (one task per item, then the next).

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| REV-S0 | This spec and ADR-0021 (proposed) | none (docs) | docs only | #169 | none | merged |
| REV-S1 | At each push, the loop copies the review document to `reviews/<id>.md`, records tip and base in the task state, writes the checks record | REV-R2, R3 | additive files in the director's folder. What starts happening unattended: after each hourly copy that brings a new record, the `nbs-meeting.timer` job (PRM-S5, PRM-D19) writes a report and its `prepared.json` in the user's state folder; it pushes nothing, to GitHub or the backup repo, and opens no draft PR: PRM-R6, "It never pushes", and PRM-D4, "no unattended push under the user's account. The meeting job prepares (the ready branches, the backup, the report); the user pushes". The pushes and draft PRs run only when the user runs `nbs meeting push` (PRM-D8) | | | todo; after DIR-S6 (`feat/director-concurrent-tasks`) and PRM-S5 (`feat/meeting-timer`) are merged |
| REV-S2 | The report: each branch's review document, base, checks and review order; the list to settle from the loop's files, `progress.md` for the tmux director | REV-R4, R7, R8 | report content only; nothing pushed | | | todo; after REV-S1 |
| REV-S3 | Turns over the roadmap in the loop (`slicesPerTurn`); nothing stacks on a spec; each review document says its place in its stack | REV-R5, R6, REV-D5 | `slicesPerTurn` 1 alternates after every task | | | todo (REV-Q8 answered); after REV-S1 |
| REV-S4 | `design.md`, glossary ("Meeting" → "Review"), the director skill's meeting line (`skills/director/SKILL.md`, line 80 on `feat/director-concurrent-tasks`, 69 on `main`: "The user may stop you at any time for a meeting. Answer their questions, then resume from \"Start\" when asked."; its only mention of a meeting), `docs/todo.md`; ADR-0012's status is already set (2026-12-09) | REV-R1 | docs and one skill line | | none | todo (REV-Q7 answered) |
| REV-S5 | Rename `nbs meeting prepare|push` to `nbs review prepare|push`, with CMD-R5's `meeting-timer` step and `nbs-meeting.timer` | REV-Q9 | a public command's name: the old name says the new one, for one release | | | todo (REV-Q9 answered) |

### Slicing rationale

S1 closes the gap that keeps continuous review from working at all with the loop director: without a checks record, nothing on the host knows a task finished. It only adds files, so it is safe as soon as the director and the meeting job are merged. S2 makes the report useful on its own, reading what S1 brings. S3 changes the director's behaviour and a settings contract, so it waits for the user's answer and ships with a limit of 0 available as the off switch. S4 is documentation that follows the user's acceptance of ADR-0016; nothing in the code depends on it, since no script reads meeting times.

## Contracts

- `~/director/<project>/reviews/<id>.md`, and the task state's new fields `tip` and `base` (S1): additive; no existing reader changes. From S3 the copy is the branch's document with the loop's stack line (REV-D5) as its third line, a paragraph of its own after the title; the task state also keeps `stack` (its place, REV-D11).
- PRM-R5's checks record, written by the loop with `kind: none` allowed (S1); the format itself unchanged.
- The project setting `slicesPerTurn` (S3, REV-Q8; where it lives, the director's settings or the host file's project entry, is S3's to propose).
- The review document's line naming its place in its stack and its base (S3, REV-D5).
- `nbs meeting` commands renamed `nbs review` (S5, REV-Q9).
- Unchanged: `index/to-review.md` (REV-Q10).

## Test plan

Test names start with the requirement ID (`it("REV-R5: …")`). Unit tests: `*.test.mjs`; integration: `*.integration.mjs` against a stub `claude` and scratch repos; test host: `*.testhost.mjs` in the nbs dev VM only.

| Requirement | Level(s) | Tests |
|---|---|---|
| REV-R1 | review; unit | S4 read against ADR-0016: no meeting time left in `design.md`, the glossary, the director skill; `skills/director/lib/settings.test.mjs`: no time-of-day key accepted |
| REV-R2 | unit; integration | `skills/director/lib/review.test.mjs`: the copy's name and content from the branch's document; `skills/director/director-loop.integration.mjs`: a pushed task leaves `reviews/<id>.md` equal to the branch's document apart from the stack line (S3), `tip` and `base` in its state; a task not pushed (checks failing) leaves none |
| REV-R3 | unit; integration; test host | `skills/director/lib/checks-record.test.mjs`: record for a pass with a check command, and for no command (`kind: none`); no record when the check fails (nothing pushed); `director-loop.integration.mjs`: the record names the pushed tip; `ops/lib/meeting-new.integration.mjs`: a loop record triggers one report, a `none` record is "no checks run"; `ops/lib/review-chain.testhost.mjs`: in the host copy, a loop task finishes, the hourly copy runs, the job writes its report |
| REV-R4 | unit; integration | `ops/lib/meeting-plan.test.mjs`: review order (bases first, then oldest), the review document's path and review time; `ops/lib/meeting.integration.mjs`: a by-hand run on a scratch copy prints the copy's age |
| REV-R5 | unit; integration | `skills/director/lib/turns.test.mjs`: a turn of `slicesPerTurn` tasks then the next item; looping back stacks on the item's unmerged tasks; `slicesPerTurn` 1; an item needing an unmerged higher item, a spec waiting for approval, a done or blocked item: skipped; every other item skipped: the current one goes past N; a small task is one task; the review document's stack line (REV-D5); `director-loop.integration.mjs`: a stacked task starts from its base's tip, and the next item starts after N tasks |
| REV-R6 | unit; integration | `stack.test.mjs`: a branch adding a spec, or changing a spec at `draft` on `main`, is never a base; a slice branch that only edits the Slices table of an approved spec can be a base; `director-loop.integration.mjs`: slices wait for the spec's merge while another item runs |
| REV-R7 | unit; integration | `ops/lib/meeting-plan.test.mjs`: the list's order and sources from fixtures (blocked tasks, decisions to confirm, new suggestions, holding limits), `progress.md` for a tmux director; `meeting.integration.mjs`: suggestions already listed are not repeated |
| REV-R8 | unit | `ops/lib/meeting-plan.test.mjs`: escaping of hostile text (HTML, links, format characters), the 64 KiB and 20-entry limits, links not followed |

## Closing
