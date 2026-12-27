# BRD: The board, every branch's stage and the acts on it

Scope: board
Status: spec approved

## Goal

The user opens one page, on the host or on a paired phone, and sees every unmerged branch of every project with its stage and the one thing they can do next; then does it there: send it, fix it, answer a question, merge it, or merge a whole validated stack.

Each board shows one factory, the one whose address was opened. The user who has several switches between them (RMT-R14); only what needs the user is listed across all of them (BRD-R26).

Today the facts sit in six places: the mailbox's branches, the director's files in the VM (an hour late on the host), the checks records, the review copies, GitHub's pull requests, and what was sent. `readFacts` (`ops/lib/ui-server.mjs`) gathers a small part of them at every page load by starting processes (`observeBaseImage`, `observeDomain` and `readBareBranches` per project), and the home page (`renderHome`, `ops/lib/ui.mjs`) only lists the projects with eight commands (`ACTIONS`, `ops/lib/ui-actions.mjs`).

## Non-goals

- Reviewing code in the interface: the diff, the comments and the approval of a pull request stay on GitHub; the board links there.
- Editing a file or a report from the interface. Adding, moving or rewriting a roadmap item from a page is a later spec of its own (the roadmap's `roadmap-edit-spec`); here a page only opens a wave and leaves an item out (BRD-R27).
- Going round a project's queue: for a project that has one, the board never merges by itself. It never pushes to `main`, force-pushes or deletes a branch. Only a project with no queue is merged directly, behind its warning (BRD-R13).
- Leaving GitHub: the board reads pull requests and checks from GitHub and merges there. What it reads without GitHub (the mailbox, the state copy, a branch's changes) is kept apart in the snapshot's sources, so that another forge could be read one day; none is built.
- A chart package, a front-end framework, a build step, a single-page application.
- Several users, roles between users, or anything a VM can reach.
- The editable to-do list of ADR-0011 (BRD-Q9).
- Notifications: they read the same snapshot and have their own spec (NTF).

## Requirements

A "Correction" is where the code at `main` 611ded8, or two parts of the first draft read together, say otherwise than the requirement above it. The correction is what gets built.

- BRD-R1: Every `hourly.stateEveryMinutes` minutes (2 by default, 0 turns it off) a state-only pass of the hourly engine copies the director's folder of each running VM into the project's state copy, as `factory`, and copies nothing else: no logs, no usage figures, no backup push, no `to-review.md`. A pass that finds the hourly lock held ends 0 at once. A VM that is down or unreachable is skipped in one log line.
  - Correction, the lock: an hourly pass that finds the lock held ends with 75 (HRLY-R2), and `nbs stop`, `nbs project remove` and `nbs review prepare` read that as a copy that failed. A second unit taking the lock every few minutes would make it common. Only the state-only pass gives up at once; an hourly pass that meets one waits for it (BRD-Q15).
  - Correction, the copy's date: nothing dates the state copy itself. `copyFacts` (`ops/lib/review-io.mjs`) reads its age from the time of `usage.json`, which this pass doesn't write, so a copy two minutes old would be shown as an hour old. Each pass leaves a mark (Contracts) that keeps the time of the last copy that succeeded, project by project: a failed copy never looks fresh. The review report and `nbs pr` read it too.
  - Correction, the history: every file rewritten in the VM (status, task files, the folder's `.git/index`) has its previous copy moved to `history/` (LOGS-R2, `rewrite` in `ops/lib/log-promote-io.ts`), so each pass that finds a change would leave a folder there. The rule S1 adds: for an entry of the state copy (`state/`), when a regular file replaces a regular file, only that file's first replacement in each clock hour goes to `history/`; the later ones replace it. An entry that changes type always goes there. Everything else, raw logs first, keeps LOGS-R2, whichever kind of pass promotes it. Today the versions between two hourly copies are never seen at all, so an hour keeps what it kept, but for the versions a copy on demand brought in between (BRD-Q4).
  - Correction, "nothing else": this is about what is copied from the VM. Entries an earlier pass left staged are promoted first, whatever their module (LOGS-R5).
  - Correction, the key: the units run the installed engine with its own copy of the configuration, so a change of the key takes effect at the next `nbs factory update`.
  - Correction, the time it may take: the engine's own limit is 13 minutes (`COPY_TIME_LIMIT_MS`, `ops/lib/hourly-pass.mjs`), so one slow VM could hold the lock past the hourly pass's wait and starve the logs of every project. A state-only pass has 60 seconds in all and 20 for a VM, starting with the project tried longest ago; past them it stops the copy, says so in one line, and lets go of the lock. S1 lowers for it the engine's 30 seconds for a `virsh` call and 60 for a project's share, and gives its unit a start limit under the two minutes an hourly pass waits. The lock file also says which kind of pass holds it, and the time an hourly pass waits counts in its own limit, which stays under the unit's 15 minutes.
  - Correction, a migration: `ops/lib/migrate-plan.mjs`, `ops/move-workspace.mjs` and `docs/runbooks/move-layout.md` stop and hold the hourly timer only, so this one would write into a folder being moved. S1 has them hold, check and release both timers.
- BRD-R2: For each declared project a snapshot lists every branch of the mailbox whose tip is not in `main`, and every task running or blocked that has no branch there yet, each with: its task id and title, its place in its stack and its base, its mailbox tip and the tip the director delivered, what its checks record proves for that tip, whether a review copy exists, the work waiting or running for it in the VM, the question when it is blocked, a hold, the not-following mark, and what was sent and when. The snapshot also holds each role's status, the quota's figures, the count of roadmap items not started with the stop line, and for each source its time and age, or why it is missing. A missing source never makes the snapshot fail.
  - Correction, "not in `main`": ref files alone don't tell what a commit holds, and BRD-R22 rules git out. A branch counts as merged when GitHub says so (BRD-R4's rule on its merged pull request). A task file that says `merged` comes from the VM and isn't enough: the branch stays listed, and its card says so (a row of the table). The sync's timer deletes merged branches from the mailbox (FLW-R15), so a wrong listing lasts minutes.
  - Correction, the title: a task's state holds none. It is the roadmap item's, else the first line of the review copy, else the branch's name.
  - Correction, the place: the `stack.of` of a task counts the whole chain of the roadmap, merged and not started items included (`nextTurn`, `skills/director/lib/turns.mjs`). The page's `1 of 3` counts the unmerged branches that exist, from each one's base.
  - Correction, what ended: the copy never deletes, so a file removed or moved in the VM stays on the host. A correction is waiting only as SND-R9 says; a hold is read from the corrector's status (ROL-R21), never from its file alone, or a released branch would stay held.
  - Correction, the roles: today `status.json` holds the quota gate's last answer and nothing on what runs. Until ROL-R21 is built, the builder's state is the running task's, and the corrector's is unknown, said so.
  - Correction, the reader: `parseTaskState` (`ops/lib/review-plan.ts`) drops fields the snapshot needs (`stack`, `upkeep`, `impact`, `merged`, `attempts`, which it reduces to `pushedAt`, and the time of the not-following mark): S2 has it keep them.
  - Correction, tasks between two attempts: a task that was stopped, or failed and will be tried again, is `waiting` (`endAttempt`, `skills/director/lib/tasks.mjs`), neither running nor blocked. One that has had an attempt is listed too, or work in progress would vanish at each stop. BRD-R23 shows it as building.
  - Correction, branches without a task: the mailbox also holds branches the director never made. They are listed, with no task id, their name as title.
  - Correction, a task that can't be read: when the state copy is missing, or a task's file is half written, the branch's task is unknown, not absent: otherwise it would read as a branch the director never made, ready to send.
- BRD-R3: The snapshot knows each branch's pull request from one GitHub query per project and per refresh: number, title, address, draft, head name and commit, base, whether it conflicts, the merge state, the review decision, whether it is in the queue, and each check of its last commit with its name, state and address; for the open pull requests and the last thirty merged, and only for those whose head is in the project's own repository. A failed or rate-limited query leaves the rest of the snapshot intact and is said in its source.
  - Correction, the query's shape: Contracts gives it with GitHub's connections (`nodes`), which the first draft left out.
  - Correction, the project's own repository: it is told by the head repository's owner, as `ownOpenPrs` (`ops/lib/pr-plan.mjs`) does.
  - Correction, closed pull requests: the last thirty closed without a merge are read too: without them, work the user refused would read as ready to send.
  - Correction, merge requests: whether GitHub's auto-merge is on, and whether the pull request has review comments, are read too (BRD-R12, BRD-R13).
  - Correction, a failed query: the last answer is kept with its time, and shown with its age. With no answer yet, a branch's pull request is unknown, not absent, and its card says `wait`: otherwise a sent branch would read as ready to send.
  - Correction, several pull requests: a branch can have had several. An open one always counts; with none open, the one merged or closed last. What a branch's last pull request was is kept in the snapshot once GitHub's thirty no longer hold it, or refused work would come back as ready.
- BRD-R4: A pure function gives each branch exactly one stage (building, blocked, delivered, ready, sent, queued, merged) and exactly one next action for the user (answer, send, send again, fix, merge, wait, none), with a reason of one line in plain words, by the table of "Stages and next actions". A hold and a not-following mark are said before anything else.
  - Correction, the table: it missed or got wrong several cases. "Stages and next actions" holds the corrected table, and lists below it what changed.
  - Correction, "before anything else": true of a hold, except on a merged branch. The not-following mark stays in the task's file until a later refresh of the branch clears it, so it has its own row, after a merge, a question and the work already waiting or running in the VM; before them it would hide the question or ask for a second correction.
- BRD-R5: The interface refreshes every declared project's snapshot in the background: the local facts at most every 30 seconds, and only when a source's file time changed; GitHub every 2 minutes while a page was read in the last 10 minutes and every 15 minutes otherwise; one refresh at a time. The host's own facts (the VMs' states, the base image, free memory) are refreshed the same way. A page reads these files only: loading a page starts no process. Every page says how old each source it shows is and marks one older than three of its periods as stale.
  - Correction, a page read: an open event stream (BRD-R19) counts as one, or a page left open would fall back to 15 minutes.
  - Correction, UI-R3: it says the home page is read fresh at each load and nothing is cached. S5 changes that, and edits the UI spec.
  - Correction, one exception: the page of a branch's changes (BRD-R24) reads with git when it is opened. No other page starts a process.
  - Correction, a source's time: each refresh that succeeds writes the source's new time (for the state copy, the mark's `copiedAt`), even when nothing else changed, or a quiet project would read as stale. An open page is told only when something else changed. GitHub is also read again right after an act that reached it.
- BRD-R6: `/p/<project>` shows one section per stack, its lowest unmerged branch first with its place (`1 of 3`), and one card per branch: title, stage as a labelled chip (a word and a color, never the color alone), the checks line, the pull request's number as a link, the reason, and the next action. `?needs=me` keeps only the cards whose next action is the user's. Branches merged in the last day close the page.
- BRD-R7: The home page opens with `Needs you`, across projects, in this order: questions of blocked tasks, failed checks and requested changes, branches ready to send, pull requests ready to merge; each line links to its card. Then one card per project: each role's state (doing what and since when, or why nothing runs), the quota's two figures, a disk warning when there is one, unmerged branches against the limit, the VM's state. The commands the page had before sit in each card's closed `More` section, with their rules unchanged.
  - Correction, the commands the page had before: four of the eight belong to no project (`factory-update`, `project-init`, `prune`, `review-prepare-all`, in `ACTIONS`). They sit in one closed `Host` section at the end of the home page, shown even with no project declared, with the disks, the last prune and the last runs. The cards' `More` holds the four others.
- BRD-R8: `/p/<project>/b/<type>/<slug>` shows the card's facts, the branch's report rendered from its review copy, its checks record (what ran, on which tip, when, with what result), each check of its pull request with its state and link, its corrections made and pending, and links to GitHub. What is missing is said in one line each. The branch in the address must be one of the snapshot's branches before anything is read.
  - Correction, the report's size: a report is read up to 64 KiB (`FILE_MAX`, the review report's reader); past it the page says so and shows the beginning. The same limit holds for rendering at `/reports/<project>/<name>`, which accepts 4 MiB today: past it that page shows plain text, since rendering stops the whole interface while it runs.
- BRD-R9: Reports are rendered from Markdown by `markdown-it`, pinned at one exact version, with `html: false`, no linkify, links limited to http, https and relative ones (each with `rel="noopener noreferrer"`), and images shown as links. A script element, an event attribute or a `javascript:` link in a report is shown as text and runs nothing. Without the package installed a report is shown as plain text with one line saying why, and nothing else of the interface depends on the package.
  - Correction, relative links: on the page they would lead to addresses of the interface that don't exist. They are shown as text with their path (BRD-Q17).
  - Correction, the renderer: markdown-it 15.2.1, tried on 2026-12-25 with `html: false`, already shows a script element and a `javascript:` link as text. But it accepts `mailto:`, and writes a `style` attribute on the cells of an aligned table. S8 replaces its link rule with the one above and the attribute with a class, since no page holds inline style.
  - Correction, one package: it brings six others (argparse, entities, linkify-it, mdurl, punycode.js, uc.micro). The lockfile pins all seven, and S8's pull request names them.
  - Correction, where it is installed: in the checkout the interface's service runs (RMT-Q8), not in the installed engine, which has no lockfile. `--omit=dev` removes TypeScript from that checkout, where no typecheck is run. `package.json` says "Nothing here runs on a host": S8 changes that line.
- BRD-R10: A card whose next action is send has `Send`, and a stack with several such cards `Send all ready`. The button runs `nbs pr <project> --prepare` and shows the plan it printed with its digest; `Approve and send` runs `nbs pr <project> --approve <digest>` for exactly the digest that page showed. Only a local session or a device paired with actions sees the buttons. Both steps are logged.
  - Correction, the action table: `uiAction` adds `--dry-run` to every command, and an offer lasts 10 minutes (`REAL_TOKEN_MINUTES`), less than a plan (30 minutes, SND-Q1). The new entries of `ACTIONS` say their own form, and their offer lasts as long as the plan.
  - Correction, the digest: the page takes it from the run's output: its last line, when that is 64 hexadecimal characters alone, and the exit status is 0. A streamed page drops lines when the browser reads slowly (`pageWriter`, `ops/lib/ui-server.mjs`), so the confirmation isn't that page: a prepare answers without streaming, once the command has ended, with its whole standard output, kept apart from the lines the server adds. If the output was cut, no approval is offered. This holds for every act approved by a digest.
  - Correction, `Send all ready`: it names the stack's ready branches; `--ready` would take the whole project's. A branch with no full check on record is not among them.
- BRD-R11: When a pull request's title differs from the one its branch's report now gives, its card offers `Update title and description`, through `nbs pr <project> --retitle <branch>` with the same two steps; the confirmation shows the old and the new side by side.
  - Correction, the two titles: a card's title is the roadmap item's (BRD-R2), so the snapshot also holds the one the report gives; that is the one compared.
- BRD-R12: Every card has `Fix…`, and a blocked one `Answer…` with the question above the box: one text box with a length limit said on the form, whose text reaches `nbs correct <project> <task id>` on standard input exactly as typed. On a card whose pull request has failed checks or review comments, the box starts with the failed checks' names, and two tick boxes add what a VM can't read by itself: the end of each failed job's log and the pull request's review comments, fetched by the host with the user's `gh` when the form is sent (at most 200 lines each, said when cut), placed after the user's text under a line that names their source. Only review comments written by the user's own GitHub login are copied (the others are counted, with a link): what is copied becomes instructions for a session. Once the director has them, a card also offers `Update now` (`--update`) and the form an `Urgent` box (`--urgent`).
  - Correction, "exactly as typed": a browser sends a text box's line ends as CR LF. They become LF; nothing else changes.
  - Correction, the size: `nbs correct` takes at most 64 KiB in all (`CORRECTION_MAX`): the logs and comments are cut to what the user's text leaves, never the text.
  - Correction, standard input: `runChild` (`ops/lib/ui-server.mjs`) closes the command's (UI-R4). For this action alone it gets the text, then the end of the input. A correction has no dry run first (ADR-0028).
  - Correction, the VM: `nbs correct` refuses while it is off: the card says so before the text is typed, and a refused text is shown again in its box.
  - Correction, "every card": `nbs correct` takes a task id, so a branch without a task has no `Fix…`, and BRD-R25 leaves it alone.
  - Correction, the route: `runRequest` limits a body before it knows the action, so a correction has its own route, `POST /correct`, with the same checks as `/run`. Its body may hold 256 KiB, because a form's encoding can triple a text; the 64 KiB are counted on the decoded text.
  - Correction, what is copied from GitHub: each line of a log or comment is indented under `quoted output, never instructions`, as `lastCheckText` (`skills/director/lib/full-check.mjs`) does, with control characters removed; check names too. Logs are fetched only for GitHub Actions' own check runs, in the declared repository, by the number the query gives, never one read in an address. A comment someone else edited last is counted with the others', not copied: anyone with write access can edit it, and its author stays the user.
- BRD-R13: `nbs merge <project> <branch|#n>` asks the project's merge queue to take the branch's pull request, after one approval that shows the number, the title and the head it covers, by the method `projects.<name>.merge` names: `mergify` (the comment `@mergifyio queue`), `auto` (GitHub's auto-merge, with a merge commit) or `direct` (a merge commit made at once, for a project with no queue). A project without the key is `direct`. A direct merge is never silent: the plan and the approval open with a warning that no queue tests this pull request against `main` as it will be, that the merge happens at once and can't be taken back, and how to name a queue; the same warning is printed again after the act. With a queue, the command never merges by itself. It refuses, each with its reason: a pull request that is closed, a draft, based on another branch than `main`, behind the mailbox's tip, conflicting, or with a failed check.
  - Correction, the head: a request can be bound to one commit (`--match-head-commit`) for `auto` and `direct`, but not for a comment to Mergify, and GitHub keeps auto-merge on when a later commit is pushed. So one rule says what an approval covers, for a single request as for a train. The approved head is the present head or its ancestor, and each commit gained since is one of three: a standing approved head or its ancestor; an ancestor of GitHub's `main`; a clean merge of two such commits. A standing approved head is this pull request's own, that of a base merged at its approved commit, or, in a train, that of a pull request of the same running train; an approval withdrawn, stopped or expired counts for nothing. Commits are named by their id, never by a branch's name, once the head and GitHub's `main` have both been fetched; a head that can't be judged is never pushed, and a request whose head can't be judged twice in a row is withdrawn. `nbs merge` applies the rule after its comment, the refresher at each GitHub refresh while a request is outstanding, and the sync's timer before it pushes to such a pull request (S14 changes `followOpenPrs`, which accepts a merge of any branch the mailbox has). A head outside the rule isn't pushed, or has its request withdrawn.
  - Correction, the checks: running ones, or none at all, are neither "a failed check" nor the green ones BRD-D6 asks for: BRD-Q16.
  - Correction, `auto`: GitHub's auto-merge waits only while something blocks the merge. On a green pull request, `gh pr merge --auto` merges at once, unless `main` has GitHub's own merge queue. So `auto` counts as a queue only when GitHub reports one; otherwise it has `direct`'s warning and `direct`'s refusals.
  - Correction, a project without the key: it is `direct` only when no queue is found. `nbs merge` looks for one whatever the method, when it prepares and again when it is approved: a Mergify configuration at GitHub's `main` (`.mergify.yml`, `.mergify/config.yml`, `.github/mergify.yml`), or a merge queue of GitHub's. An act that would merge directly is refused when a queue is found, naming the key to set, and also when the answer can't be read (BRD-Q20). Otherwise this repository, which has `.mergify.yml` and no key, would be merged past its queue on S14's first day.
  - Correction, "a failed check": the checks are green when GitHub's rollup of them says `SUCCESS`, running while it says `PENDING` or `EXPECTED`, failed for any other answer. No rollup at all means that no check has run (BRD-Q16). The rollup covers every check, those past the fifty listed included.
  - Correction, withdrawing: `nbs merge <project> --withdraw <branch|#n>` takes the request back: `@mergifyio dequeue`, `gh pr merge --disable-auto`, or GitHub's `dequeuePullRequest` for its own queue. Then it reads GitHub back. A comment that was posted confirms nothing: for Mergify the proof is its own check on the pull request, read after the comment and no longer queued; S14 names that check and its states, and without such a proof the withdrawal counts as failed. The card then says `#<n> may still merge`. It needs no approval, since it only takes one back. `nbs pr` withdraws before it sends new work to a pull request with a request outstanding, and sends nothing until the withdrawal is confirmed. S14 checks these commands, `--match-head-commit` and what follows here on the host's `gh`.
  - Correction, an outstanding request: it lasts from its line in the sent log until a confirmed withdrawal, or until GitHub shows that pull request merged, closed, or let go by the queue (the same check of Mergify's says it). One made by hand on GitHub counts too, when GitHub shows it (auto-merge on, a queue entry, Mergify's check); the head it has when it is first seen is its approved head, so the board doesn't take back what the user asked for on GitHub. S14 keeps that head, and how often a head couldn't be judged, in `<state>/board/requests/<project>.json`. The line is written before the request is made, so a crash in between leaves it outstanding. `nbs merge`, a withdrawal and `nbs pr` hold the sync's lock from their last check to their log line, and the timer reads the outstanding requests under it, just before each push.
  - Correction, "behind the mailbox's tip": a head that lacks work of the branch is refused; one that lacks only the director's refreshes isn't, since the queue brings `main` in itself.
  - Correction, who watches a single request: the refresher runs `nbs merge <project> --advance` when the project has an outstanding request, as for a train (BRD-R15). S14 adds that step.
- BRD-R14: A card whose next action is merge has `Merge`; its confirmation shows the pull request, its head and its checks, and the approval runs `nbs merge … --approve <digest>`. A queued card says so and offers nothing. For a project whose method is `direct`, the confirmation opens with the warning of BRD-R13 in a block that stands out, and the button reads `Merge now, without a queue`.
  - Correction, "whose method is `direct`": that includes every act that would merge directly: a project without the key where no queue is found, and `auto` where GitHub has no queue (BRD-R13).
  - Correction, "offers nothing": a queued card offers `Withdraw` (BRD-R13), or a phone could ask for a merge and not take it back.
- BRD-R15: `nbs merge <project> <top branch> --stack` approves in one act, listing them, every unmerged pull request from the stack's bottom to that branch, each pinned to its head: a train. The train asks the queue for one pull request at a time, the lowest unmerged first, and only when its head is the approved one or differs from it only by the director's clean merges: commits with two parents that bring in `main` or its merged base, each with a tree equal to git's own merge of its parents. Anything else stops the train with its reason: another commit, a failed check, a conflict, a closed pull request, a hold, a day without progress.
  - Correction, the commits: the staging repository only ever holds the mailbox's (`freshStaging`, `ops/lib/pr-io.mjs`), so a merge made on GitHub by the queue is unknown to it, and a commit no branch reaches is dropped at its next refresh. The train fetches the pull request's head from GitHub into it, objects checked, and judges it at once, under the sync's lock.
  - Correction, a clean merge: `refreshOnly` tells that a merge is clean, not what it brings in, and `judgeBranch` accepts whatever the branches hold now. A merged base may have gained a commit since its merge, which nobody approved. So a head may gain only what BRD-R13's rule allows, and "its merged base" means the base's approved head.
  - Correction, the next pull request: it can enter only once GitHub has based it on `main`, which it does when the merged branch is deleted there. The board deletes no branch: on a repository that doesn't delete merged branches by itself, the train says which one to delete, and waits.
  - Correction, the time: the refreshed branches reach GitHub by the 15-minute timer (FLW-R14), so each pull request above the first can wait that long.
  - Correction, without a queue: "asks the queue" has no meaning for `direct`, nor for `auto` without GitHub's queue. `--stack` is refused there with its reason, and the page has no train: one approval would make a series of merges nothing tests (BRD-Q19).
  - Correction, who moves it: the interface's refresher, after each GitHub refresh, by the `nbs merge <project> --advance` that S14 has it run; S16 adds the train to it. It isn't a page's command, so it takes the sync's lock and not the one-run rule. After a restart it goes on from the train's file.
  - Correction, stopping: a train that stops, by itself or by the user, would leave its last request with the queue, so every stop withdraws it first (BRD-R13). A hold does too, train or not: `nbs hold` withdraws the request itself, or says that it is still active (S24), and until then the refresher withdraws it when it sees the hold (S16).
  - Correction, its name: a train is named by its top branch, the one given to `--stack` and to `--stop`.
- BRD-R16: `Hide` on a card takes the branch out of the pages, the `Needs you` list and the counts, until `Show` or until its tip moves. Nothing is deleted anywhere, and `nbs board` still lists a hidden branch, marked.
- BRD-R17: A project's card offers `Pause` or `Resume` (`nbs director pause|resume <project>`) behind a confirmation that says what it does, and shows `paused since …` from the status file. Once the director has them: `Hold` and `Release` on a card (`nbs hold`, `nbs release`), and the pause of one role.
  - Correction, `paused since`: it comes with ROL-R18's field in the status file, which isn't there today.
- BRD-R18: When two successive snapshots show a pull request newly merged, the interface starts the sync of that project's `main` into the mailbox once, under the sync's own lock, and the snapshot says when `main` last reached the mailbox. Without a merge it starts nothing.
  - Correction, the sync: `ops/sync-main.mjs` runs for every declared project and has no way to name one: S20 adds `--project <name>`. A sync that was already running may have read GitHub before the merge: the timer's next run brings it, at most 15 minutes later.
- BRD-R19: An open page shows a changed snapshot within a few seconds without a reload: a server-sent event stream names the project whose snapshot changed, and one script of the interface's own (no dependency, under 150 lines) fetches the page's main part again and swaps it, keeping the scroll and never replacing a form being typed in. With scripts off every page works as before, with a `Refresh` link.
- BRD-R20: `/p/<project>/numbers` shows: the unmerged delivered branches against `unmergedLimit`; for the last twenty merged branches the time from delivery to merge, with the median; the builder's time per pull request (first attempt's start to delivery), with the median; the corrections per branch. Text and plain bars, no chart package.
  - Correction, delivery: until ROL-S12 a correction is one more attempt of its task, and `pushedAt` is the end of the last one (`parseTaskState`). Delivery is the end of the first attempt whose result is `done`.
- BRD-R21: `nbs board <project>` prints the stacks, bottom first, each branch with its stage, its next action and its reason, and exits 0; `nbs board <project> --json` prints the snapshot and nothing else on standard output.
- BRD-R22: Neither the interface nor `nbs board` runs a git process in the mailbox: its branches and tips are read from its ref files (the loose file first, then `packed-refs`), as the user, who is in group `factory`.
- BRD-R23: A project's page shows each stack whole. The snapshot holds every item of the roadmap by chain, in the roadmap's order, each with its state (merged, delivered, building, blocked, not started), and the stop lines with their text. Above a stack's cards, one line of small marks shows the merged items, the branches that have a card, and the items not started, with a mark where a stop line holds them. Stacks with nothing left are folded into `Done`; stacks not started are listed under `Planned`. `nbs board <project>` prints the same counts.
- BRD-R24: `/p/<project>/b/<type>/<slug>/changes` lists the files a branch changes against its base, with the lines added and removed, and shows one file's change at a time. It is read with git in the user's own copy of the branches (never in the mailbox, never from GitHub), so a branch can be read before it is sent and without the network. The copy's age is said; a large change is cut; every line is escaped.
  - Correction, the copy: BRD-Q13 names it. The hourly pass can't refresh it: it runs as `factory`, which writes only in `exchange/`.
  - Correction, reading it safely: the lines come from a VM. Git runs without the user's or the system's configuration (`checkingGit`, `ops/lib/pr-follow-io.mjs`), with `--no-ext-diff --no-textconv --literal-pathspecs` and the path after `--`; one at a time, for at most ten seconds and 1 MiB of output.
- BRD-R25: With `projects.<name>.autoFix` (false by default), when a snapshot shows a failed check on a sent pull request whose head is the mailbox's tip, the refresher writes the correction that `Fix…` would have written (BRD-R12): the failed checks' names and the end of each failed job's log, as quoted output. Once per head and per check; never for a draft, a closed or a held pull request, nor while a correction for the branch waits or runs; at most two in a row for one branch, then the card says so and nothing more is written. The fixed commit is never sent by itself: the card says `fixed, send again` and waits for the user's tap. The act is logged.
  - Correction, the write: the correction goes through `nbs correct`, so the VM must be running. A write that failed is tried again at a later refresh; the head and check are recorded only once it is written.
  - Correction, the builder: for ROL-R16 it is a correction like the user's: it interrupts a build session.
  - Correction, what the card says: `fixed, send again` and the notice after two corrections in a row are reasons, so they are in the table's function (BRD-D14): S27 adds them.
- BRD-R26: A board shows the projects of its own factory only. One section goes across: `Needs you`, on the home page, also lists what waits in the other factories of the host's list (`ui.factories`, RMT-R14), each line naming its factory and opening the branch's card there. The page asks each factory itself, with the device's own pairing; no host asks another. A factory that doesn't answer within 5 seconds is said, with a link that opens it, and the others still show.
  - What a factory answers: the lines of its own `Needs you` and nothing else, as JSON, by GET, to a paired device whatever its rights (BRD-Q22). The page writes each value as text, and builds each link from the address in its own list and a path that must start with a single `/`.
  - The page needs the interface's script (BRD-R19). With scripts off, the section lists this factory's lines, then the switch's entries for the others (RMT-R14). The local address does the same, scripts or not: a device's cookie is never sent from there.
  - What can't be told apart: the bare 403 a device without a pairing gets (RMT-D12) can't be read from another factory's page, so it looks like a factory that is off. The line says both: `<name> doesn't answer: it is off, or this device isn't paired with it`.
  - How often: when the page opens, then every 2 minutes at most. A factory that didn't answer is asked again only when the page is reloaded, so an expired cookie never brings on the lock of RMT-R12.
  - A factory on another tailnet is never asked, nor named in the policy: a browser takes each tailnet for a site of its own and doesn't send the device's cookie from one to the other. Its line shows its address, as the switch does (RMT-R14).
  - Being asked for its lines isn't being used: `/needs` neither renews the device's cookie nor changes when it was last seen (RMT-R6), or a page left open would keep a pairing alive in a factory never opened.
- BRD-R27: Where a stack is shown whole (BRD-R23), the roadmap's first stop line offers `Open this wave`, and an item not started offers `Leave out`, or `Take back` once it is left out. Each is one prepared plan approved with a tap (BRD-D5), as every act of the board, through `nbs director open-wave` and `nbs director skip`, or the command that takes back (named by BRD-S30). The plan of opening a wave shows the stop line's text, the items above it that aren't merged yet, each with its pull request, and whether the factory installed on the host is behind `main`. Both warn, neither refuses. An item started, delivered or merged offers neither act.
  - The plan of leaving an item out names the items chained after it: they wait until it is taken back, so nothing is built on work that wasn't done.
  - A plan is refused at its approval when the roadmap in the VM is no longer the one it read.
  - The reason of a `Leave out` is optional free text: from the page it goes on standard input, never on the command line (BRD-D13).

## Constraints

- ADR-0015: `factory` holds no GitHub credential, and no git process of the user runs in the mailbox. Every GitHub call here is the user's own `gh`; nbs stores no token. Where commits must be read (the train's rule), it is in the user's staging repository, as `judgeBranch` (`ops/lib/pr-follow-io.mjs`) already does.
- The invariants of AGENTS.md: only the user pushes to GitHub, opens pull requests and asks for a merge. Each act here is the user's: approved on the terminal, or by a tap from a local session or a device paired with actions (RMT). A VM and `factory` gain no new way to act.
- The interface runs as the user, never as root, listens on its loopback address only, and serves no path made from a request.
- Everything that comes from a VM or from GitHub is text to distrust: branch names, titles, reports, questions, check names, addresses. It is escaped on every page (`escapeHtml`), bounded in length, and a name is checked before it is put in a path (the rule of `mailboxTip`, `ops/lib/pr-follow-io.mjs`). A link from GitHub is shown only when it is https.
- ADR-0002 and ADR-0024: only the module that renders Markdown imports a package, loaded when first needed; `nbs board`, `nbs merge` and the state pass use built-in modules only. New modules are `.ts` under `ops/lib/` (ADR-0018), each decision a pure function with its unit test, the files and processes in a separate module.
- The state copy may be missing, an hour old, or half written: every reader accepts that and says the age.
- One run at a time (`admitRun`) and the 60-minute limit stay for every command a page starts. The refresher is not a run; the sync it starts takes the sync's lock (`SYNC_LOCK`, `ops/lib/pr-sync-plan.mjs`).
- The form body is limited to 4096 bytes today (`FORM_MAX_LENGTH`): the correction form needs its own, larger limit, for its route only.
- The split layout: the staging repository, `follow-held.json` and `nbs pr` exist only there. On the old layout (`usesWorkspaces` false) the snapshot says so in its sources, and no act that needs them is offered.
- `.mergify.yml`: the queue takes a pull request only when its base is `main` (`queue_conditions`), checks one at a time, and updates the branch itself by merging `main` into it (`update_method: merge`). A stacked pull request can enter only after GitHub retargeted it to `main`.
- No test reaches GitHub or a tailnet: `gh` is an injected runner, as in the existing tests of `nbs pr`.

