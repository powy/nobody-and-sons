# feat(roles): check a blocked branch again when its base moves

- **Task ID:** 2027-01-01-2031Z_none_recheck-on-base-move
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S5
- **Ticket:** none
- **PR:** none yet · Stack: 24 of 59 on fix/retry-reruns-reviews, base feat/every-correction-interrupts
- **Feature flag:** none

## Context
A branch whose full check failed for a reason outside it, such as a broken test on `main`, stayed blocked until the user answered, even once its base was repaired. Now, when the base moves, the loop merges it into the commit last checked and runs the full check once, without a session. A pass makes the task or the correction done and pushes it. A fail leaves it blocked and its branch untouched. The same base commit never triggers a second re-check, and a task blocked on a question is never re-checked. This is slice ROL-S5 (ROL-R7, ROL-D26).

## Decisions made during the work
All are recorded in ROL-D26.

- To confirm: a merge conflict, a push that fails for a moment or a check that couldn't be run uses up the one re-check of that base commit. The branch then waits for the next move of its base, or for an answer. Alternative: try again at each step, with a full check each time.
- To confirm: a re-check runs only when no session runs, after the refreshes and before the next item, one a step. Alternative: after the next item, which delays it by a whole session.
- To confirm: the merge is made in memory, in no folder, and the local branch moves only once the result is pushed and recorded. Alternative: merge in the corrector's worktree, which a file left there can hold.
- To confirm: the push of a re-check skips the project's pre-push hook, which would run on the files of the checkout, at another commit. A gate that a project keeps only in that hook never sees this push; the full check is what judges it.
- To confirm: a re-check is recorded as an attempt without a session, and a later one takes its place, so that the task's file doesn't grow with each move of `main`. Alternative: a field on the blocked attempt.
- To confirm: a task blocked before this change recorded no commit to check again, so it still waits for its answer.

## Findings
- A push that lands while its record is lost (the loop killed, the connection cut) was the one blocking finding of the reviews. The next re-check built another merge commit, the mailbox refused it, and the task ended blocked on a question. The loop now starts again from what it had pushed, if only its own merges of the base are on top.
- A merge commit's default title is not enough to know it as the loop's: one made by hand with another branch has the same form. The branch named must be the task's base or `main`.

## Open points
- Size: about 300 changed lines of code and documents and 520 of tests before this report, above the aim of 300 in all. The tests play each way a re-check can end, on a task and on a correction, and each place where its end can be lost.
- Three commits more than the slice's plan: the new module's entry in the VM's base image, and two for what the reviews found.
- The times report counts a re-check as an attempt, with its duration.
- After an ordinary correction, the loop still records the corrected task before the impacts it causes: a file that can't be written at that moment loses an impact. Only the re-check is protected here.
- Not tested: that an end kept in memory with an impact is saved at the next step of the same process (the tests restart the loop), and the disk cleanup while an end can't be written. In that case the log also repeats at each step that an impact session will check the branches.
- "Re-check" is proposed for the glossary, which this change leaves alone.
- The test "DIR-R16: when the checks' runner dies" can fail when the machine is busy. It failed once in a parallel run, then passed three times alone and in the last parallel run.

## How to check
- `node --test skills/director/lib/recheck.test.mjs`: when a re-check is due, and how it is recorded.
- `node --test --test-name-pattern="ROL-R7" skills/director/director-loop.integration.mjs`: the loop against a scratch mailbox.
- Read `nextRecheck` and `recheckEnded` in `skills/director/lib/recheck.mjs`, then `recheckTip`, `recheck` and `saveRecheck` in `skills/director/director-loop.mjs`. `recheckTip` deserves the most attention: it decides which commit may be delivered without a review.

## Verification
- Unit tests: 2093 run, 2092 passed, none failed, one skipped. Typecheck: clean.
- The loop's own integration file, run in four parallel parts on the final code: 330 of 330 passed.
- Red tests: the arbiter asked for four more, all added. All the ROL-R7 tests failed on the old code, except "no re-check while a session runs", which that code satisfies by nature.
- Review: eight findings, one blocking. Seven were fixed and one rejected (the glossary). The risk and correctness reviewers then read the fixes: nothing blocking, five minor findings, all fixed. The arbiter found nothing blocking open.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran: nothing here changes the system.
