# feat(upkeep): resolve a conflict of a few lines in a short session

- **Task ID:** 2026-12-26-2130Z_none_upkeep-small-conflicts-fast
- **Spec / slice:** docs/specs/FLW-follow-main-and-corrections.md, FLW-R5, FLW-D25, FLW-D26; docs/specs/CHK-full-checks.md, CHK-R2, CHK-D9 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 15 of 59 on fix/retry-reruns-reviews, base feat/general-review-setting
- **Feature flag:** none

## Context
On this project, on 2026-12-26, five conflicts of one paragraph, or of two commands added to the same list, took the director's loop 13 to 16 minutes each. Most of it was the upkeep session running the whole check that the loop then ran again.

The loop now measures a conflict before it starts a session. Up to 3 files and 60 lines between the markers, it starts a short session: the conflict and both sides' commit titles are in its prompt, it only concludes the merge, and it is ended after 5 minutes. The loop accepts only the merge that was asked, with no conflict marker left, runs the light check and pushes. The full check is the one its stack gets (CHK-D8). Until then the branch is not ready and no new item starts from it.

A short session that fails, asks a question or runs out of time is followed by one session of the usual kind. Larger conflicts, and files deleted or renamed on one side, go to the usual session at once. The task file and the status file say which kind ran and how long. `"upkeepSmallFiles": 0` turns the short session off.

## Decisions made during the work
- To confirm: a short session's result is pushed after the light check only, which amends CHK-R7 and CHK-R8. A resolution that only the full check finds wrong stays in the mailbox until that check fails. Alternative: the loop runs the full check before the push. Recorded in CHK-D9.
- To confirm: a resolution can reach its pull request on GitHub on a full check that ran on a branch above it, never on its own tip. Alternative: the follow timer holds such a resolution. Recorded in FLW-D26.
- To confirm: a short session that asks a question is followed by the usual session, and only that one's question reaches the user. Alternative: mark the branch with the first question. Recorded in FLW-D25.
- To confirm: "the session's own model" is read as `upkeepModel`: `upkeepSmallModel` is `null` by default and follows it, at low effort. Alternative: a fixed default model.
- To confirm: the files a failed short session left untracked are moved to `refs/nbs/found-files/<session>`, said in the log, so that the usual session can start. Alternative: leave them, which holds the loop until they are removed by hand. Recorded in FLW-D25.
- To confirm: more than 20,000 characters to quote, or ten commit titles a side, are fixed limits, not settings. Recorded in FLW-D25.
- The loop's older integration tests conflict on a single line. Their homes set `upkeepSmallFiles` to 0, so they still test the usual session with the same assertions.
- The commits differ from the plan: a specs commit, five fixes, two refactors and a second specs commit, all but the first from the review, follow the four planned ones.
- Size: about 710 lines added for 300 aimed at, some 400 of them tests. The rest above the aim is the review's fixes.

## Findings
- Git quotes a file name with an accent in its lists unless `-z` is given. Read that way, such a file was never opened, and the markers left in it were not seen.
- `git stash push` exits 0 when it finds nothing it can stash. Whatever was on top of the stack before is then still there, and is not the caller's.

## Open points
- No real conflict has gone through a short session yet: the tests use a stand-in for the model. The time a real one takes will be in the task files (`upkeeps`, `startedAt` and `endedAt`).
- The time limit is seen at the loop's next step, so a session can run up to about a minute past it.
- `nbs project remove` does not look at `refs/nbs/found-files/`, as it does not at `refs/nbs/found/` (FLW-D22): files kept there go with the VM.
- `docs/todo.md` still has the question of the files a session leaves in the checkout as open for every case. It is settled here only for a short session followed by a usual one.
- The loop still displays the files in conflict as git quotes them (`failure.files`).
- The change reaches a VM at its next `provision-vm`.

## How to check
- `node --test skills/director/lib/small-conflict.test.mjs skills/director/lib/upkeep.test.mjs skills/director/lib/settings.test.mjs`: the size of a conflict, the prompt, the markers left, what follows each end.
- `node --test --test-name-pattern="FLW-D25" skills/director/director-loop.integration.mjs`: the loop on scratch repositories, from the conflict to the stack's full check, and each way back to the usual session.
- Read FLW-D25 and CHK-D9, then `chooseSession`, `checkShortResult` and `setLeftFilesAside` in `skills/director/director-loop.mjs`.

## Verification
- Typecheck and commit titles clean. Unit tests: 1892 passed, 1 skipped. Integration tests: 918 passed, and the hourly copy's, alone, 16 passed. The suites ran in parallel parts. No test-host test was run: none covers these scripts.
- Arbiter at the red-test gate: approved once two cases were added (another merge than the one asked, a local branch changed), which was done. The library code was begun while that gate was open; the tests were committed first.
- Review, three rounds by the three reviewers, the arbiter after each. Two blocking findings, both fixed with a test: markers missed in a file whose name git quotes, and an older stash taken with a session's leftovers. The last fix came after the third round, so the arbiter alone read it: nothing blocks the delivery. Its test fails on the code before the fix.