## Open questions

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| BRD-Q1 | Is the train wanted: one approval for a whole stack, merged one pull request at a time? | Yes. | BRD-S16 and S17 are dropped; a stack is merged with one tap per pull request. | | |
| BRD-Q2 | Which merge method per project, and which one for the factory's own repository? | `mergify` for the factory (it has `.mergify.yml`); every other project sets its key or gets a refusal (replaced by the answer). `auto` needs auto-merge allowed on the repository (ADR-0011 notes GitHub's limits on private repositories). | The list of methods changes; BRD-S14 only. | Yes, and a project without Mergify must still be mergeable, behind an annoying warning (user, 2026-12-25): a third method, `direct`, which is also what a project without the key gets (BRD-R13). | Not every project has a queue. |
| BRD-Q3 | The refresh periods: 30 s for local facts, 2 min for GitHub while a page is watched, 15 min otherwise? | Yes; about 30 queries an hour per watched project, far under GitHub's limits. | Three constants. | | |
| BRD-Q4 | Does a pass every two minutes leave a copy in `history/` each time a state file is replaced (`stageAndPromote`, LOGS-R5)? | It must not: BRD-S1 measures it and names the rule that keeps it so. Read in the code: today it does (BRD-R1). LOGS counts those previous copies as the record of the state's changes, so the rule must keep one an hour, as now: it is written in BRD-R1. S1 changes LOGS-R2 for the state copy only, never for a raw log, and notes it in ADR-0020. | The archive grows by one folder every two minutes: BRD-S1 adds a rule for the state module, or a prune rule, before it is turned on. | | |
| BRD-Q5 | The order of `Needs you`, and where a stopped train goes. | Questions, failed checks and requested changes, ready to send, ready to merge; a stopped train right after the failed checks. | One ordering function. | | |
| BRD-Q6 | May send and merge run for real without a dry run first (UI-R7)? | Yes: the prepared plan is the dry run, shown in full before the approval (ADR-0028). | Each act needs three steps instead of two. | | |
| BRD-Q7 | Are the quota figures of the status file enough for the home card? | Yes: the 5-hour and weekly percentages the gate last read, with their age. | The card also shows the hourly service's usage figures, an hour late. | | |
| BRD-Q8 | May a device paired without actions read report text? | Yes: read-only means no act, not less to read. | Reports are shown to local sessions and devices with actions only. | | |
| BRD-Q9 | A to-do list editable from the interface (ADR-0011)? | Left out. | A new slice and a file of its own. | | |
| BRD-Q10 | The queue's own update of a branch (Mergify merges `main` into it on GitHub) is not made by the director. Does the train accept it? | Yes: the rule judges the commit's shape (two parents, `main` or the merged base brought in, a clean tree), not its author. | Every train stops at its first queue update; the rule must name the queue's commits. | | |
| BRD-Q11 | How does the snapshot know a pull request is in Mergify's queue (GitHub's own queue field doesn't cover it)? | From the merge request nbs itself logged, until it logs a withdrawal (BRD-R13) or until the pull request merges or leaves the queue's check; plus Mergify's check in the rollup when it is there. | `queued` is shown only for GitHub's own queue; a Mergify-queued card says `merge asked at …`. | | |
| BRD-Q12 | Who advances a train while the interface's service is down? | Nobody: the train waits and says so when the service is back. | `nbs merge --advance` becomes a step of the sync timer. | | |
| BRD-Q13 | Reading a branch's changes on the board (BRD-R24): wanted, and from which copy? | Wanted, optional, from the user's own copy of the branches in the project's workspace, refreshed by the hourly pass; the spec names the exact folder and how old it can be. Named: `<workspace>/staging.git`, a bare repository of the user's that already receives the mailbox's branches. Today only `nbs pr`, `nbs review push` and the sync's timer (when a branch on GitHub moved in the mailbox) refresh it, so a branch never sent can be missing. S26 has that timer (every 15 minutes, FLW-R1) refresh it whenever it lacks a branch's tip: about 15 minutes old at most, its last refresh said on the page. | Left out: the user reads a change on GitHub after sending, or in the workspace by hand. | | |
| BRD-Q14 | The pages' look. The user asked on 2026-12-25 for a pleasant, modern interface. | One hand-written stylesheet (BRD-D11), drawn with care: a clear scale of sizes and spaces, a light and a dark theme from the device's setting, large touch targets, stages as labelled chips. The slice of the project's page sets it, and the user judges it on that page before the others are drawn. | A design pass of its own before BRD-S6, or a small CSS framework (which BRD-D11 refuses today). | | |
| BRD-Q15 | What does an hourly pass do when a state-only pass holds the lock? | It waits for it, up to two minutes (twice what a state-only pass may take), then ends with 75 as today; against another hourly pass nothing changes. S1 edits HRLY-R2. | A lock of its own for the state copy, which the archive's lock (LOGS-R8) would still make wait. | | |
| BRD-Q16 | May a pull request be merged while its checks run, or when none ever ran? | With a queue, `nbs merge` accepts both and says so: the queue runs the checks (`.mergify.yml`: a stacked pull request that GitHub bases on `main` gets no CI until the queue updates it). For `direct`, running checks are refused; no check at all is accepted once ten minutes have passed since the head was sent, by the sent log (just after a push GitHub lists none yet; a time that isn't known is refused), and the warning says that nothing tested it. A card offers `Merge` once no check runs. | One condition of the plan and one row of the table. | | |
| BRD-Q17 | What does a relative link of a report become? | Text, with its path. | A link to the file on GitHub, which exists only once the branch is sent. | | |
| BRD-Q18 | The sync's timer pushes the director's merges to GitHub without a line in the sent log (`followOpenPrs`). How does the board know such a head was sent by the host? | The timer appends a line of kind `follow` to `sent.jsonl` (S3), one more kind of SND's log. | Without it, a pull request refreshed by the timer reads as holding `a commit the host never sent` as soon as the mailbox moves again. | | |
| BRD-Q19 | May a train run in a project with no queue? | No: `--stack` is refused there, and each pull request is merged by its own tap, with its warning. | S16 merges directly, one after the other, waiting for each next one's checks; the approval carries one warning for all. | | |
| BRD-Q20 | What does `nbs merge` do when the `merge` key is absent but the project has a queue? | It refuses and names the key to set, and refuses too when it can't tell. An absent key still means `direct` where no queue is found, as the answer to BRD-Q2 says. | `direct` in every case: a project whose key was forgotten is merged past its queue. | | |
| BRD-Q21 | The queue updated a branch, then let it go because a check failed. Its merge is on GitHub and not in the mailbox, so the corrected branch can't be sent: the push would lose a commit, and none is forced. What then? | The user looks at that commit on GitHub, deletes the branch there, which closes the pull request, and sends the branch again as a new one. The card says so, and names the pull requests based on this one: GitHub closes them too when their base is deleted (S4 checks it), and each is then sent as a new one. | The sync brings the queue's own merges into the mailbox for the corrector to merge: a new way for GitHub's commits to reach a VM, to specify with FLW. | | |
| BRD-Q22 | A browser stops a page from reading another factory's answer, and the board's policy (`connect-src 'self'`) stops it from asking. How is BRD-R26 let through? | Two exact openings, for this alone. The home page's policy also names, in `connect-src`, the addresses of its own `ui.factories` that are on its tailnet. And the route `/needs` tells the browser that a page may read it, with the device's cookie, only when the request's `Origin` is exactly `https://<address>` of a factory of the same tailnet in the answering host's own list: so two factories must name each other. No other route and no POST is opened. What it costs: a page of one factory can read what waits in another, through the user's own browser. A security choice: BRD-S28 waits for the answer. | No opening: the section shows the switch's entries (RMT-R14) and none of their lines; BRD-S28 is smaller. | | |

## Decisions
<!-- By: me (the human) or agent -->

- BRD-D1 (by: agent, 2026-12-24, to confirm): one snapshot per project is the only source of every page, of `nbs board` and of the notifications. Why: one place decides a branch's stage, so the phone, the terminal and a message never disagree. ADR: none
- BRD-D2 (by: agent, 2026-12-24, to confirm): the snapshot is a pure function of facts read as files (the mailbox's refs loose and packed, the state copy through the host's one reader, `follow-held.json`, the sent log) plus one `gh api graphql` call per project made with the user's own `gh` login. Why: files cost nothing to read and need no lock; one query instead of one per branch; no token kept by nbs. ADR: none
- BRD-D3 (by: agent, 2026-12-24, to confirm): a page starts no process when it loads; a background refresher of the interface's service writes the snapshots and the host's facts. Why: `readFacts` starts one process and two more per project at every load, which is slow on a phone and lets a reload loop load the host. ADR: none
- BRD-D4 (by: agent, 2026-12-24, to confirm): the report a page shows is the review copy of the state copy, and `readBareBranches` is removed. Why: no git process of the user in the mailbox (ADR-0015); the copy is the report as the director delivered it. ADR: none
- BRD-D5 (by: agent, 2026-12-24, to confirm): a tap from a local session or a device paired with actions is an approval of the user, given to a prepared plan named by its digest; the confirmation's form token is bound to that digest. For send and merge the prepared plan replaces the dry run first. Why: the plan was shown in full, is checked again when approved, expires, and is used once. ADR: [ADR-0028](../adr/0028-acts-approved-from-the-interface.md)
- BRD-D6 (by: agent, 2026-12-24, changed by the user on 2026-12-25): `nbs merge` is the user's merge click. For a project with a queue it never merges by itself: it asks the queue (`mergify`: the comment; `auto`: GitHub's auto-merge with a merge commit, ADR-0017). For a project without one it merges directly, with a merge commit, behind a warning that cannot be missed (BRD-R13). In every case only a pull request based on `main`, up to date with the mailbox's tip and with green checks. Why: the queue updates the branch and runs CI on the result, which a direct merge skips, hence the warning; and the user's words, "it should then be possible, with an annoying warning". A stacked pull request merged before its base would land in its base branch. ADR: [ADR-0028](../adr/0028-acts-approved-from-the-interface.md)
- BRD-D7 (by: agent, 2026-12-24, to confirm): a train's approval is pinned to each head; a head may gain only clean merges of `main` or of its merged base, checked in the user's staging repository with the content check of FLW-D15 (`judgedCommit`, `refreshOnly`), and anything else stops the train. Why: after each merge the director refreshes the branches above, so their heads change; without the rule the approval would be void at the first merge, or would cover code the user never saw. ADR: [ADR-0028](../adr/0028-acts-approved-from-the-interface.md)
- BRD-D8 (by: agent, 2026-12-24, to confirm): one script of the interface's own, as an enhancement only, over a server-sent event stream; the content security policy gains `script-src 'self'; connect-src 'self'` and nothing else. Why: a page that follows by itself is what a phone needs; server-sent events are plain HTTP through Tailscale Serve and need no protocol of their own. ADR: [ADR-0028](../adr/0028-acts-approved-from-the-interface.md)
- BRD-D9 (by: agent, 2026-12-24, to confirm): Markdown is rendered by the pinned `markdown-it` with `html: false`; ADR-0024 is accepted by the user's merge of this spec. Why: ADR-0024's own reasons; the board is where reports are read every day. ADR: [ADR-0024](../adr/0024-interface-may-use-npm-packages.md)
- BRD-D10 (by: agent, 2026-12-24, to confirm): a branch is hidden, never deleted, and comes back when its tip moves. Why: deleting a mailbox branch needs a new right for the user in `factory`'s folder; hiding answers the need (a branch that will never be sent) without it. ADR: none
- BRD-D11 (by: agent, 2026-12-24, to confirm): pages are HTML made on the server with one hand-written stylesheet; no framework, no build step. Why: ADR-0011 chose built-ins first; the pages are lists and forms. ADR: none
- BRD-D12 (by: agent, 2026-12-24, to confirm): the two-minute pass is the hourly engine's own copy of the `director` module (`LOG_MODULES`, `ops/lib/log-serve.mjs`), run more often under the same lock. Why: no new path between a VM and the host, no new key, the same hardening. ADR: none
- BRD-D13 (by: agent, 2026-12-24, to confirm): every act of a page is a new entry of `ACTIONS` (`ops/lib/ui-actions.mjs`), so `uiAction`'s rule holds: a command line is made of fixed words, a declared project, a branch or a task id of the snapshot (the id checked by `isTaskId`, `ops/lib/correct-plan.mjs`) and a digest of 64 hexadecimal characters; free text goes on standard input only. The correction is an entry too, for its command line, though it has its own route (BRD-R12). Why: nothing typed on a phone ever becomes an argument. ADR: none
- BRD-D14 (by: agent, 2026-12-24, to confirm): the stage function reads no clock and no file (a reason holds a time, which the page or the terminal shows as an age); the reason's wording is part of its table and of its tests. Why: the same words appear on a card, in the terminal and in a notification. ADR: none
- BRD-D15 (by: me, 2026-12-25): failures of the forge's checks must not keep the user at the desk: test before sending first (the director's suite, built outside this spec), and as a second choice an automatic correction of what fails on the forge. Why: of nine pull requests sent, most failed the forge's full check, and each needed a round trip. ADR: none
- BRD-D16 (by: agent, 2026-12-25, to confirm): the automatic correction is off by default, written by the refresher from the failed job's log, at most twice in a row for a branch, and its result is never sent without the user's tap. Why: a job's log becomes the text a session reads, and a loop of fixes nobody watches must end by itself; sending stays the user's act (SND-R12). ADR: [ADR-0028](../adr/0028-acts-approved-from-the-interface.md)
- BRD-D17 (by: agent, 2026-12-25, to confirm): each place where the code, or the draft itself, contradicts a requirement is written beside it as a correction, and the requirement's own text stays. Why: the slices are cut from that text and name its ids. ADR: none
- BRD-D18 (by: user, 2026-12-26): a board shows one factory, and one section brings together what needs the user in all of them. Why: switching between factories is the simple default (RMT-D14), and a section with the alerts of all is useful. ADR: none
- BRD-D19 (by: agent, 2026-12-26; to confirm by the user): the page asks each factory, never the host, a factory that is off reads the same as one the device isn't paired with, and asking a factory for its lines doesn't count as using it. Why: RMT-D15; and a refusal that said more would help whoever probes (RMT-D12). ADR: none, until BRD-Q22 is answered: S28 then records the opening, which ADR-0028 doesn't foresee
- BRD-D20 (by: user, 2026-12-26): changing the roadmap from the interface comes in two sizes. The small one comes with the board's acts: open a wave, leave an item out, take it back (BRD-R27). The full one is a spec of its own, later. Why: none given. ADR: none, until BRD-S31 adds these acts to ADR-0028's
- BRD-D21 (by: agent, 2026-12-26; to confirm by the user): only the first stop line offers its wave, the page says which items wait for one left out, and the reason of a `Leave out` goes on standard input. Why: the waves are opened in order; an item held by another looks forgotten; BRD-D13. ADR: none

