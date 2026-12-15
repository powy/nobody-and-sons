# FLW: Branches follow main, and corrections are made in the VM

Scope: follow
Status: spec approved

## Goal

When the user comes to review, every branch waiting in the mailbox is up to date with `main` and with the branch it is built on, its checks passed on that state. When the user has a remark, one command sends it to the VM: the director corrects the branch before any new work, then brings the correction to every branch built on it, in order. Nothing of this runs agent-written code on the host, and none of it needs a password or a hand merge.

Seen on snacky-scaffolding (2026-12-12 to 14): 15 stacked branches, none updated after they were done; `main` reached the mailbox only by `nbs pr --sync` with a password; a reworded report on a low branch took two hand merge-downs in a scratch clone and a paused loop; a blocked task took four manual steps to resume.

## Non-goals

- Sending a refreshed branch to GitHub: `nbs pr` stays the way (a re-run pushes the new commits to the open PR, PRM-R1). Making that step lighter is its own work.
- A bot account or token that opens PRs: ADR-0015's rule on GitHub credentials is unchanged.
- How a change of `skills/director/` reaches a running VM (today: the base image only, IMG-R14). See FLW-Q9.
- Notifications to the user.
- Concurrent tasks (DIR-R6): the refresh and the corrections run only while no task session runs.
- The review interface: the remark is written from a terminal.

## Requirements

