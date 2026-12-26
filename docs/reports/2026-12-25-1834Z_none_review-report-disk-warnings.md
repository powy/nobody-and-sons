# feat(review): open the review report with the disk-space warnings

- **Task ID:** 2026-12-25-1834Z_none_review-report-disk-warnings
- **Spec / slice:** docs/specs/HRLY-hourly-service.md, HRLY-D12 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 2 of 2 on feat/review-report-stale-copy, base feat/review-report-stale-copy
- **Feature flag:** none

## Context
The disk-space warnings of HRLY-D12 (the log copy stopped at the disk floor, or near it) were shown by `nbs start`, `nbs review prepare` and the interface's home page, but not in the review report, which is read later. The report of `nbs review prepare` now opens with them, one `Warning: …` line each in the same words, after the line of a copy not refreshed (PRV-D5) when both apply. A project's report has the warnings of the disks record itself, of the shared disks and of the project's own logs, never those of another project's logs. With no warning, the report is unchanged.
The record is read after the hourly pass, which writes it, so the report can differ from the warnings printed before the pass.

## Decisions made during the work
- To confirm: the shared disks (the state folder, the pool) and the record's own state (missing, unreadable, old) concern every project; an entry `logs of <project>` concerns only that one. Alternative: every warning in every report, as on the home page. Recorded in HRLY-D12 and the agent-log.
- To confirm: the report of the timer's `nbs review prepare --new` has the warnings, although that run still prints none: whoever started it, the report is read later. Alternative: none there. Recorded in HRLY-D12 and the agent-log.
- To confirm: the report of `nbs review push` has none, as a push prints none (HRLY-D12) and has no line about the copy (PRV-D5). Alternative: the same lines there. Recorded in HRLY-D12 and the agent-log.
- Two commits come on top of the test and the feature, both from the review: `projectDiskWarnings` in two steps, and two test comments.

## Findings
- The report's own time is taken when the command starts. A disks record written by a pass of more than six minutes would be "recorded in the future" by that time, so the warnings are judged by the clock after the pass.
- A host with no disks record gets a warning in every report. The scratch hosts of `ops/lib/prepare-review.integration.mjs` therefore write a healthy record.
- The test host's new root is a tmpfs of 8 GiB, under the 10 GiB threshold: `ops/lib/migrate-layout.testhost.mjs` must expect low-disk warnings before the heading. It still refuses a warning about the record itself.

## Open points
- `ops/lib/migrate-layout.testhost.mjs` was changed (two patterns) but not run: it needs the host copy of `host-copy.testhost.mjs`, which was not installed in the VM. No automatic test covers the record being read after a real pass; it was shown in a scratch copy (Verification).
- The assertion that a push's report has no warning covers `pushReview` alone, not a caller that would hand it some.

## How to check
- `node --test ops/lib/review-disk-warning.test.mjs ops/lib/review-report-plan.test.mjs ops/lib/prepare-review.integration.mjs`
- On a host with a disk below 10 GiB or 10 % free: `nbs review prepare <project>`, then open the report its summary line names: it starts with `Warning: low disk space: …`. With `--no-copy`, that line comes after `Copy not refreshed: …`.
- On a test host, after `host-copy.testhost.mjs`: `NBS_TEST_MIGRATION=1 node --test ops/lib/migrate-layout.testhost.mjs`

## Verification
Full checks passed: typecheck, commit titles, unit tests (1711 passed, 1 skipped), integration tests (749), hourly-copy integration (16). No test-host test was run.
In a scratch copy of the engine whose stub of `sudo` wrote a low disks record as the pass does, the terminal said the record was missing (read before the pass) and the report opened with the low disk (read after it).
Arbiter: the red tests were first refused, because the integration fixture wrote the record in a folder the product doesn't read; approved once corrected. Every change to an approved test was approved, none a weakening. The production code was drafted while that second verdict was pending, and committed after it.
Review, two rounds: `reviewer-correctness` and `reviewer-design` found nothing blocking. Of their four minor findings, three were fixed (a dense line, two test comments); merging `review-disk-warning.test.mjs` into `disk-warning.test.mjs` was declined, since the warnings' tests have one file per place that shows them.
