# feat(director): take turns over the roadmap, stacking an item's slices on their unmerged branches

- **Task ID:** 2026-12-10-0649Z_REV-S3_rev-s3-turns-over-the-roadmap
- **Spec / slice:** [docs/specs/REV-continuous-review.md](../../specs/REV-continuous-review.md), slice REV-S3
- **Ticket:** none
- **PR:** · base: `feat/director-review-copy` (REV-S1: it records the base this slice fills in)
- **Feature flag:** none (`slicesPerTurn` 1 is the closest to the earlier order)

## Context
The user's answer of 2026-12-10 says what "the tasks of one item" are: one feature's slices, the items chained after it by `after`, with no change to the roadmap's format. It is recorded as REV-D6 by the run's docs branch (`docs/answers-2026-12-10`), not here, so this branch cites an ID its own spec doesn't hold yet.

## Decisions made during the work
Promoted to the spec as REV-D8 to D11 (to confirm): where `slicesPerTurn` lives (settings.json); the chain parent of an item with several `after`; the turn read from the task state files' first starts, a retry going on; the stack line's text, written by the loop into the review copy.
- **`nextItem` is replaced, not kept beside the turns.** Its tests moved into `turns.test.mjs`. The integration test "an item after another waits until that one's branch is merged" went: stacking is the behaviour REV-R5 puts in its place. Both changes were approved by the arbiter.
- **The approved REV-R2 test of the review copy changed** (arbiter, gate item B3): the copy is the branch's document plus the loop's `Stack:` line as its third line. Only the loop knows the stack; a line the session wrote there is replaced, never doubled (design review).
- **A branch git can't read counts as a spec waiting** (REV-R6): its dependents wait rather than stack on something unknown.

## Open points
- The "nothing left" line counts an item whose base task is still running or waiting as "waiting for a merge" (correctness review, minor 5). A separate reason would read better; it changes an approved test's wording, so it is left.
- A stacked branch gets `main` merged in at each attempt (DIR-R10), not its base's newer commits: a base changed after its child started is brought in by the prepare-review job (REV-D4), not by the loop.
- With concurrency above 1, a retry waits for its chain's next turn (REV-D10).

## Verification
Red tests approved by the arbiter after 2 rounds (3 blocking, 7 minor). Design review: 2 blocking (the doubled stack line and a retry's base; a decision ID only on another branch), applied with the minors that simplify; correctness review: its blocking finding already fixed, minors 3, 4 and 6 applied.