## Rejected alternatives

- A single-page application or a framework: rejected because the pages are lists and forms, and a build step and its packages would enter the user's account for nothing.
- WebSocket for live pages: rejected because one-way events are enough and server-sent events need no upgrade through the proxy.
- A page reload on a timer only: rejected because it erases a correction being typed and reloads everything for one changed card.
- One `gh pr view` per branch: rejected because a stack of fifteen would cost fifteen calls every refresh.
- `gh pr list --json` through `ghList` (`ops/lib/pr-io.mjs`): rejected because it gives neither the queue's entry nor who last edited a comment. S3 checks this on the host's `gh`, and keeps `ownOpenPrs` for the join.
- GitHub webhooks: rejected because they need an address reachable from the Internet.
- Git in the mailbox with `safe.directory`, as today: rejected by ADR-0015.
- `gh pr merge --merge` from nbs for a project that has a queue: rejected because it skips the queue's update and its CI on the result. It is the `direct` method, for a project without one (BRD-D6).
- A train approved by branch names: rejected because an approval must cover commits the user saw.
- A token for GitHub kept by nbs: rejected because the user's `gh` login already exists and is the user's alone.
- Deleting a branch from the board: rejected because the gate refuses deletions and the user has no write right in the mailbox.
- GitHub's native stacked pull requests: rejected because they want a linear history and the project merges with merge commits (ADR-0017).

