# feat(review): name the review job, its units and its folder review; retire the meeting pair

- **Task ID:** 2026-12-10-2324Z_prv-s4-review-rename
- **Spec / slice:** docs/specs/PRV-prepare-review.md, slice PRV-S4
- **Ticket:** none
- **PR:** not opened yet · base: main
- **Feature flag:** none

## Context
REV-D7's names, decided by the user on 2026-12-11 (PRV-D8). The hard part is an installed host: it is already on the split layout, so it never runs `move-user-state` again, and its old timer keeps writing into `<state>/meetings/` until `nbs factory update` replaces it.

## Decisions made during the work
- The rename of `<state>/meetings/` is one pure planner in `user-state-move.ts`, run by `move-user-state` and by the `review-timer` step. Promoted to PRV-D9.
- While `<state>/meetings/` exists, a real `nbs review prepare` or `push` is refused, so nothing writes a new `reviews/` beside it. Promoted to PRV-D9.
- `ops/lib/meeting-plan.mjs` became `review-report-plan.mjs`, not `review-plan.mjs`: `review-timer-plan.mjs` and the REV modules already use the shorter prefix for other things.
- "Readers accept both headings" changes no code: nothing parses a report's heading (the interface serves the file as plain text). A test pins that an old `# Meeting:` report is still served.

## Findings
- A `Type=oneshot` service without `RemainAfterExit` reports `activating` while it runs, never `active` (checked on the dev VM with a transient unit). A check of "is the old job running" must count `activating`: `isRunning` in `prune-timer-plan.mjs`. The first version compared with `active` and could never see the old job (review round 2).
- An engine from before PRV-S2 takes no prepare lock, so the running service is the only sign of an old prepare writing into `<state>/meetings/` during an update.
- In the full integration run, `hourly-copy.integration.mjs`'s HRLY-D9 (S3-B2) test failed in the last full run (its copy finished before the free-space watch stopped it; an earlier full run had one failure of an unrecorded name, its rerun none); alone it passed three times out of three. This branch doesn't touch that file or the code it tests: a timing-dependent test, to fix apart.

## Open points
- `nbs meeting` stays as REV-S5's alias for one release; its removal, and the end of the `# Meeting:` tolerance, are for a later slice.
- If the old job is still running when nothing needs renaming, the step lets it end; if it then fails, its failed mark stays listed (the plan says how to clear it).

## Verification
On the final code: unit 1516/0, typecheck clean, integration 639/1 (the HRLY-D9 test above; 16/0 three times alone), test host `host-copy` 40/0 and `migrate-layout` (`NBS_TEST_MIGRATION=1`) 12/0; raw outputs in the personal archive. Review: 3 rounds; 3 blocking findings accepted and fixed (a path built outside `layout.mjs`, stale docs, the oneshot state), the minors applied.
