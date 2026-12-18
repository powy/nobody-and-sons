# fix(director): review the first slices and fold the work-in-progress commit

- **Task ID:** 2026-12-18-1712Z_none_review-first-slices
- **Spec / slice:** docs/specs/DSK-vm-disk-safety.md and docs/specs/CHK-full-checks.md, review of slices DSK-S1 and CHK-S1, and the part of DSK-Q4 left out of DSK-S1
- **Ticket:** none
- **PR:** none yet · Stack: 3 of 8 on fix/director-survives-failed-commit, base feat/full-check-before-push
- **Feature flag:** none

## Context
This branch holds the review of everything slices DSK-S1 and CHK-S1 put over main, and what it found. The independent review (correctness, design and risk reviewers, an arbiter on the blocking finding) showed that DSK-Q7 was only partly built: the task file and the folder commit at an attempt's end, the status file of the checks hold, the loop's log lines and `git merge --abort` could still throw on a full disk and bring back the crash loop. They are now written without a throw; a task whose ended state could not be saved is kept in memory, so the loop does not judge, check and push the same attempt again, and the same holds for the stop's folder commit and the impacts a correction makes due. The branch also builds the half of DSK-Q4 that DSK-S1 left out: the prompt of a task's next attempt, and of a correction, names the loop's work-in-progress commits on the branch and asks the session to fold them into proper commits before it answers done. Smaller fixes: the loop's new library file is in the image's list of loop files (a VM would have failed to load the loop), the retry prompt no longer asks to fix a check that blocked the task (exit 75), the status-file contract names the `waiting-for-checks` state, the CHK slice row names its report, and the DSK-R3 integration test is skipped for root.

## Decisions made during the work
- To confirm: the work-in-progress commit keeps `--no-verify` for a task that ends `done`. The reviewer's alternative: commit with the hooks first and use `--no-verify` only when they refuse. The fold advice reaches only a next attempt, so a done task's rescue commit is pushed as it is (the full check still runs first); DSK-Q4 accepts this.
- To confirm: the in-memory guard for a task file that could not be written is kept in this process only. A restart meets the attempt again (a second full check; pushing the same tip changes nothing). Alternative: a marker file, which could fail on the same full disk.
- To confirm: a correction whose end-of-attempt commit failed is not ended (its file stays pending), so it runs again once the checkout is clean, although its task is blocked with a question. Alternative: end it as blocked, as FLW-R12 does for a blocked task; left because it needs a write that may fail too.
- To confirm: `fullCheckCommand: "true"` is still written as the checks record's kind `true`, so the host reads a project with no checks as ready (REV-R3 said `none` was not ready). CHK-R3 only says the kind shows the opt-out. Alternative: write `none`, or have the host treat `true` as `noChecks`; both change what the host reads, so they are left to the user.
- To confirm: no warning at `nbs start` when `fullCheckCommand` is `"true"` while `checkCommand` is set (the push no longer runs `checkCommand`); the runbook says it.
- To confirm: the fold advice is added to the task and correction prompts only (not upkeep, impact or the fill), since only those sessions work on a task's branch.
- Correction (2026-12-18): the branch stands without the test-host test of the loop's service → accepted as recommended; the test is listed under Open points as still to run on a test host with no director unit, and was not run here nor was the installed unit touched.
- To confirm: round 2 was the last re-review: round 3 was not run, since the last fixes only apply the same wrapper to three more writes, tested by the existing suite.

## Findings
- Review round 1 (three reviewers; one blocking, the rest minor): the blocking finding was DSK-Q7's scope, accepted by the arbiter, with the advice that a plain "log, don't throw" is not enough because the next step would read `running` from the file and push again, and that the log append itself can throw. Round 2 (correctness only, on the new diff) found one more blocking write (`makeImpactsDue`), fixed, and minor ones, fixed or listed.
- Fixed minors: the CHK report's stack line, `commitLeftovers` shadowing `step`, `lastCheckText` after a blocked check, the DSK-Q7 test's race, the spec's status contract and slice row.

## Open points
- Left as they are (minor): `fullCheckHeld` builds the status file in the loop instead of `lib/status.mjs`; module-level flag `checksHoldSaid`; `runFullCheck` and `runCheck` share code that could be one function; `escapeControl` does not escape format characters (`\p{Cf}`) and can cut an escape at the tail's start; `unsetVerdict` could be a constant; `recordPush`'s default `command`; the failed-unit note says "repeated crashes" for any failed state; an exit-75 check is dropped from the next retry when an attempt ends `quota` or `stopped`.
- The test-host test of the loop's service (`ops/lib/nbs-director-service.testhost.mjs`) is still to run, on a test host with no director unit installed (it refuses where `/etc/systemd/user/nbs-director@.service` exists, as in the VM that develops the factory). The unit's lines are covered by the unit tests meanwhile.
- The DSK-Q7 integration test runs `--once` steps, each a new process, so the in-memory guard itself is covered by reading, not by a test.

## How to check
From a fresh checkout of the branch: `npm ci`, `npm run typecheck`, `node --test`, then `node --test skills/director/director-loop.integration.mjs skills/director/director-flags.integration.mjs skills/director/director-gate.integration.mjs ops/lib/nbs-director-service.integration.mjs ops/lib/nbs-director.integration.mjs`. The DSK-Q4 tests are named `DSK-Q4`, the DSK-Q7 test `DSK-Q7`.

## Verification
- Unit tests: `node --test`: 1677 run, 1676 pass, 0 fail (one skipped). Typecheck: clean. `node --check` on the loop: clean.
- Integration: the five files above, 167 tests before the last two fixes; the loop's file after them, 121 tests, all pass, none skipped (the tests run as `agent`, not root).
- Test-host test `ops/lib/nbs-director-service.testhost.mjs`: not run. It refuses to start because `/etc/systemd/user/nbs-director@.service` exists in this VM, and that unit is the director loop running this very session: running the test would replace the live loop's unit. No other test-host file ran.
- Red-test gate: the new tests (DSK-Q4 prompt, DSK-Q7) were written with the code; the arbiter judged the blocking finding only, not the tests.
- Review: reviewer-correctness, reviewer-design and reviewer-risk in round 1; the arbiter on the blocking finding; reviewer-correctness in round 2. Outcome: no blocking finding open.