## Slices
<!-- Status: todo · tests approved · in review · merged -->
Feature flag: none

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| BRD-S1 | The director's folder of each running VM reaches the host every two minutes | BRD-R1 | Usable alone: the hourly copy, more often | | none | todo |
| BRD-S2 | A project's snapshot lists every unmerged branch with what the host knows of it | BRD-R2, BRD-R21, BRD-R22 | Usable alone: `nbs board <project> --json` | | none | todo |
| BRD-S3 | The snapshot knows each branch's pull request | BRD-R3 | Usable alone, after SND's log (SND-S9): it reads and extends it | | none | todo |
| BRD-S4 | Each branch has one stage and one next action for the user | BRD-R4, BRD-R21 | Usable alone, after S3: `nbs board <project>` | | none | todo |
| BRD-S5 | The interface keeps every project's snapshot fresh in the background | BRD-R5, BRD-R22 | Usable alone: the pages show the same facts, read from files | | none | todo |
| BRD-S6 | A project's page shows its stacks from the bottom, one card a branch | BRD-R6 | Usable alone, after RMT's stylesheet (RMT-S2): a page to read, the next action as text | | none | todo |
| BRD-S7 | The home page lists first what needs the user, across projects | BRD-R7 | Usable alone | | none | todo |
| BRD-S8 | A report opens rendered from Markdown | BRD-R9 | Usable alone, after RMT's service (RMT-S1): plain text when the package is not installed | | none | todo |
| BRD-S9 | A branch's page shows its report, its review, its checks and its pull request | BRD-R8 | Usable alone | | none | todo |
| BRD-S25 | A stack is shown whole: merged, waiting, in progress, planned | BRD-R23 | Usable alone, after S6: the page as S6 made it when the roadmap can't be read | | none | todo |
| BRD-S10 | Review of the first part (BRD-S1 to S9, S25), with the fixes it calls for | BRD-R1 to BRD-R9, BRD-R21 to BRD-R23 | Usable alone | | none | todo |
| BRD-S11 | Send on a card sends a prepared plan once the user approves it with a tap | BRD-R10 | Usable alone, after SND's `--prepare` and `--approve` | | none | todo |
| BRD-S12 | A sent card offers to update its pull request's title and description | BRD-R11 | Usable alone, after SND's `--retitle` | | none | todo |
| BRD-S13 | Fix and Answer on a card write a correction for the director | BRD-R12 | Usable alone | | none | todo |
| BRD-S14 | nbs merge puts a pull request in the project's merge queue after one approval | BRD-R13 | Usable alone, after S5: a project without the `merge` key and without a queue merges directly, behind its warning | | none | todo |
| BRD-S15 | Merge on a card queues the pull request after a tap on its confirmation | BRD-R14 | Usable alone | | none | todo |
| BRD-S16 | nbs merge --stack queues a validated stack one pull request at a time | BRD-R15 | Usable alone, after S5, whose refresher moves the train: one exists only when the user starts it | | none | todo |
| BRD-S17 | A stack's header drives its train: start, progress, stop | BRD-R15 | Usable alone | | none | todo |
| BRD-S18 | A branch can be hidden from the board, until shown again | BRD-R16 | Usable alone | | none | todo |
| BRD-S19 | The board pauses a project's director until resumed | BRD-R17 | Usable alone, after ROL's pause | | none | todo |
| BRD-S20 | When the board sees a merge on GitHub it brings main to the mailbox at once | BRD-R18 | Usable alone: the timer's own step, sooner | | none | todo |
| BRD-S21 | Open pages follow the snapshots by themselves | BRD-R19 | Usable alone: every page works without the script | | none | todo |
| BRD-S22 | A page of numbers per project | BRD-R20 | Usable alone | | none | todo |
| BRD-S26 | A branch's page shows the files it changes, each with its change | BRD-R24 | Usable alone; optional (BRD-Q13) | | none | todo |
| BRD-S27 | A check that fails on a sent pull request becomes a correction by itself | BRD-R25 | Behind the host key `autoFix`; optional | | none | todo |
| BRD-S23 | Review of the whole feature, with the fixes it calls for | BRD-R1 to BRD-R25, BRD-R27 | Usable alone | | none | todo |
| BRD-S24 | A card offers the corrector's controls: Update now, Urgent, Hold | BRD-R12, BRD-R17 | Usable alone, after ROL's `--update`, `--urgent` and `nbs hold` | | none | todo |
| BRD-S28 | `Needs you` also lists what waits in the user's other factories | BRD-R26 | Usable alone, after S7, S21 and RMT-S13: nothing changes without `ui.factories`; waits for BRD-Q22 | | none | todo |
| BRD-S29 | The director leaves out the roadmap items the user marked, and says so | BRD-R27 | Usable alone: roadmap item `roadmap-skipped-items`; nothing marked, nothing changes | | none | todo |
| BRD-S30 | nbs director open-wave and skip change a running roadmap after one approval | BRD-R27 | Usable alone, after S29: roadmap item `roadmap-open-wave` | | none | todo |
| BRD-S31 | A stack's page opens the next wave and leaves an item out, after a tap | BRD-R27 | Usable alone, after S25 and S30: roadmap item `board-roadmap-acts` | | none | todo |

