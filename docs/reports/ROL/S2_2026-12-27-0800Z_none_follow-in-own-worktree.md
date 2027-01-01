# refactor(roles): bring delivered branches up to date in the corrector's worktree

- **Task ID:** 2026-12-27-0800Z_none_follow-in-own-worktree
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S2
- **Ticket:** none
- **PR:** none yet · Stack: 20 of 58 on fix/retry-reruns-reviews, base feat/correction-interrupts
- **Feature flag:** none

## Context
To bring a delivered branch up to date, the director's loop switched the task's checkout to it, ran the light check there and put the checkout back. Refreshes now run in one long-lived worktree of their own, `~/<project>-corrector`, on no branch, and never touch the checkout. The commit pushed is the one the check started on, then the local branch moves by compare-and-swap, unless a folder has it checked out. The checkout leaves a branch as soon as it is delivered. The light check, `checkCommand`, must therefore work in a fresh worktree: the runbook has a step to try it before the next `provision-vm`. This is slice ROL-S2 (ROL-R8, ROL-Q16, ROL-D21); it amends FLW-R4, FLW-Q4, FLW-R15's contract, CHK-Q4 and DIR's contract on `checkCommand`. Upkeep and impact sessions still run in the checkout until ROL-S3, corrections until ROL-S12.

## Decisions made during the work
- To confirm: a corrector's worktree that git can't use is renamed `~/<project>-corrector.broken-<stamp>` and made again, because it may hold someone's files (ROL-D21). What was installed in it goes with it, and it stays until removed by hand. Alternative: delete it.
- To confirm: files a check leaves in the corrector's worktree are kept, and hold the other refreshes and the stacks' full checks, but no longer the roadmap (ROL-D21). ROL-S3 brings the cleaning (ROL-R9). Alternative: clean now.
- To confirm: uncommitted changes in the checkout no longer hold the refreshes; they are kept and said (ROL-D21). Alternative: hold as before.
- To confirm: a merged branch that someone has checked out, in the checkout too, is kept when it is retired, and said (ROL-D21). Before, a clean checkout was taken off it. Alternative: keep doing so.
- To confirm: a commit on no branch, made by someone in the corrector's worktree or in the detached checkout, is kept at `refs/nbs/found/<stamp>-head` and said before the loop leaves it (ROL-D21). Alternative: stop and wait for its owner.
- To confirm: a refresh's merge skips the project's commit hooks (`--no-verify`), since what they need may not be installed there yet (ROL-D21). The base merged at a session's start keeps them. Alternative: run them, and mark the branch when one fails.
- The local branch catches up with the mailbox's when a session starts on it, if it is strictly behind: a move refused earlier would otherwise get the correction's push refused.

## Findings
- The compare-and-swap and the refusal of a branch checked out elsewhere already existed. What was wrong was the tip: it was read after the check, so a check that commits had its own commit pushed unchecked.
- A task's own worktree kept because its session left the branch was switched to that branch by the delivery, so the commits it was kept for were no longer at its HEAD. It now goes back where the session left it.
- The checkout used to go back to a branch already moved to the pushed tip, which hid a crash window: a loop killed before it wrote the task file found the right commit by luck. The file is now written first.

## Open points
- Size: about 800 changed lines before this report, for an aim of 380. Tests are about 390 of them. In the loop, about 60 are the same lines with less indentation, and the review's fixes added about 100.
- One commit more than the slice's plan: the fixes the review called for. The first commit holds all the first red tests.
- `nbs project remove` refuses a worktree whose detached commit is on no local branch. After a branch merged at an earlier tip is retired, the corrector's worktree may be in that case. The fix belongs in `ops/lib/project-remove-plan.mjs`, outside this slice.
- A project whose `checkCommand` counts on dependencies installed in the checkout fails every refresh, and each failure starts an upkeep session (ROL-Q16). The runbook's step must be done before `provision-vm` brings this to a VM.
- The test of CHK-D8 "a watcher that dies" sometimes times out waiting for a process to end, as already noted in ROL-S1's report.

## How to check
- `node --test skills/director/lib/delivered.test.mjs skills/director/lib/retire.test.mjs`: when the checkout leaves its branch, and what becomes of a merged one.
- `node --test --test-name-pattern=ROL-R8 skills/director/director-loop.integration.mjs`: the loop against a scratch mailbox, about 40 seconds.
- In `skills/director/director-loop.mjs`, read `prepareCorrector`, `refreshBranch` and `refreshDoneBranches` (the refresh), then `leaveDeliveredBranch` and `keepLooseCommit` (the checkout).
- On a VM, after `main` moved: `git worktree list` in `~/<project>` shows `~/<project>-corrector` on a detached HEAD, and the checkout's own line has not changed.

## Verification
- Unit tests: 1951 run, 1950 passed, none failed, one skipped. Typecheck: clean.
- The loop's integration tests, in parallel parts: 254 run, all passed. The director's other integration tests, before the review's fixes: all passed.
- Red tests: the arbiter asked for four changes, all made as written. It then approved three later changes to older tests, one on the condition that a pushed result is recorded before the checkout goes back, which is done.
- Review: three reviewers, 16 findings after merging duplicates, two of them blocking (a rule left untrue in FLW, and commits that could be lost on a detached HEAD). The arbiter accepted all 16 and all are fixed, each fix of behavior with a test except the order of writes around a kill, which no outside test can stop at. The reviewers did not run again after these fixes.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran: nothing here changes the system.
