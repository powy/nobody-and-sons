# feat(director): a review document and a checks record for every pushed branch

- **Task ID:** 2026-12-09-1536Z_rev-s1-review-copy
- **Spec / slice:** docs/specs/REV-continuous-review.md, REV-S1 (REV-R2, R3)
- **Ticket:** none
- **PR:** to open · base: main
- **Feature flag:** none

## Context
The director's loop pushes a finished task's branch to the mailbox. Until now nothing told the host's review job that a branch had arrived and whether checks had passed on it.

## Decisions made during the work
- **The host's side of REV-R3 is in this slice** (arbiter, F1). The meeting job called every `pass` record ready, so once the loop wrote `kind: none` records, a project with no check command would have had its branches claimed ready and given draft PRs. A new state, `noChecks`, says "no checks run", and it is never ready or pushed.
- **A record's `kind` is the check command's full text.** The spec says "that command's name", and a command has no other name. The host cuts it to one line of 200 characters. A check command that is literally `none` would be read as "no checks run".
- **The tip is read once, before the check.** That commit is checked, pushed (`<sha>:refs/heads/<branch>`) and recorded, whatever the check command does (review).
- **A copy or record that can't be written never undoes the push.** The task ends as done, with `recordError` in its state and a line in the loop's log (review). Before this, a throw would have restarted the loop every minute and run the check again each time.
- **Files are written whole, through a temporary `.nbs-write-<pid>.tmp` at the folder's top.** It is never committed and never taken for a change from outside.
- **The tests import across `ops/` and `skills/`.** `checks-record.test.mjs` reads the host's `parseChecksRecord`, and `meeting-new.integration.mjs` writes with the loop's `checksRecordText`, so writer and reader are checked against each other. `docs/architecture.md` says the two meet only through files. This is test-only; the alternative is fixed JSON samples on each side.

## Open points
- The test-host row of REV-R3 (`ops/lib/review-chain.testhost.mjs`: a loop task ends, the hourly copy runs, the job writes its report) is deferred. The pieces are covered (the loop writes the files; the job reads files shaped by the loop's own writer), but not the hourly copy carrying `reviews/` and `checks/` across. To write with REV-S2.
- The unit test of REV-R2 covers the copy's name. Its content is pinned by the loop's integration test against the branch's document, because it is a `git show` of bytes.
- REV-S2's reader of `reviews/` should skip anything not ending in `.md`.

## Verification
- Unit and integration tests pass: the loop's suite and the meeting job's tests.
- Arbiter: 2 rounds.
- Correctness review: nothing blocking; its should-fixes applied (bookkeeping after the push, the tip read once, the temporary files, a test of the "outside" exclusion).