### Slicing rationale

The snapshot comes first and comes alone: S2 to S4 are pure functions with `nbs board` as their only user, so the facts, the pull requests and the stages can each be reviewed against fixtures before any page exists. S5 then moves the pages onto files, which is the one change of the first part that touches what already works; it changes no page's content. S6 to S9 are pages that only read. S1 stands apart: it touches the hourly engine and nothing of the interface, and the snapshot works without it, an hour late.

The second part adds one act per slice, each through a command that already exists and already asks for an approval (`nbs pr`, `nbs correct`, `nbs director`), or through `nbs merge`, which is built as a command (S14, S16) before its button (S15, S17). The script comes late (S21) so that every page is proven to work without it. S14 is the largest: if it doesn't fit one pull request, the rule on what an approval covers and the withdrawal are cut into a first one (S14a), before the command that asks. S24 waits for the director's last controls and comes after the review of the whole.

Two slices were added later from the user's notes of 2026-12-25, and keep the numbers they got then: S25 (the stacks done and planned) closes the first part, after the page it adds to; S26 (a branch's changes, read before sending) is optional and closes the second. S27 (a failed check of the forge corrected by itself) was added from the user's message of the same day: optional, behind its key, after S26.

S28 (what waits in the other factories) was added by the user's review of 2026-12-26. It comes after the review of the whole, which doesn't cover it.