- FLW-R1: **`main` reaches the mailbox without the user.** A job of the user's account brings GitHub's `main` into each declared project's mailbox on a timer, by PRM-R3's path (fetch, check against `ls-remote`, `main.bundle`, `factory` takes it fast-forward only). It does nothing when `main` has not moved, and says in its own log why a run failed (no credential without a terminal, GitHub unreachable, a refused bundle). The user can also run it at once: `nbs pr <project> --sync` stays the action that brings `main` in on demand, now without a password (FLW-R2).
- FLW-R2: **The bundle wrappers run without a password.** The sudoers rule of the two wrappers (`nbs-take-main`, `nbs-bundle-branches`) no longer asks the user's password; nothing else changes in it (ADR-0025). `nbs pr` and `nbs review push` then ask none. Since FLW-S8 the rule also names `nbs-retire-merged` (FLW-R15; ADR-0025's amendment).
- FLW-R3: **A task starts on its base as it is now.** At each attempt's start the loop merges into the task's branch the branch it is built on (its base's tip in the mailbox while the base is unmerged, else `main`), never a rebase. This extends DIR-R10, which merged `main` only.
- FLW-R4: **Done branches follow, between tasks.** At each step with no session running, the loop looks at every done, unmerged task's branch, bases before the branches built on them. A branch whose base (the base's tip, or `main`) is not contained in it is refreshed: the base is merged in, the project's check command runs on the result, and the branch is pushed with its records (REV-R2, R3). A clean merge with a passing check uses no model.
- FLW-R5: **A refresh that needs judgment gets a small session.** When the merge conflicts or the check fails after it, the loop starts one upkeep session on that branch, on the upkeep role's model (FLW-Q5), within the quota gate. It is told what was merged and what failed, resolves that and nothing else, and answers `done` or `blocked`. Its result goes through the same check and push.
- FLW-R6: **A branch that can't follow is said, and holds only what is built on it.** After the upkeep attempts are used up, or on `blocked`, the task keeps its last pushed tip and is marked as not following, with the reason and one question. The branches built on it are not refreshed past it; every other branch and the roadmap go on.
- FLW-R7: **A remark is one file, written by one command.** `nbs correct <project> <task id>` takes the user's text (an editor, `--file`, or standard input) and writes it as a new file in `~/director/<project>/corrections/` in the VM. The loop commits it as a change from outside (DIR-R12). The same command answers a blocked task: the file is then the answer to its question.
- FLW-R8: **Corrections come first.** With a correction waiting and no session running, the loop starts no roadmap item and no refresh before it: the oldest correction first, and among corrections of one stack, the lowest branch first. A stop item in the roadmap holds roadmap items only: corrections and refreshes go on (FLW-Q2). `nbs director stop` still stops everything.
- FLW-R9: **A correction session.** One headless session on the task's branch (its base merged first, FLW-R3), given the remark, the branch's review document and the correction rules (`skills/director/CORRECTION.md`): do what the remark asks and nothing more, keep the review document true, run the checks, commit on the branch, answer `done` (with one line on what changed, or why nothing had to) or `blocked` with one question. Its attempts are counted on their own (`maxAttempts`), apart from the task's earlier ones. On `done` the branch is checked and pushed as a task's is.
- FLW-R10: **A blocked task resumes.** A correction for a blocked task returns it to work: the next session gets the question that was asked and the user's answer, with a fresh attempt count. The task then ends as any task does.
- FLW-R11: **A correction is propagated, in order.** After a correction is pushed, each done, unmerged branch built on the corrected one is brought up to it, bases first, by FLW-R4 and R5. Then, for each of them in the same order, an impact session (the upkeep role) reads the remark and the correction's diff and checks whether that branch needs the same change in its own work; it changes what does, and answers what it did (FLW-Q1).
- FLW-R12: **Every correction leaves a record.** The correction's file moves to `corrections/done/` when it ends; the task's state file keeps, per correction: the file, when, the result, the summary, the tip pushed, and the branches it was propagated to with each one's result. The host's review report lists the corrections applied since the last report and the branches that don't follow (FLW-R6).
- FLW-R13: **The host stays out of the code.** No step of this feature checks out, builds or tests a project branch on the host. The host writes one text file into the director's folder and brings `main` in; everything else happens in the VM and leaves through the mailbox's gate.
- FLW-R14 (added 2026-12-15 by the user, from S2's review; S7): **Open PRs follow their branch, for refreshes only.** When a branch with an open PR moves in the mailbox and every commit since the PR's head is the director's merge of `main` or of a base already on GitHub (no content GitHub hasn't seen), the host's timer pushes it to the PR, a fast-forward. Anything else (new work, a correction) waits for `nbs pr`. Never a new PR.
- FLW-R15 (added 2026-12-15 by the user, from S2's review; S8 since FLW-D14): **A merged branch is retired.** Once a done task counts as merged (FLW-D12), the loop marks it merged, stops following it, and removes its local branch and worktree, with no message from the host (FLW-D14); the host removes the mailbox's branch.

## Constraints

- Node, built-in modules only; every script that changes something has `--dry-run`; functional style (ADR-0002, `docs/conventions.md`).
- A pushed branch is never rebased or force-pushed (ADR-0017); the mailbox's gate is unchanged.
- No GitHub credential in a VM or with `factory`; no git process of the user in the mailbox (ADR-0015).
- Quota rules are the script's: every session this feature starts passes the quota gate first (DIR-R2).
- Text from the user reaches a session as a file's path, never pasted into a command line.
- The loop's long contracts are written as tables and test names, not as paragraphs: this spec stays short.

## Open questions

Ordered by the cost of a wrong default.

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| FLW-Q1 | After a correction, is each dependent branch read by a session, or only merged and checked? | A session per dependent branch, always, on the upkeep model: a remark says what the user wants, which the tests don't know. A plain refresh after `main` moved gets a session only on a conflict or a failing check. | Sessions spent for nothing on unrelated branches (about one small session per branch above the corrected one); or, without them, a remark applied to one branch and silently missed above it. | Yes: a session on every dependent branch after a correction (user, 2026-12-15) | A remark missed on a branch above costs more than the small sessions. |
| FLW-Q2 | Does a stop item in the roadmap hold corrections and refreshes too? | No: it holds new roadmap items only. | A director the user meant to freeze keeps changing branches; `nbs director stop` is then the way. | No: a stop item holds new roadmap items only (user, 2026-12-15) | Corrections are the priority; `nbs director stop` freezes everything. |
| FLW-Q3 | Does the check command run on every refreshed branch? | Yes, each one, before its push. A stack of 15 costs 15 check runs each time `main` moves, without any model. | Without it, a branch that no longer passes is offered for review; with it, a long check holds the next task for that time. | | |
| FLW-Q4 | Where does a refresh run? | In the checkout, between tasks (its dependencies are installed there). | A refresh leaves the checkout dirty and the next task can't start: the loop must put it back, as it does for a merge. | | |
| FLW-Q5 | Which model for the upkeep role (conflicts, failing checks, impact)? | `upkeepModel: "sonnet"`, `upkeepEffort: "low"`; the correction session uses the task role's. Haiku is cheaper but a wrong conflict resolution in a 15-branch stack costs more than it saves. | Quota spent, or merges resolved badly. | `upkeepModel: "sonnet"`, `upkeepEffort: "medium"` by default, changed in `settings.json` (user, 2026-12-15) | A merge resolved or propagated badly costs more than the effort saved. |
| FLW-Q10 | Which checks does a refresh or a correction run? | The project's `checkCommand`, as after a task (DIR-R8). Which checks belong in it is the project's choice, outside this spec. | A heavy command (end-to-end tests) run on every branch of a stack at each move of `main`. | The check command as the loop runs it after a task. When the heavy checks run (end to end) is decided later; an idea to study then: slices run the fast checks, and a last slice of each feature runs the full checks and its review (user, 2026-12-15) | The heavy checks may cost too much to run on every slice. |
| FLW-Q6 | May a correction target a task whose branch is already merged? | Yes: the work goes on in the same branch (PRM-R4), and `nbs pr` opens a new PR for it. | The user must add a roadmap item for every late remark. | | |
| FLW-Q7 | How often does the host bring `main` in, and with which credential? | Every 10 minutes; the checkout's `origin` must be fetchable without a terminal (`gh`'s credential helper, or a key loaded in the session's agent). A run that can't fetch says so and changes nothing. | After a reboot with no key loaded, `main` stops following until the user notices; the review report should say when the last sync was. | | |
| FLW-Q8 | A correction arrives while a task runs. | It waits for that session's end, then goes first. | A long task delays the correction by up to `taskHours`. | | |
| FLW-Q9 | How do these changes reach a running VM? | Not by this spec. The director's files reach a VM only through its base image (IMG-R14); until provisioning delivers them, they are copied by hand as on 2026-12-12. | The feature is merged and no running VM has it. A small change to `provision-vm`, made first, would remove the hand copy. | `provision-vm` brings the director's files, built first as a standalone task (VM-R18; user, 2026-12-15) | No hand copy: each slice reaches a VM with stop, provision, start. |

## Decisions

- FLW-D1 (by: me, 2026-12-15): branches follow `main` between each task, not only "before the review" and not only at a task's start; the director updates the existing branches and resolves the conflicts. Why: the user has little review time, and a branch must be mergeable when they arrive. Changes DIR-R10 and the prepare-review item of `docs/todo.md`. ADR: none
- FLW-D2 (by: me, 2026-12-15): a remark from the review is corrected in the VM, never on the host. Why: no agent-written code runs under the user's account; the mailbox stays the only way out. ADR: none
- FLW-D3 (by: me, 2026-12-15): corrections run before any new roadmap item, and each is propagated by checking its impact on every dependent branch, in order. Why: a remark left unapplied makes the stack above it wrong; new work on top of it is wasted. ADR: none
- FLW-D4 (by: me, 2026-12-15): the two bundle wrappers run without a password. Why: every pull asked for a terminal and a password, so nothing could bring `main` in unattended (`docs/todo.md`, 2026-12-14). ADR: [ADR-0025](../adr/0025-bundle-wrappers-without-a-password.md) (proposed)
- FLW-D8 (by: me, 2026-12-15): no PR is opened automatically. A branch is "PR ready" in the mailbox: its review document carries the PR's title (its first line) and description (its Context), in the project's format (DIR-D23), and stays true after a refresh or a correction (FLW-R9). Why: the review will soon happen apart from GitHub; opening the PR stays the user's act. ADR: none
- FLW-D9 (by: me, 2026-12-15): the timer is the simple way to bring `main` in, kept with an action to do it on demand; a hook that pushes an updated `main` as soon as it changes is planned later (`docs/todo.md`). Why: a timer is enough to start, a hook removes the wait. ADR: none
- FLW-D10 (by: me, 2026-12-15): the requirements and the six slices are approved, with the defaults of FLW-Q3, Q4, Q6, Q7 and Q8; `provision-vm` delivering the director's files and no longer copying the project kit into the checkout is built first, as a standalone task (FLW-Q9). ADR: none
- FLW-D11 (by: agent, 2026-12-15, from S1; tests approved by the user): the timer runs every 15 minutes a separate entry, `ops/sync-main.mjs`, over every project with a checkout, not `nbs pr --sync` (which also lists the merged branches and needs a project); the sync does nothing when the mailbox's `main`, read from its files, is GitHub's, for `nbs pr --sync` too; only the unattended run uses `sudo -n`, so `nbs pr` still works on a host whose rule is older than ADR-0025. Why: the same shape as the review and prune timers; a fetch every 15 minutes costs nothing and keeps the director at most 15 minutes behind. Alternative: hourly, or `nbs pr --sync` with no project. ADR: none
- FLW-D12 (by: user, 2026-12-15, from S2's review, amends PRM-D5): a branch the director refreshed after `nbs pr` sent it can be merged on GitHub at its earlier tip; main then never has its tip. So each task records `workTip`, the tip of its last push carrying its own work (a refresh never changes it), and a done task counts as merged once its work tip (or its tip) is in `main`: in the loop (what waits for it starts, it is never refreshed again, it no longer counts as unreviewed) and in the host's review report. `nbs pr --sync`'s listing calls a merged branch whose commits since its merged head are all merges plainly merged (nothing to send). Known limit: a merge commit whose conflict resolution carries content (S3's upkeep) is not work by this test: S3 moves `workTip` when its session resolves one. Why: no new channel; the 15-minute sync of S1 is enough. Alternatives: compare content (`git merge-tree`, git 2.38 on every VM and the host, more work per branch); ignore merge commits alone (hides a conflict's resolution). ADR: none
- FLW-D13 (by: user, 2026-12-15, from S2's review, narrows PRM-D4): open PRs are updated without a command, but only by refreshes (FLW-R14), and a merged PR retires its branch in the VM (FLW-R15); both in a new slice, S7, after S2. Why: the user wants open PRs to stay up to date without a command; a push to a PR runs its CI with the repo's secrets, so no content GitHub hasn't seen goes there unreviewed. Alternatives: every branch move pushed (agent code reaches CI unreviewed); none (PRs go stale until `nbs pr`). ADR: none
- FLW-D14 (by: user, 2026-12-15, at S7's start): S7 is split. S7 makes open PRs follow (FLW-R14, host only). S8 retires merged branches: the VM tidies up on its own detection (FLW-D12's work tip in `main`), so no host-to-VM message is needed; the host deletes the mailbox's branch through a new wrapper and sudo rule, shown to the user for approval. Why (confirmed by the user): smaller PRs to review, and S2 already gives the VM the fact that a branch is merged. Alternative: one S7 with both; keeping the host's message. ADR: [ADR-0025](../adr/0025-bundle-wrappers-without-a-password.md)'s amendment
- FLW-D15 (by: agent, 2026-12-15, from S7, to confirm): the timer follows a PR through its branch on GitHub (`git ls-remote origin`), not `gh`. A branch on GitHub whose tip isn't in `main` stands for its open PR, so the timer needs no `gh` token unattended, only the SSH key S1 already uses. "Only the director's merges" is checked on content: every commit the mailbox's tip adds beyond GitHub's refs must be a two-parent merge whose tree is `git merge-tree --write-tree`'s clean merge of its parents (git 2.38 or later; the host has 2.43). The VM is not trusted, and a merge commit can hold any tree. Why: nothing GitHub hasn't seen reaches a PR's CI, and no second credential is needed. Alternatives: `gh pr list` (a token unattended); trusting parent counts or messages (a crafted merge would pass). ADR: none
- FLW-D16 (by: user, 2026-12-15, from the S7 review): a commit the timer pushes is also in the director's exact form, not only its content: headers exactly `tree`, `parent`, `parent`, `author`, `committer` (no signature, no `encoding`); message exactly `Merge branch '<base>' into <branch>` and one newline, `<base>` being `main` or a branch both on GitHub and in the mailbox, `<branch>` the branch pushed; author and committer (name and email, dates aside) those of the committer of the branch's tip on GitHub, the commit the user sent. A held branch is said once per mailbox tip (user's choice: a PR shouldn't wait silently, and a line every 15 minutes is noise). Why: a commit's message and identity are text the VM wrote; a project's CI may run a commit message as code with the repo's secrets, and "Fixes #N" closes an issue once merged. Alternatives: the director's identity in the host config (one more setting to keep right); held branches said every run, or not by the timer. ADR: none
- FLW-D17 (by: user, 2026-12-15, at S8's start): the host's wrapper deletes a mailbox branch whose tip is in `main`, or whose commits beyond `main` are only clean merges with nothing of their own; the `nbs-sync-main` timer runs it; in the VM a retired task gets an optional `merged` field, its state staying `done`. Why (confirmed by the user): nothing deleted holds content `main` lacks, a branch refreshed after it was sent included; no command to remember; every reader of `done` keeps working. Alternatives: the tip in `main` only (a branch refreshed after it was sent would stay); only on `nbs pr --sync`; a new state `merged` (every reader of `done` to change). Known limit: a stacked branch refreshed with its base just before that base is retired carries `Merge branch '<base>'`, which FLW-D16 accepts only for a base still in the mailbox: S7 holds it once, said, until the next `nbs pr`. ADR: [ADR-0025](../adr/0025-bundle-wrappers-without-a-password.md)'s amendment
- FLW-D5 (by: agent, to confirm): the refresh is the loop's own work with plain git; a model runs only on a conflict, a failing check, a correction or its impact check. Why: DIR-D1 (a script sequences, a model only where judgment is needed); the director is a script and each session starts fresh, so no context is carried. ADR: none
- FLW-D6 (by: agent, to confirm): one file per remark in `corrections/`, for a done task and for a blocked one alike; the task's state says which it is. Why: one channel and one command for everything the user tells the director about a task; REV-D12's "the answer goes in `roadmap.md`" had no reader in the loop. ADR: none
- FLW-D7 (by: agent, to confirm): PRM-R8 ("the host never writes into a VM") is narrowed to what DIR-R12 already does: the host writes the user's own text files into the director's folder, never code and never the checkout. ADR: none

## Rejected alternatives

- Refreshing branches on the host (`nbs review prepare`, the earlier plan): rejected because the host would merge, and to be sure of the result, run agent-written code under the user's account.
- The user pushing a fix commit to the PR on GitHub: rejected because only `main` enters the mailbox (PRM-D3); the mailbox's branch then lags GitHub's and `nbs pr` refuses the stack (2026-12-14).
- A long-lived model session as the director, with subagents for merges: rejected by DIR-D1; a script step costs nothing and can't forget a branch.
- Refreshing only when the user asks: rejected because the point is that nothing waits for the user.
- A sudoers rule without a password for `take-main` alone: rejected because `nbs pr` would still ask one for the branches' bundle, which gives nothing the user's group membership doesn't already read.

## Slices

Feature flag: none — each slice is usable alone, or changes nothing until its input exists.

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| FLW-S1 | The wrappers without a password; the timer that brings `main` into each mailbox | FLW-R1, R2 | usable alone | [#246](https://github.com/powy/nobody-and-sons/pull/246) | none | merged |
| FLW-S2 | The base merged at a task's start; done branches refreshed between tasks when the merge is clean and the check passes; a branch that can't is marked and holds what is built on it | FLW-R3, R4, R6 | usable alone (no model) | [#247](https://github.com/powy/nobody-and-sons/pull/247) | [report](../reports/FLW/S2_2026-12-15-0826Z_done-branches-follow-main.md) | merged |
| FLW-S3 | The upkeep session for a conflict or a failing check; its settings | FLW-R5 | usable alone | | | todo |
| FLW-S4 | Corrections in the loop: the folder, the priority, the correction session and its rules, a blocked task resumed, the record; propagation by S2 and S3 | FLW-R8, R9, R10, R12 (VM side) | nothing happens without a file in `corrections/` | | | todo |
| FLW-S5 | `nbs correct`; the review report lists corrections and branches that don't follow | FLW-R7, R12 (host side), R13 | usable alone | | | todo |
| FLW-S6 | The impact session on each dependent branch after a correction | FLW-R11 | usable alone | | | todo |
| FLW-S7 | Open PRs follow their branch, for refreshes only (FLW-D13) | FLW-R14 | usable alone; built next after S2 | [#248](https://github.com/powy/nobody-and-sons/pull/248) | [report](../reports/FLW/S7_2026-12-15-0909Z_open-prs-follow-refreshes.md) | merged |
| FLW-S8 | A merged branch retired: in the VM by the loop itself, in the mailbox by the host through a new wrapper (FLW-D14) | FLW-R15 | usable alone (`install-host` again for the wrapper) | [#250](https://github.com/powy/nobody-and-sons/pull/250) | [report](../reports/FLW/S8_2026-12-15-1100Z_retire-merged-branches.md) | in review |

### Slicing rationale

S1 is the host's part and the precondition of everything: without it the VM never sees a new `main`. S2 is the simplest complete path in the VM, with no model and no new file format: it already removes the hand merge-downs whenever merges are clean. S3 adds the judgment S2 leaves marked. S4 builds corrections on that walk, usable by writing the file over SSH, so the loop's side is tested before the command exists; S5 adds the command and the report. S6 comes last because it depends on FLW-Q1 and only adds sessions to a path that already works. S7 was added from S2's review (FLW-D13) and comes right after S2: S2's refreshes move sent branches ahead of their PRs, which S7 brings to GitHub. S8 was split from it (FLW-D14): it needs a new root-run wrapper and its sudo rule, a separate review.

## Contracts

### The sync of `main` (S1)

| Item | Contract |
|---|---|
| Sudoers rule | `/etc/sudoers.d/60-nbs-bundles`: `<user> ALL=(factory) NOPASSWD: /opt/nbs/bin/nbs-take-main, /opt/nbs/bin/nbs-bundle-branches` (ADR-0025); since S8 also `, /opt/nbs/bin/nbs-retire-merged` (ADR-0025's amendment) |
| The run | `node ops/sync-main.mjs [--host <name>] [--dry-run]`: every declared project with a checkout; nothing done when the mailbox's `main` (read from its files) is GitHub's; `sudo -n` for the take, git with no terminal prompt and ssh in batch mode; one line per project that moved or failed; exit 1 when any failed |
| User units | `~/.config/systemd/user/nbs-sync-main.{service,timer}`: oneshot, `OnCalendar=*:0/15`; installed by the `sync-main-timer` step, last of `nbs factory init` and `update`; not on the old layout |
| Its log | `journalctl --user -u nbs-sync-main`; a failed run shows in `systemctl --user --failed` |
| One sync at a time | `exchange/<project>/to-vm/sync.lock` (the user's drop, next to `main.bundle`) (the pool lock's form), taken by every sync of the project, the timer's and `nbs pr`'s; never waited on: the second says "another sync … is running" and changes nothing (the timer then counts the project as done) |
| SSH | the user's `GIT_SSH_COMMAND`, `GIT_SSH` or `core.sshCommand` is kept; otherwise `ssh -o BatchMode=yes` |

### Done branches follow (S2)

| Item | Contract |
|---|---|
| A task's start (FLW-R3) | after the switch, `git merge --ff --no-edit -m "Merge branch '<base>' into <branch>" origin/<base>`, `<base>` the attempt's base (`main`, or the unmerged branch it stacks on); said `<id>: <base> merged into <branch>`; a conflict is aborted and the prompt says to merge `origin/<base>` first (DIR-D20 otherwise unchanged) |
| When a refresh runs (FLW-R4, Q4) | in a step with no session running and no stop requested, before the next item is chosen; in the checkout, which is put back on the branch it was on, clean |
| What it does | for each done, unmerged task in order (bases first, else by first start): the base its branch follows (its stack base while that task is unmerged and pushed, else `main`); when `origin/<base>` is not in `origin/<branch>`: merge it (the message above), the check command on the result (FLW-Q3), push, the records of REV-R2, R3 (the check's output appended to the last attempt's `.check.log`); said `<id>: <base> merged into <branch>, checked and pushed`; `--dry-run`: `(dry run) <id>: would merge <base> into <branch>` |
| Merged (FLW-D12) | a done task is merged when the mailbox's `main` has its branch's tip, or its `workTip` (its `tip` when it has none); the host's review report reads both the same way in the staging repo; `nbs pr --sync` lists a merged branch with only merge commits since as merged |
| Task state, new fields | `workTip` (FLW-D12): the tip of the last push of the task's own work (the loop's push of a done attempt), kept by refreshes; `followedAt` (ISO time of the last refresh pushed, or of a mark cleared); `notFollowing`: `{"base", "tip", "baseTip", "reason", "question", "at"}` while the branch can't follow (FLW-R6): the base, the branch's and the base's tips tried, why (the conflicting files, or the check's failure), one question; removed once the branch follows. `base` becomes `main` when the stack base was merged. The task stays `done`: its `tip` is the last one pushed |
| A branch that can't follow | the merge aborted, the local branch reset to its tip, said `<id>: <branch> can't follow <base>: <reason>`; not tried again until the branch or the base moves; the branches built on it get nothing new from it |

### Open PRs follow (S7)

| Item | Contract |
|---|---|
| When | in each `nbs-sync-main` run, for each project after its sync of `main` (FLW-R1), taking the sync's lock again (held by `nbs pr`: skipped until the next run); a sync that failed or found the lock held skips it. An unexpected error in one project is its failure; the others go on |
| Which branches | `git ls-remote <origin's push URL> 'refs/heads/*'` from the user's checkout (that URL checked as the project's repo, the one pushed to); merged means in GitHub's `main`: every branch on GitHub other than `main`. With none whose tip is outside `main`, nothing more is done (no bundle). Otherwise their mailbox tips are read from the mailbox's ref files (as the user, group `factory`); when the staging repo has every one, they are judged there with no bundle; else one fresh `branches.bundle` (ADR-0015's wrapper, `sudo -n`) into the staging repo; the candidates are the branches on GitHub and in the mailbox at different commits, less those whose GitHub tip is in `main` (merged) |
| Refresh-only (FLW-D15, FLW-D16) | GitHub's tip is an ancestor of the mailbox's tip, and every commit of `git rev-list --parents <tip> --not <known>` (`known`: GitHub's tips of `main` and of the branches also in the mailbox, as the staging repo has them, plus each tip pushed in this run) is, in this order: a two-parent merge; whose tree is `git merge-tree --write-tree --no-messages <parent1> <parent2>`'s (exit 0; run without the user's or the system's git config, `merge.directoryRenames=conflict`); in the director's exact form (FLW-D16). Anything else, a commit git can't read or merge included, or more than 200 added commits, holds the branch, with the first offending commit's reason |
| The push | `git push --no-recurse-submodules <origin's push URL> <tip>:refs/heads/<branch>` from the staging repo (hooks off), a fast-forward, never forced; the checkout is untouched. The branches are tried again until a pass pushes nothing, so a stack follows in one run; a branch whose push failed isn't tried again in that run |
| What it says | one line per branch pushed (`<project>: <branch> on GitHub brought up to <sha12> (only the director's merges)`); a held branch once per mailbox tip (`… not brought up to date: <reason>; send it with nbs pr <project> <branch>`), the tips said kept in `<workspace>/follow-held.json`; a failure is an error line and fails the run |
| Dry run | `node ops/sync-main.mjs --dry-run` lists the steps; no bundle, no push |

### Merged branches retired (S8)

| Item | Contract |
|---|---|
| In the VM: when, which | in the loop's step that refreshes done branches (no session running), every done task that counts as merged (FLW-D12) and has no `merged` field yet |
| In the VM: the task's file | `tasks/<id>.json` gets `"merged": "<ISO time>"` (FLW-D17); `state` stays `done`. A task with `merged` counts as merged with no git check, and is never refreshed or retried again |
| In the VM: the branch | its worktree (`<worktrees>/<id>`), when one is left, removed when clean, else kept and said. The local branch deleted when its tip is in `origin/main` or in the task's recorded tip; the checkout, when it is on that branch and clean, first leaves it (`git switch --detach`). Otherwise the branch is kept, said (`<id>: <branch> kept: <reason>`). The mailbox is never touched from the VM. One line: `<id>: merged; <branch> retired` |
| The host's wrapper | `/opt/nbs/bin/nbs-retire-merged <project>`, run as `factory` through `sudo -n` (the rule `60-nbs-bundles` lists it with the two others, `NOPASSWD`; installed by `install-host`), running `ops/factory-retire-merged.mjs` with the same guards as the bundle wrappers (empty environment, the mailbox opened as factory's, hooks off, no config but the mailbox's) |
| Which mailbox branches | every `refs/heads/*` but `main` whose tip is an ancestor of the mailbox's `main`, or whose commits beyond it (`git rev-list --parents <tip> --not refs/heads/main`, at most 200) are all two-parent merges whose tree is `git merge-tree`'s clean merge of their parents (FLW-D15's content check; FLW-D17) |
| How | `git update-ref -d refs/heads/<branch> <tip>`: a branch pushed meanwhile is kept. Branches on GitHub are never touched |
| When | in each `nbs-sync-main` run, after the open PRs follow, for each project whose sync went through |
| What it says | the wrapper prints one line per branch retired, `retired <branch> <sha12>`; the timer says `<project>: <branch> retired from the mailbox (merged, <sha12>)`. A failure (git can't read the mailbox) is an error line and fails the run; a branch kept, a crafted commit git can't merge again included, is not said. Until `install-host` has installed the wrapper, each run says `<project>: merged branches not retired: … (run install-host again)` and goes on |
| Dry run | `node ops/sync-main.mjs --dry-run` lists the step; the VM's `--dry-run` says what it would retire and moves no ref nor file: to see a merge made since the last fetch, it fetches the mailbox's `main` as objects only (`git fetch --refmap= --no-write-fetch-head --no-auto-maintenance`), the one fetch a dry run makes |

To be written as tables with each slice, not here: the correction file's name and form (S4), the task state's fields of S4, the settings `upkeepModel` and `upkeepEffort` (S3), `nbs correct`'s arguments (S5). Changed with them: DIR-R10 and DIR-R11 (a blocked task resumes), REV-D12 and REV-Q6, PRM-R8, PRM-D8.

## Test plan

| Requirement | Level(s) | Tests |
|---|---|---|
| FLW-R1 | unit, integration | the sync's plan; nothing done when `main` hasn't moved; a failed fetch said, nothing changed (local bare repos for GitHub, a stub wrapper) |
| FLW-R2 | unit (test host deferred: none covers the wrappers yet, and the test host runs the old layout) | the sudoers text, checked by `visudo -c` at install |
| FLW-R3 | integration | a new attempt on a stacked branch merges its base's later commits |
| FLW-R4 | unit, integration | the order (bases first); which branches need a refresh; merge, check, push and records against a stub check command |
| FLW-R5 | integration | a conflict and a failing check each start one upkeep session (stub `claude`); the gate asked first |
| FLW-R6 | unit, integration | the mark and its question; branches above wait, others go on |
| FLW-R7 | unit, integration | `nbs correct` writes the file whole, from an editor, a file and standard input; refuses an unknown task |
| FLW-R8 | unit | a correction before any item; lowest branch first; a stop item doesn't hold it |
| FLW-R9 | integration | the correction session's prompt, its own attempt count, check and push |
| FLW-R10 | integration | a blocked task resumed with its question and the answer |
| FLW-R11 | integration | each dependent branch refreshed then read, in order |
| FLW-R12 | unit, integration | the record in the task state; the report's lines |
| FLW-R13 | review | no host step checks out or runs a project branch |
| FLW-D12 | unit, integration | the work tip; a branch refreshed after it was sent and merged at its earlier tip: merged in the loop (not refreshed again, what waits for it starts), not waiting in the host's report, plainly merged in `nbs pr --sync`'s listing |
| FLW-R14 | unit, integration | the candidates; refresh-only (a clean merge, new work, a resolved conflict, an octopus, a merge with a change of its own); a refreshed branch pushed to GitHub; a stack in one run; merged, unsent and GitHub-ahead branches left alone; no bundle without a branch to follow; the dry run (`pr-follow-plan.test.mjs`, `pr-follow.integration.mjs`) |
| FLW-R15 | unit: `ops/lib/retire-plan.test.mjs` (which branches, the lines), `skills/director/lib/retire.test.mjs` (the task's field, the branch's fate), `bundle-wrappers.test.mjs` (the rule lists the third wrapper); integration: `ops/lib/retire.integration.mjs` (the wrapper's work in a scratch mailbox), `director-loop.integration.mjs` (the VM's retirement) | |

## Closing
