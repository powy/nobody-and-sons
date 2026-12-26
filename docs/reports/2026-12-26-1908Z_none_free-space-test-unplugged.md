# test(hourly): run the tests that eat the free disk by hand only

- **Task ID:** 2026-12-26-1908Z_none_free-space-test-unplugged
- **Spec / slice:** none (contract: docs/specs/HRLY-hourly-service.md, HRLY-D9)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 1 on test/free-space-test-unplugged, base main
- **Feature flag:** none

## Context
The hourly copy's test of its stop on free space (HRLY-D9) sets its floor from the disk's free space, so it can fail when anything else writes to the disk during the run. It failed full checks three times in two days with no fault in the work checked, and it forbade running two full checks at once. As decided on 2026-12-26, the automatic runs now skip it, with the reason shown by the runner. The two tests beside it that depend on the same condition, a module stopped for space (LOGS-R5) and the stop on free inodes (HRLY-D9), are skipped too, having been seen failing for the same cause.

`NBS_TEST_FREE_SPACE=1 node --test ops/lib/hourly-copy.integration.mjs` runs all three by hand, alone on a quiet disk. HRLY-D9 says so. The code they cover is unchanged.

## Decisions made during the work
- To confirm: all three tests that set a floor from what is free on the disk are unplugged, not the free-space one alone, because each was seen failing for that cause (Findings). Alternative: keep the free-inodes test, which failed only with several copies of it running at once. Recorded in HRLY-D9 and the agent-log.
- To confirm: the variable is `NBS_TEST_FREE_SPACE`, one for the three tests, named like `NBS_TEST_FEDORA` and `NBS_TEST_MIGRATION`. Alternative: a variable for each test. Recorded in HRLY-D9.

## Findings
How often each test failed, the test files being otherwise the same:

| Test | Quiet disk | Beside another writer |
|---|---|---|
| HRLY-D9 (S3-B2), free space | 0 of 19 | 1 of 21, beside a process writing and deleting a 200 MB file |
| LOGS-R5, module stopped for space | 0 of 19 | 3 of 21, beside the same process |
| HRLY-D9, free inodes | 0 of 7 | 0 of 2 beside a process making and deleting 5,000 files; 3 of 3 with three copies of the test at once beside it |

- Beside another writer they failed in two ways: the floor is already crossed when the copy starts, so nothing is copied, or space is freed meanwhile and the floor is never crossed.
- Not every past failure of the free-space test had this cause: some came from its large file having the name of the one in the test before it, fixed since by a name of its own. Earlier reports also record copies that ended between two checks of the free space, which a quiet disk doesn't rule out: the comment above the tests says to run them again, and that a failure that repeats is the code's.
- The free-inodes test took from half a second to nearly two minutes, by how many of its 10,000 files were staged before the stop, since each one is then promoted. Without the three tests the file runs in about 5 seconds.

## Open points
- No automatic test covers the stop of a running copy any more, nor what is promoted after it. A regression there shows only in a run by hand. The refusal to start a copy below a floor keeps its unit tests. A way to test the stop without a real disk is a later question.
- The project's `fullCheckCommand`, in the director's settings, still runs this file apart from the others. The reason for that is gone; simplifying the command is left to the owner of those settings.

## How to check
- `node --test ops/lib/hourly-copy.integration.mjs`: 13 pass and 3 are skipped, each with its reason.
- `NBS_TEST_FREE_SPACE=1 node --test ops/lib/hourly-copy.integration.mjs`, with nothing else writing to the disk: 16 pass, in up to two minutes.

## Verification
- Checks on the final code: typecheck clean; commit titles pass; unit 1822 pass, 0 fail, 1 skipped; integration 854 pass, 0 fail; `hourly-copy.integration.mjs` 13 pass, 0 fail, 3 skipped. The parts of the command ran side by side, the loop's 166 tests in four groups. No test-host test ran: no host or VM code changes.
- With `NBS_TEST_FREE_SPACE=1`, on a quiet disk: 16 pass, 0 fail in 100 seconds, before the last changes of wording in the comment and the skip's reason.
- Arbiter at the test gate: the three skips approved, the tests' bodies, margins and assertions being unchanged. There was no red test, since no behavior changes.
- Review (reviewer-correctness, reviewer-design), one round, then the arbiter's triage: no blocking finding. Taken: the second cause of failure in the comment and in HRLY-D9, "can fail" instead of "fail whenever", and who decided what. Left: naming the variable in the file's header, since nothing else of the file was to change; the comment and the skip's reason name it.