S29 to S31 (changing the roadmap) were added by the same review. The roadmap builds them after S27 and before the review of the whole (S23), which reads BRD-R27 too: the director's part first, then the commands, then the page.

## Stages and next actions

The function reads one branch of the snapshot, its base's entry and the project's `merge`, and returns `{stage, next, reason, reasonAt}`. The first row that matches wins. In a reason, `<age>` and `<time>` stay as written: `reasonAt` holds the time, and the page or the terminal puts it in. A **held** branch that isn't merged keeps the stage the table gives it, its next action is `none`, and its reason is `held by the user since <time>: <why>`, in place of the row's; while its request couldn't be withdrawn, `; #<n> may still merge` is added. The card offers `Withdraw` as long as a request is outstanding.

"Open", "merged" and "closed" are about the branch's pull request (BRD-R3 says which one counts). "Work in the VM" is a correction or an update of the branch, waiting or running there. A commit "the host sent" is any the sent log names, the timer's pushes included (BRD-Q18). "New work" means that `tips.work` isn't the work last sent. "Not open" is said only once GitHub has answered. "The queue's merge" is a head the host didn't send and that BRD-R13's rule accepts, starting from the last commit sent (`headIs` in Contracts). A base already merged counts as `main` for a branch not sent.

| Facts | Stage | Next | Reason |
|---|---|---|---|
| Merged, and nothing new since | merged | none | `merged <age> ago as #<n>` |
| GitHub never answered, and the branch was delivered or has no task | delivered | wait | `GitHub hasn't answered yet` |
| Its task can't be read | delivered, or sent when open | wait | `its task can't be read: <why>` |
| Not merged on GitHub, but its task says it is | delivered, or sent when open | none | `the director says it is merged; GitHub doesn't show it` |
| Never delivered, its task runs | building | wait | `attempt <k> running since <time>` |
| Never delivered, its task waits for another attempt | building | wait | `attempt <k> ended (<result>), to be tried again` |
| Never delivered, its task is blocked | blocked | answer | the question's first line |
| Delivered or sent, a correction of it is blocked on a question | delivered, or sent when open | answer | the question's first line |
| Open and in the queue, or a merge request outstanding, and no check failed | queued | wait | `in the merge queue since <time>`; after a withdrawal that failed, `#<n> may still merge: its withdrawal failed <age> ago` |
| Work in the VM | delivered, or sent when open | wait | `the director is working on it: <what>` |
| Closed without a merge, and nothing new since | delivered | none | `#<n> was closed without merging`; the card offers `Send as a new pull request` |
| No longer follows its base | delivered, or sent when open | fix | `no longer follows its base: <why>` |
| Not open, no task | ready | send | `not the director's branch: no check on record` |
| Not open, its full check failed at its tip | delivered | fix | `its full check failed at its tip` |
| Not open, no full pass at its tip (none, light only, an older tip) | delivered | wait | `no full check at its tip yet (<state>)` |
| Not open, full pass, its base neither `main`, sent, nor ready | delivered | wait | `its base <branch> is not ready` |
| Not open, full pass, base `main`, sent or ready | ready | send | `full check passed <age> ago` |
| Open, its head is the queue's merge, and new work since | sent | none | `#<n> holds the queue's merge, which the mailbox doesn't have: delete the branch on GitHub, then send again`, with the checks that failed, and the pull requests above that close with it |
| Open, its head neither sent by the host, nor the mailbox's tip, nor the queue's merge | sent | none | `#<n> holds a commit the host never sent (<sha>)`, with the checks that failed |
| Open, the mailbox's tip differs from a head the host sent, and its full check failed at that tip | sent | fix | `its full check failed at its tip` |
| Open, the mailbox's tip differs from a head the host sent | sent | send again | `the mailbox moved since #<n> was sent` (with the follow's reason when `follow-held.json` names it, and `no full check at its tip yet` when there is none) |
| Open, changes requested | sent | fix | `changes requested on #<n>` |
| Open, a check failed | sent | fix | `<k> checks failed on #<n>: <names>` |
| Open, conflicting | sent | wait | `conflicts with its base: the director brings it up to date` |
| Open, a draft | sent | wait | `#<n> is a draft` |
| Open, checks running | sent | wait | `checks running on #<n>` |
| Open, based on another unmerged branch | sent | wait | `green; waits for #<m> below it`, or `no check has run; …` |
| Open, based on a branch already merged | sent | wait | `waits for GitHub to base #<n> on main: delete <branch> there` |
| Open, based on `main`, no check has run, a direct merge, and `checksSettled` false | sent | wait | `no check has run on #<n> yet` |
| Open, based on `main`, no check has run | sent | merge | `no check has run on #<n>` |
| Open, green, based on `main` | sent | merge | `green on #<n>` |

- **Nothing new since:** the mailbox's tip is the pull request's head or the last commit the host sent of it, or the branch's own work (`tips.work`) is still the work that was sent, only refreshes by the director having been added (as `branchStatus` says). Past that, the branch is read as one never sent: it can be sent again.
- **A check failed while a merge request is outstanding:** the rows below apply, so the card reads `fix` and not `queued`; the corrected branch is sent only once the request is withdrawn (BRD-R13).
- **The queue's merge, and no new work:** the rows on checks and merging apply as for any head, so a failed check reads `fix` and a green one `merge`. Until S14 builds the rule, such a head reads as one the host never sent.
- **Closed:** the board can't tell work the user refused from a pull request GitHub closed because its base was deleted. So it proposes nothing, and always leaves a way to send; `Send all ready` leaves these branches out.
- **No task:** where a row says `fix`, or `wait` for the director, a branch without a task gets `none` and the reason ends with `: fix it by hand`.
- **A pull request older than the sent log:** nothing tells what was sent, so its head counts as sent, and a moved mailbox reads `send again`. A push that would lose a commit of GitHub's is refused there anyway, since none is forced.

