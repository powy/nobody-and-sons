# feat(follow): retire merged branches from the VM and the mailbox

- **Task ID:** 2026-12-15-1100Z_retire-merged-branches
- **Spec / slice:** [docs/specs/FLW-follow-main-and-corrections.md](../../specs/FLW-follow-main-and-corrections.md), slice FLW-S8
- **Ticket:** none
- **PR:** base: main
- **Feature flag:** none

## Context
FLW-S8 (FLW-R15): a merged branch is retired, in the VM by the loop on its own detection, in the mailbox by a third factory wrapper that the `nbs-sync-main` timer runs. The user chose the rules at the start (FLW-D17): what the host may delete, when, and how the task's file shows it.

## Decisions made during the work
- The VM retires before it refreshes the done branches: the refresh puts the checkout back on the branch it started on, which retirement may have just deleted.
- In the VM, nothing is deleted that holds anything alone: a local branch only when its tip is in `origin/main` or in the task's last push; a left worktree only when it is on the task's branch or its HEAD is in one of those. Otherwise it is kept and said, and the task is retired all the same (never looked at again).
- The host's wrapper decides by itself which branches go (no branch argument): fewer inputs for a process run as `factory` without a password.
- FLW-D15's content check became one module (`merge-check-io.mjs`) for S7's push and S8's deletion, with one 200-commit cap.
- The VM's dry run fetches the mailbox's `main` as objects only (no ref, no `FETCH_HEAD`, no maintenance), the one fetch a dry run makes: without it, a merge made since the last fetch is invisible and the dry run says it would refresh a merged branch.
- ADR-0025 is amended rather than a new ADR: it is still proposed, and the third wrapper changes its premise ("the wrappers give the user less than they have"): deletion is new, bounded by the content check and a compare-and-swap.

## Findings
- `git worktree remove` without `--force` refuses a worktree with changes but not one whose detached HEAD holds commits no branch has; the loop already kept such worktrees when an attempt ends (`settleRunning`), and the first version of retirement would have removed them. `prepareWorktree` (S6) has the same hole before a new attempt (backlog).
- Two approved tests in `bundle-wrappers.test.mjs` also pinned the list of wrappers; they were updated to name the third, a direct consequence of the approved rule.
- An engine deployed before `install-host` reruns has no wrapper: the timer now says so once per project and goes on, instead of failing every 15 minutes.

## Open points
- After merging: run `install-host` (it installs `/opt/nbs/bin/nbs-retire-merged` and the three-wrapper sudo rule, checked by `visudo -c`), then `provision-vm` for each VM to bring `lib/retire.mjs` and the new loop.
- A stacked branch refreshed with its base just before that base is retired is held once by S7, said (FLW-D17, known limit).
- Tests not yet written: the compare-and-swap against a concurrent push, the 200 cap against real git, `origin/main` unmoved by the dry run's fetch.

## Verification
Unit tests (1606), typecheck, and 225 integration tests (retire, pr-follow, pr-follow-review, sync-main, sync-main-lock, pr-sync, pr, pr-batch, pr-merged, review, director-loop, director-gate, director-flags) pass. Review: three blocking findings accepted and fixed (a detached worktree's commits could be lost; the content check duplicated; ADR-0025 contradicted silently).
