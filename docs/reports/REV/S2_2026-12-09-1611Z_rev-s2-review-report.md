# feat(meeting): the review report lists the loop's branches in order and what waits for the user

- **Task ID:** 2026-12-09-1611Z_rev-s2-review-report
- **Spec / slice:** docs/specs/REV-continuous-review.md, REV-S2 (REV-R4, R7, R8; REV-D12, D13 added; numbered D4, D5 until main's D4, D5 took those numbers)
- **Ticket:** none
- **PR:** to open · base: feat/director-review-copy (REV-S1), then main
- **Feature flag:** none

## Context
REV-S1 makes the loop leave its review document, tip, base and checks record in the director's folder. The host's report did not read any of it, and its list of questions came only from the tmux director's `progress.md`, which the loop doesn't write.

## Decisions made during the work
- **Merged only on evidence (REV-D13, arbiter).** The staging repo is as old as the last bundle, and prepare never bundles (PRM-D8). So a branch counts as merged only when its recorded tip is an ancestor of the staging repo's `main` (`git merge-base --is-ancestor`, the tip checked as a full id first). A branch the staging repo hasn't seen still waits.
- **Where each answer goes (REV-D12).** A blocked task and a suggestion go in `roadmap.md`, a decision to confirm in `goals.md`, a quota hold in `settings.json`.
- **Suggestions remembered in `prepared.json`.** It gains a field. Only the suggestions a report showed are remembered, so the 20-entry cut hides none (arbiter). The memory keeps only those still in `suggestions.md` (review).
- **Only the quota holds of `status.json` are listed.** REV-R7 also names the stop item, the unreviewed limit and the stack limit, but the loop doesn't write them to `status.json` yet; they come with REV-S3.
- **A new TypeScript module, `ops/lib/review-plan.ts`** (ADR-0018), imported by `meeting-plan.mjs` and `meeting-io.mjs`. The engine copy takes `.ts` files since TS-S1.
- **Escaping (review).** Every value from the VM is escaped as `to-review.md`'s cells are, plus parentheses. That covers file names in notes, the checks record's fields and `progress.md`'s items. A text cut at 300 characters says so and names the file that holds the whole.
- **Task files never deleted (review).** Past 500 task files, the newest are read and the others named, so a waiting branch is never dropped for its name.
- **Timer runs (review).** A run with `--new` reads the loop's files and runs its git checks only once it has found something new.

## Open points
- **Branch reuse.** If a later roadmap item reuses a merged task's branch name, the new task is hidden from the waiting list until its tip differs (review, minor; the merged set is keyed by branch).
- **Spec updates for the docs branch.** The REV-S2 row of the Slices table, and the Test plan rows: most tests are in `review-plan.test.ts` and `meeting-new.integration.mjs`.

## Verification
- Typecheck, unit and integration tests pass.
- Arbiter: 3 rounds.
- Correctness review: nothing blocking; its should-fixes and most minors applied.