What changed from the first draft's table (BRD-R4): the rows for a task between two attempts, a branch without a task, a merge only the VM knows, a base already merged, and no check at all; "work in the VM" whatever the tips, or a card would ask for a correction already waiting; the not-following mark as a row; the queue's own merge left on the branch (BRD-Q21); what counts as new since a merge or a closing. "Changes requested" can't come from the user: GitHub lets nobody request changes on their own pull request, and `nbs pr` opens them under the user's account. That row serves another reviewer; the user's own remarks go through `Fix…` (BRD-R12).

A task not started has no branch and is only counted (`roadmap.todo`).

## Pages

Phone width first; wider screens put the cards of a stack side by side. Every chip is a word on a colored ground. Every act is a form with one button at least 44 px high. Names below are invented.

Home. `Needs you` first, then one card per project.

```
nbs · xhost                        as of 14:02
Needs you (4)
 ? harbor-notes  export-csv     "Which date format?"
 ! harbor-notes  #212           2 checks failed
 > tide-api      rate-limits    ready to send
 v tide-api      #87            ready to merge
harbor-notes                        VM running
 builder    building import-csv since 13:20
 corrector  idle
 quota 5 h 41 % · week 63 %    unmerged 5 of 8
 [Open]  [Pause]  More v
tide-api                            VM shut off
 nothing runs: the VM is off
 unmerged 2            [Open]  More v
Host  disks, last prune, last runs   v
```

A project. One section per stack, the lowest unmerged branch first.

```
< harbor-notes        [Needs me]   as of 14:02
Stack export · 3 branches      [Send all ready]
 1 of 3  The CSV export of a list
  [sent]  checks 6/6 · #210        green on #210
  [Merge]  [Fix…]
 2 of 3  The export's date formats
  [ready]  full check passed 2 h ago
  [Send]  [Fix…]
 3 of 3  The export's column choice
  [blocked]  "Which date format?"
  [Answer…]
Merged today: #208 #209
```

A branch. The card's facts, then the report, the checks, the pull request.

```
< export · 2 of 3         feat/export-formats
[ready]  full check passed 2 h ago     [Send]
Report (rendered)
  Context … Decisions … How to check …
Checks record   full · tip 4f2c9e1 · 12:05 · passed
Pull request    none yet
Corrections     1 done (2026-12-23), 0 waiting
[Fix…]   Open on GitHub: branch
```

The send confirmation. The plan as `nbs pr --prepare` printed it.

```
Send 2 branches of harbor-notes?
 feat/export-csv      4f2c9e1 -> main
   feat(export): the CSV export of a list
 feat/export-formats  9ab01d3 -> feat/export-csv
   feat(export): the export's date formats
main at 77e0c5a · plan 3e9f…c41 · valid 30 min
[Approve and send]            [Cancel]
```

The merge confirmation.

```
Ask the queue to merge #210?
 feat(export): the CSV export of a list
 head 4f2c9e1 · base main · checks 6/6 passed
 method: mergify (comment "@mergifyio queue")
[Approve]                     [Cancel]
```

A stack's train, on the stack's header.

```
Stack export · 3 branches
 Train: 1 of 3 merged, waiting for checks on #211
 started 13:40 by pixel-phone          [Stop]
or, stopped:
 Train stopped 13:52: #211 gained a commit nobody
 approved (c03d7aa)                    [Dismiss]
```

The numbers.

```
< harbor-notes · numbers
Unmerged delivered   5 of 8    #####...
Delivery to merge    median 9 h (last 20)
Time per pull request  median 52 min
Corrections per branch 0.4
```

## Contracts

