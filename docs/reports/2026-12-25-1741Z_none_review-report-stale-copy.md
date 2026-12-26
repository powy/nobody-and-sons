# feat(review): say in the report that its copy was not refreshed

- **Task ID:** 2026-12-25-1741Z_none_review-report-stale-copy
- **Spec / slice:** docs/specs/PRV-prepare-review.md, PRV-D5 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 2 on feat/review-report-stale-copy, base main
- **Feature flag:** none

## Context
When `nbs review prepare` could not refresh the hourly copy, only the terminal said so: the report file, opened later, looked fresh. The report now starts with `Copy not refreshed: <why>, <age> old.`, followed by a blank line and the usual heading. The reason is the one of the terminal's summary line: `--no-copy`, a refused start of the hourly pass, or a pass that failed. A report from a refreshed copy, a report of the timer's `--new` run and the terminal's summary line are unchanged. This is the addition to PRV-D5 decided on 2026-12-11.
The free-space test of the hourly copy (HRLY-D9), which failed depending on timing, is fixed too.

## Decisions made during the work
- To confirm: when the copy's time is unknown, the line ends with `age unknown.`, the words the terminal already uses. Alternative: leave the age out. Recorded in PRV-D5 and the agent-log.
- To confirm: the report of `nbs review push` gets no such line. A push never tries to refresh the copy, and PRV-D5 is about the prepare; its report still gives the copy's time. Alternative: a line with the age there too. Recorded in PRV-D5 and the agent-log.
- To confirm: the line of `docs/todo.md` this work comes from now says PRV-D5 is built. Alternative: leave the backlog as it was. Logged in the agent-log.
- To confirm: the fix of the HRLY-D9 test (`ops/lib/hourly-copy.integration.mjs`, an approved test) is in this branch, in its own commit, because its failure stopped the full check. Alternative: a branch of its own. Logged in the agent-log.
- Four commits come on top of the test and the feature: three from the review (the spec's contradictions, a test helper, what PRV-D5 left open) and the HRLY-D9 test.

## Findings
- The HRLY-D9 test wrote a `big.bin` of the same size as the test before it. When that one had been archived whole within the same second, rsync skipped the new one (same size and modification second, `--compare-dest`): nothing was copied, so nothing was stopped. The file now has a name of its own; the size, the margin and the assertions are the same.

## Open points
- The test-host step that covers a pass that can't start (`ops/lib/migrate-layout.testhost.mjs`, `sudo` refused) was extended but not run: it needs the host copy of `host-copy.testhost.mjs`, which was not installed in the VM. The case was shown in a scratch copy instead (Verification). A pass that starts and then fails is covered only by the unit test of `afterPass`.
- Where no engine is installed, the integration test on two projects gets the same reason for both, so it would not see one project's reason used for the other. The unit tests of `copyPlan` and `afterPass` cover separate reasons.

## How to check
- `node --test ops/lib/review-report-plan.test.mjs ops/lib/prepare-review.test.ts ops/lib/prepare-review.integration.mjs`
- On a host: `nbs review prepare <project> --no-copy`, then open the report its summary line names: the first line is `Copy not refreshed: --no-copy, <age> old.` Without `--no-copy`, once the pass has succeeded, the first line is `# Review: …`.
- On a test host, after `host-copy.testhost.mjs`: `NBS_TEST_MIGRATION=1 node --test ops/lib/migrate-layout.testhost.mjs`

## Verification
Full checks passed: typecheck, commit titles, unit tests (1707 passed, 1 skipped), integration tests (747), hourly-copy integration (16). No test-host test was run.
In a scratch copy of the engine with a stub of `sudo`, a start that ended with 1 gave a report starting with `Copy not refreshed: sudo -n systemctl start nbs-hourly.service ended with 1: …, age unknown.`, and a pass that succeeded gave one starting with `# Review:`.
The HRLY-D9 failure was reproduced in a scratch copy of the test, with a `big.bin` of the same size and second already archived: the old file name fails with the same output, the new one passes.
Arbiter: the red tests approved, no blocking gap; the changes to the two approved tests (the test-host step, the HRLY-D9 test) approved, neither weakened.
Review, two passes over the whole diff, the second with the HRLY-D9 fix: `reviewer-correctness` and `reviewer-design` found nothing blocking. Their minor findings were fixed: the spec still said the report's content never changes, a path was cut out twice in the test-host file, PRV-D5 did not record the unknown age or the push's report, and the test-host step was described as a pass that fails.
