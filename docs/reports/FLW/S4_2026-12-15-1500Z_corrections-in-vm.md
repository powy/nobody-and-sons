# feat(director): run the user's review corrections in the VM, before anything else

- **Task ID:** 2026-12-15-1500Z_corrections-in-vm
- **Spec / slice:** [docs/specs/FLW-follow-main-and-corrections.md](../../specs/FLW-follow-main-and-corrections.md), slice FLW-S4
- **Ticket:** none
- **PR:** base: main
- **Feature flag:** none

## Context
FLW-S4 (FLW-R8, R9, R10, R12): a review remark becomes one file in the director's `corrections/` folder; the loop runs it, before refreshes and the roadmap, as a new attempt of its task in a session that follows `CORRECTION.md`. Writing the file from the host (`nbs correct`) is S5; propagating a correction to the branches stacked on it is S6.

## Decisions made during the work
- FLW-D19 (the user's answers, 2026-12-15): a correction is an attempt of its task, not a new kind of session; the file name carries the task id; a merged task's correction is new work on a new branch.
- A merged task's correction: task `<id>-fix-<n>` on `fix/<id>-<n>`, from main, `correctionOf` the merged task, whose own record names it, so its retries stay on the same new task. A second correction of the same merged task takes the next `n` (approved with the tests).
- A correction's failures are counted among its own attempts only: a blocked task resumed by its answer starts a fresh count, and the task's earlier failures never block a correction.
- A pending correction holds the rest of its step even when it can't start (the gate closed, a checkout problem): nothing else would be fair to the user's remark, which is the most recent decision. From the review: it also holds every new start while other sessions run, so with several tasks at once the running ones drain and it goes next, its retries with it.
- A blocked task's question is kept on its correction's attempts (`resumes`): a failed attempt leaves the task waiting, and the retry still needs the question the remark answers.
- Refused files (a name that isn't a correction's, a task never started) are moved aside in the same step and the roadmap goes on: they take no session.

## Findings
- The approved refusal test checked that the whole director folder was clean right after a step that also started a task, whose stub session had already answered: narrowed to `corrections/` with the user's approval.
- A new fix task could have taken a roadmap item's id or branch (its commits on another task's branch), and a loop dying between the new task and the merged task's record would have made a second one: the id skips every task's and item's, and the new task is found again by its attempts.
- A file name sent twice would have run twice and replaced the first in `done/`: it is refused, and nothing in `done/` or `refused/` is ever replaced.

## Open points
- A correction of a task running when it arrives waits for that session's end (FLW-Q8's default).
- For S5: `nbs correct` writes the file under a dot name, then renames it (dot files are skipped, so a half-written remark never runs), and refuses a task whose branch is already in GitHub's main but not yet in the mailbox (the loop would still correct the old branch).
- Left minor (review ledger): a correction file deleted while its task waits lets the roadmap re-run the task without it; a correction that can never start holds the loop without a count; the prompt's stack and conflict lines are shared with the task prompt by copy.
- Reaching the VMs: `provision-vm` brings `CORRECTION.md`, `lib/corrections.mjs` and the new loop.

## Verification
Unit tests (1634) and the typecheck pass; the director's loop integration tests (108) pass, with the gate's and the host's review report. The other integration suites fail only where this worktree has no host config (`config/hosts/<host>.json`: prune-runs, `nbs review prepare`), as on main. Review: two rounds; two blocking findings accepted and fixed (a retried correction losing the blocked task's question; a retry restarted through the roadmap with two tasks at once), fourteen minor ones fixed, four left (review ledger).