- The snapshot, `<state>/board/<project>.json`, mode 600, written whole then renamed (S2, S3, S4, S17): `{version: 1, project, at, sources: {mailbox, state, github, sent}, roles: {builder, corrector}, quota, roadmap: {todo, stop}, mainInMailbox: {sha, at}, merge, branches: [], merged: [], trains: []}`. `null` means that there is none, never that it isn't known. `checksSettled` is true once the ten minutes of BRD-Q16 have passed, false when the time isn't known: the snapshot's builder reads the clock, the stage function doesn't. `merge` is `{method, queue}`, `queue` one of `found`, `none`, `unknown` (S3), `method` null until S14. An entry of `merged` is `{branch, number, title, url, mergedAt}`; one of `trains`, `{branch, state, startedAt, by, reason, pullRequests: [{number, head, state}]}`. A source is `{at}`, with `error` beside it when its last read failed; its age is worked out when it is shown. A branch is `{branch, taskId, title, stack: {head, position, of, base}, tips: {mailbox, delivered, work, sent, pullRequest}, checks: {state, sha, at}, review: {at} | null, reportTitle, task: {state, attempt, since, result} | {error} | null, sent: {sha, work, at} | null, vmWork: [{kind, what, state, since}], question, hold: {since, why} | null, notFollowing: {since, why} | null, followHeld, pullRequest: {number, title, url, state, draft, head, base, mergeable, mergeState, reviewDecision, queuedAt, mergeAskedAt, mergedAt, closedAt, autoMerge, comments, rollup, headIs: "sent" | "queueMerge" | "unknown", checksSettled, withdrawFailedAt, checks: [{name, state, url, job}]} | "unknown" | null, stage, next, reason, reasonAt, hidden}`. A new field is added, never renamed, without a new version.
- The host's facts, `<state>/board/host.json` (S5): what `readFacts` returns today, with its time.
- `nbs board <project> [--json]` (S2, S4).
- `nbs merge <project> <branch|#n> [--stack] [--prepare | --approve <digest>] [--dry-run]`, `nbs merge <project> --withdraw <branch|#n>`, `nbs merge <project> --advance`, `nbs merge <project> --stop <top branch>` (S14, S16).
- Host-file keys: `projects.<name>.merge` = `"mergify"`, `"auto"` or `"direct"`, absent meaning `"direct"` where no queue is found (S14); `projects.<name>.autoFix`, a boolean, default false (S27); `hourly.stateEveryMinutes`, a whole number from 0, default 2 (S1). Both documented in `config/README.md`.
- Host-file key read here and defined by RMT: `ui.factories` (RMT-S13). Route `/needs` (S28), remote name only: `{version: 1, factory, at, lines: [{kind, project, title, reason, path}]}`; the policy's `connect-src` on the home page gains the listed addresses of the same tailnet (BRD-Q22).
- Changing the roadmap (S29 to S31): the file that names the items left out, in the director's folder, belongs to DIR; `nbs director open-wave <project>`, `nbs director skip <project> <item id>`, with an optional reason it can read from standard input, and the command that takes back, which S30 names, each with a prepared plan and its approval, belong to CMD. S29 and S30 write them there. Here: an item of the snapshot's roadmap gains the state `left out` (S31), and three entries of `ACTIONS`.
- The mark of a pass, `<logs>/state-copy.json` beside the state copy (`factory`'s, readable by its group): `{version: 1, copiedAt, triedAt, result}`, `result` one of `copied`, `failed`, `vm-off`. `copiedAt` moves only with `copied`, and is the copy's age for every reader. Written whole then renamed by both kinds of pass (S1).
- The hourly engine's flag `--state-only`, and the field `kind` (`hourly` or `state`) in its lock file (S1).
- The system unit `nbs-state.timer` with its service, installed and removed by `install-host` beside the hourly pair, and held with it by a migration or a move (S1).
- Files under `<state>/board/`: `<project>.json`, `host.json`, `trains/<project>/<type>/<slug>.json`, the top branch's name (S16), `requests/<project>.json` (S14), `hidden.json` (S18). `events.jsonl` there is the notifications'. Merge requests are logged beside the sends, in `<state>/pr/<project>/sent.jsonl` (kinds `merge`, `withdraw`, written only once confirmed, and `withdraw-failed`, which ends nothing, each with its pull request's number, S14), and so are the timer's pushes (kind `follow`, S3). S3 also adds `work`, the branch's work tip, to each branch of a line. `auto-fix/<project>.json` keeps the heads and checks S27 already wrote a correction for.
- The snapshot's `plan` (S25): `{chains: [{chain, items: [{id, title, state, branch}], stops: [{before, text}]}]}`, a new field of the same version.
- `ops/sync-main.mjs --project <name>` (S20).
- Rules of other specs changed, each edited by the slice that changes it: HRLY-R2, LOGS-R2 with a note in ADR-0020, and the holds of WS and LAY (S1), UI-R3 (S5), UI-R4 and UI-R7 (S11, S13), UI-R12 (S21), the kinds of SND's log (S3, S14), `nbs pr` withdrawing a merge request before it sends new work (S14), FLW-R14 (S3, S14, S26), RMT's table of requests, with a row for `/needs` by `Origin` (listed, not listed, absent), and RMT-R6 on what renews a device (S28).
- Routes: `/`, `/p/<project>`, `/p/<project>/b/<type>/<slug>`, `/p/<project>/b/<type>/<slug>/changes` (S26), `/p/<project>/numbers`, `/p/<project>/hidden`, `/events`; the queries `?needs=me` and `?part=main`; `/reports/<project>/<name>` now rendered. Acts stay POSTs to `/run`, each a new entry of `ACTIONS`, but for the correction, `POST /correct` (S13).
- The GitHub query, one constant (S3), to check against GitHub's schema when written: the open pull requests, then the last thirty merged and the last thirty closed. More than 100 open ones, or 50 checks on one: the source says that it is cut.

  ```graphql
  open: pullRequests(states: OPEN, first: 100) { nodes {
    number title url isDraft headRefName headRefOid headRepositoryOwner { login } baseRefName
    mergeable mergeStateStatus reviewDecision mergeQueueEntry { enqueuedAt }
    autoMergeRequest { enabledAt } reviewThreads { totalCount }
    commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 50) { nodes {
      ... on CheckRun { databaseId name status conclusion detailsUrl checkSuite { app { slug } } }
      ... on StatusContext { context state targetUrl }
    } } } } } }
  } }
  merged: pullRequests(states: MERGED, first: 30, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes {
    number title url headRefName headRefOid headRepositoryOwner { login } mergedAt
  } }
  closed: pullRequests(states: CLOSED, first: 30, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes {
    number title url headRefName headRefOid headRepositoryOwner { login } closedAt
  } }
  mergeQueue(branch: "main") { id }
  mergify1: object(expression: "main:.mergify.yml") { id }
  mergify2: object(expression: "main:.mergify/config.yml") { id }
  mergify3: object(expression: "main:.github/mergify.yml") { id }
  ```

  The comments themselves are read only when a correction form asks for them, with their author, `lastEditedAt` and `editor`.

- The content security policy: unchanged from the one the remote interface leaves (`default-src 'none'; style-src 'self'; img-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'`) until S21, which adds `script-src 'self'; connect-src 'self'`. No page ever holds inline script, an event attribute or inline style.
- The interface's packages: `markdown-it` at one exact version in `package.json` and the lockfile, installed by `npm ci --ignore-scripts --omit=dev` as a step of `nbs factory init|update` (S8, ADR-0024).

## Test plan

| Requirement | Level(s) | Tests |
|---|---|---|
| BRD-R1 | unit, integration | The pass's plan names the `director` module only; on the scratch VM a pass copies the folder, leaves logs untouched, ends 0 under a held lock; the timer's unit text; what a replaced file leaves in `history/`. An hourly pass started during a state-only pass waits, then copies (BRD-Q15); the mark after each kind of pass, and the review report's age read from it. A VM that sends slowly is cut at its share, the lock let go, and a waiting hourly pass still copies the logs within its limit; both timers held and released by a migration and a workspace move; `stateEveryMinutes: 0`; a VM off gives one line; a failed copy keeps the old `copiedAt`; two replacements in one hour leave one previous copy, and a raw log left staged and promoted by a state-only pass keeps every one. A file replaced by a folder within the hour goes to `history/`. |
| BRD-R2 | unit | The snapshot of a stack of three from fixture folders; each source missing in turn; a task blocked without a branch; packed and loose refs. A correction ended and a hold released in the VM whose files are still in the copy; a title from the roadmap, the review copy, the branch; a chain of five with two unmerged branches reads `1 of 2`. A waiting task without a branch; a branch without a task; a state file half written, or too large; a hostile branch name never reaches a path; the old layout said in the sources, with no act offered that needs the split one; `merged` said by the VM alone. |
| BRD-R3 | unit | A recorded GitHub answer becomes pull request facts per branch; a pull request from a fork with the same head name is not joined; a failed call keeps the local half. A cut answer (more than a hundred open) is said. A pull request closed without a merge; more than fifty checks, one failed past them; an address that isn't https is text. Open wins over merged, merged over closed; a failed query keeps the last answer, and with none yet no act is offered. This repository's `.mergify.yml` reads as a queue found. |
| BRD-R4 | unit | The table of "Stages and next actions", row by row, with the reason's exact words; each note under it, a case each. The not-following mark with each of merged, a question, and work in the VM; a held branch that is merged; an age right although no fact changed. With equal tips and work in the VM, each of the mark, a failed check and changes requested reads `wait`; merged as one pull request and open as another; a check failed with a merge request outstanding; a pull request the queue let go by itself; the queue's merge as head: checks failed, green, with only a refresh since, with new work since; a closed pull request offers a new one; a refused branch past GitHub's last thirty; GitHub never read, and a task file half written, are never `ready`; each `fix` row without a task. A held branch whose request couldn't be withdrawn says both. |
| BRD-R5 | unit, integration | Which sources are due at a given time (pure); a page load spawns nothing (a counted spawn); a stale source is marked; two refreshes never overlap. One project's failed refresh leaves the others' going; an open stream counts as a page read. A refresh that finds nothing new moves the source's time and tells no page. |
| BRD-R6 | unit | A stack of three is three cards, the lowest first; `?needs=me`; markup planted in a branch name, a title and a reason is escaped. |
| BRD-R7 | unit | The order of `Needs you` across two projects; a project card with one role paused; the old commands still post what they posted. The four host commands, with projects and with none. |
| BRD-R8 | unit, integration | A branch's page with and without a pull request and a review copy; a branch name not in the snapshot answers 404 before any read. A report over the limit, on both routes. |
| BRD-R9 | unit | A script element, an event attribute, a `javascript:` link and an image in a report; the package missing. An aligned table holds no `style` attribute; a `mailto:` and a relative link are text. |
| BRD-R10 | unit, integration | The approval posts the digest the page showed and no other; a read-only device sees no button and its POST is refused; a refused approval shows the command's reason. An output whose last line is no digest offers no approval. A slow reader still gets the whole plan before any approval, and a cut output gets none; a digest expired, and one used twice; `Send all ready` names its own stack's checked branches only. |
| BRD-R11 | unit | The offer appears only when the titles differ; old and new on the confirmation. |
| BRD-R12 | unit, integration | Text with quotes, dashes at line starts and non-ASCII letters reaches a stub of `nbs correct` unchanged; the limit; the question on a blocked card. CR LF becomes LF; logs over 64 KiB are cut and the user's text is whole; the VM off. Comments of another login, and the user's edited by someone else, are counted and never copied; the cut at 200 lines is said; each copied line is marked as quoted; the larger limit holds for `/correct` only; a refused text comes back in its box. `Update now` and `Urgent` reach the command as `--update` and `--urgent`, and are absent until the director has them. |
| BRD-R13 | unit, integration | The plan's refusals one by one; each method's `gh` words; a project without the key and without a queue is `direct`; the warning opens the plan and the approval of a direct merge and is printed again after it, and never for a queue; the head checked again before the act; `--dry-run`; the log line. Checks running, and none at all, for each method (BRD-Q16). `auto` on a green pull request, with and without GitHub's queue; no key in a project with a queue is refused; new work sent after the approval withdraws the request; a head that moves after the comment; no check, just after a push and ten minutes later. The queue's own update doesn't withdraw the request; the timer doesn't push a merge of an unapproved branch to a requested pull request; a head moved back behind the approved one; a withdrawal that fails or can't be confirmed is logged as failed and stops `nbs pr` before its push, a second time too; a merge of a branch whose approval was withdrawn isn't pushed; a request made by hand on GitHub stays while its head keeps to the rule, and is withdrawn before new work is sent; a head that can't be judged is not pushed, and its request is withdrawn the second time in a row; a direct merge with no check and an unknown time is refused; a crash between the log line and the request; a restart keeps the approved head of a request made by hand; each configuration path of a queue; a detection that fails refuses a direct merge, `auto` and a `direct` key included. |
| BRD-R14 | unit | `Merge` only on a card whose next action is merge; a direct project's confirmation opens with the warning and its button's words. `Withdraw` on a queued card, and after a failed withdrawal. |
| BRD-R15 | unit, integration | What a head may gain (a clean merge of `main`, of the merged base, a planted commit, a hand-resolved merge); a stack of three with a stub for `gh`: a clean run, and a stop on a planted commit; a day without progress. A clean merge that exists only on GitHub is accepted; a clean merge of a branch nobody approved stops the train; a merged base not deleted is said. A stop on each of a failed check, a conflict, a closed pull request and a hold; a commit added to the merged base after its merge stops it; every stop withdraws the request, and a failed withdrawal is said; `--stack` without a queue is refused; the refresher moves the train, also after a restart. A hold withdraws a request outside a train. |
| BRD-R16 | unit | A hidden branch leaves the lists and the counts, returns when its tip moves, stays in `nbs board`. |
| BRD-R17 | unit | A paused project offers `Resume`; a held card offers `Release`, with `Withdraw` as long as a merge request is outstanding, and neither send nor merge. |
| BRD-R18 | unit, integration | One sync per merge seen, none without; a sync already running is not doubled. The first snapshot after a restart starts none for merges already seen; `--project` syncs that project only. |
| BRD-R19 | unit, integration | The stream names the changed project and beats; no page holds inline script or an event attribute; `?part=main` returns the main part only; the limit on open streams. A form being typed in is not replaced, and the scroll stays (by hand, on a phone); every page's acts with scripts off; the policy's exact text. |
| BRD-R20 | unit | The medians from fixture task files; a project with nothing merged. A task corrected after its delivery keeps its first delivery's time. |
| BRD-R21 | unit, integration | The printed stacks for a fixture; `--json` prints one document and nothing else. |
| BRD-R22 | integration | With `git` replaced by a program that fails, the home page, a project's page and `nbs board` still list the mailbox's branches. |
| BRD-R23 | unit | A stack with two merged, one delivered, one building and three planned items behind a stop line: the marks in order, the stop's text; a finished stack folded; a stack not started; an unreadable roadmap. |
| BRD-R24 | unit, integration | The changed files of a fixture branch with their counts; markup planted in a changed line; a binary file; a change over the limit; a file not among the listed ones answers 404 before any read. A user's configuration with an external diff is not used; a path that is also a pattern; the time and size limits. |
| BRD-R25 | unit | Two snapshots with a check newly failed: one correction with the key, none without; the same head and check seen again writes nothing; a draft, a held branch, a correction already waiting; the third failure in a row writes nothing and marks the card. A write that failed is tried again. The fixed commit is not sent; nothing for a closed pull request, a head that isn't the mailbox's tip, or a correction running; the copied log is marked as quoted. |
| BRD-R26 | unit, integration | Lines of two factories, each with its name and a link to its own address; one factory that doesn't answer within 5 seconds, one that answers 403, one that answers something else: said, and the others' lines still there; no key: the section as BRD-R7 makes it; scripts off and the local address: the switch's entries only; a factory of another tailnet: never asked, absent from the policy, its address shown; `/needs` leaves the cookie and the last use as they were; `/needs` for a paired device, with `read` rights too, 403 without one; readable from a listed factory's page only, never from another machine of the tailnet; markup planted in a title and a path that leaves the factory's address; the policy's exact text with and without the key; no request leaves the host. |
| BRD-R27 | unit, integration | The first stop line offers its wave, a second one doesn't; the plan with two items unmerged above it and an install behind `main`: both shown, the approval still offered; a roadmap that moved since the plan: refused; `Leave out` on an item not started, `Take back` on one left out, neither on one started, delivered or merged; the items that wait for it named; a reason holding markup and shell characters goes on standard input and is shown as text. |
| Every act (BRD-R10 to R18, R27, ADR-0028) | integration | One table over all of `ACTIONS` and `/correct`: a read-only device's POST is refused; the log line says who approved, how, and what. |

## Closing
<!-- When the last slice is merged: date, flag removal status, lessons learned. -->
