# feat(follow): check each branch built on a corrected one in an impact session

- **Task ID:** 2026-12-16-1400Z_correction-impact
- **Spec / slice:** [FLW](../../specs/FLW-follow-main-and-corrections.md), slice FLW-S6
- **Ticket:** none
- **PR:** [#254](https://github.com/powy/nobody-and-sons/pull/254) · base: `main` (built on FLW-S5, merged meanwhile)
- **Feature flag:** none

## Context
The last part of corrections: a correction pushed on one branch reaches the branches stacked on it. The refreshes (S2) already bring the corrected code up; this slice adds the judgment a refresh can't make: does the branch's own work need the same change? The contract table "The impact sessions (S6)" and FLW-D21 were written at this slice's gate and approved with its tests.

## Decisions made during the work
- **The session starts at the task's recorded tip, and only when the mailbox's branch is that tip** (review FLW-F32). Changed or unchanged is judged against that tip, so a mailbox ahead of the record can't make a session that did nothing look like a change.
- **Commits holding a merge are never pushed** (review FLW-F31): only commits on top are the branch's own work, and they become its `workTip`. A session that merges `main` in despite its prompt fails.
- **A recorded impact with no pid is due again, as a stop** (review FLW-F28): the loop died between the record and the spawn, no session ran, and FLW-D21's "a failure isn't retried" would otherwise lose the propagation.
- **The session's summary and question are cut at 300 characters** (review FLW-F30): they are kept twice, and a corrected task's file grows with every branch above it; past the host's 64 KiB limit the task would leave the review report.
- **Two corrections of one task read by one session** get their propagations written together, not one over the other.

## Findings
- An impact that can't become ready (its branch not following, or its corrected base merged at an earlier tip) stays due and holds the impacts above it, said nowhere. Written in the spec's known limits and the backlog; it needs a report contract.
- Files left untracked in the checkout by a session stop every refresh until removed by hand, for upkeep sessions too. Kept as is (they may be the user's to see); in the backlog.

## Open points
- Untested: a correction that pushed nothing (no impact), the `merged` result, a `failed` after a change whose check fails.

## Verification
Unit tests all pass, typecheck clean; `director-loop.integration.mjs` (114 tests), review, review-new and prepare-review integrations pass. Review, 1 round, 3 reviewers: no blocking finding; 14 minor, 10 fixed, 1 rejected (FLW-F25, the locked test imports `impactProblem`), 3 deferred (FLW-F27, F29, F34).
