# feat(checks): run a failed full check once more before it costs an attempt

- **Task ID:** 2026-12-26-1610Z_none_flaky-check-rerun
- **Spec / slice:** docs/specs/CHK-full-checks.md, CHK-R1, CHK-R5, CHK-D7 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 10 of 59 on fix/retry-reruns-reviews, base feat/one-full-check
- **Feature flag:** none

## Context
On a managed project, from 2026-12-22 to 25, four full checks of the director's loop failed for a flaky test or a Docker race, not for the work checked. Each cost a whole new attempt of 33 to 74 minutes. The loop now runs a failed full check once more in the same clean copy (CHK-D7, CHK-R5).

A pass at the second run delivers the branch, and the checks record and the review copy say `passed at its second run: flaky`, with the first run's log named and kept. A second failure fails the attempt as before, with both logs named. There is never a third run. An environment failure (exit 75) and a check cut off by its time limit are not run again. The setting `fullCheckRuns`, 2 by default, turns the second run off with 1.

Before the second run, the copy is put back at the commit to push, so a check that repairs a file, writes a snapshot or commits can't pass on its own change.

## Decisions made during the work
- To confirm: a check cut off by its time limit gets no second run. A second run could hold the loop for another `taskHours`, and CHK-R5 says a timeout fails the attempt. Alternative: run it again like any failure. Recorded in CHK-D7.
- To confirm: the second run applies to every full check of the loop: tasks, corrections, upkeep and impact results, refreshed tips. Alternative: deliveries of tasks only. Recorded in CHK-D7.
- To confirm: "the same clean copy" is read as the same folder put back at the commit: tracked files, untracked files and HEAD are restored, files git ignores stay. When that fails, there is no second run. Alternative: leave the copy as the first run left it, which let a real failure through. Recorded in CHK-D7.
- To confirm: `nbs-director full-check`, the session's helper, still runs the command once: its session is there to read the failure. Recorded in CHK-D7.
- To confirm: a first failure followed by exit 75 blocks the task, as any exit 75 does (CHK-Q5), with both logs in the question.
- To confirm: a flaky pass counts as a pass on the host too. See the first open point.
- The commits differ from the plan: two fixes from the review follow the three planned commits.
- Size: about 370 lines added for 220 aimed at, about 250 of them tests.

## Findings
- A second run in an untouched copy turns some constant failures into passes: a formatter that rewrites files and exits 1, a test tool that writes its missing snapshot.

## Open points
- The host doesn't read the record's `note`. With `follow.sendResolutions` on, the follow timer can send a conflict's resolution to its pull request after a flaky pass, before anyone reads the review copy. The review report shows such a branch as ready, like any other.
- Files git ignores and containers survive between the runs, and may be why the second one passes.
- A stop requested during the first run doesn't prevent the second. If the stop kills the check, it starts over at the next start and no attempt is lost.
- No test covers a review copy left flaky by a run whose record could not be written; the copy is now rewritten at each full check of a refreshed tip.
- Older than this change: with `taskHours: 1.1` and a `checkCommand`, the light check (`runCheck`) throws at the first refresh and ends the loop. The full check's time limit is now rounded; `runCheck` needs the same.
- Older than this change: a check cut off by its time limit that still exits 0 passes.
- The change reaches a VM at its next `provision-vm`. A director from before it refuses the key `fullCheckRuns`: set it only after.

## How to check
- `node --test skills/director/lib/full-check.test.mjs skills/director/lib/settings.test.mjs`: which failures run again, the texts, the setting.
- `node --test --test-name-pattern="CHK-D7" skills/director/director-loop.integration.mjs`: the loop with a check that fails once, twice, by its environment, by its time limit, or passes only on its own change.
- Read CHK-D7 in `docs/specs/CHK-full-checks.md`.

## Verification
- Before the review's fixes: typecheck and commit titles clean; unit tests 1838 passed, 1 skipped; integration tests 878 passed; the hourly copy's, alone, 16 passed. After them, the director's unit tests (274) and the loop's full-check tests (29) passed. The full check runs again on the branch's last commit. No test-host test was run: none covers these scripts.
- Arbiter at the red-test gate: two blocking changes asked for and made (prove that the copy is the same one; prove that the flaky mark goes when the tip moves), with minor ones. The change of one existing test's count, from 2 runs to 3, was approved.
- Review, two rounds: reviewer-correctness and reviewer-design in both, reviewer-risk in the first, the arbiter after each. One blocking finding, fixed: a second run could pass on what the first had changed in the copy. Its tests were seen failing without the fix. One minor finding was rejected (exit 75 at the second run). The arbiter's last word: nothing blocks the delivery.
