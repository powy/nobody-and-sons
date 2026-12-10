# ADR-0022: The director takes turns over the roadmap, a few stacked tasks per item

- **Status:** accepted (user, 2026-12-09)
- **Date:** 2026-12-09
- **Related:** supersedes [ADR-0021](0021-unreviewed-work-bounded-per-stack.md); completes [ADR-0016](0016-continuous-review.md); spec [REV](../specs/REV-continuous-review.md) (REV-R5, REV-D4, REV-D5, REV-Q8); DIR-R4, DIR-R9, DIR-D7

## Context
Without fixed meetings ([ADR-0016](0016-continuous-review.md)), nothing keeps a feature's stack of unmerged slices short. The director as built never stacks: each task starts from `main`, so a feature advances one slice per merge. ADR-0021 proposed stacking under a limit of work counted in hours; the user turned down a limit of that kind.

Running several features in parallel was the original plan; it costs too much, so the director works on one task at a time. Items of similar priority should alternate, so stacks stay short without a limit.

## Decision
- The director takes turns over the roadmap's items, in their order. In a turn, it builds up to `slicesPerTurn` tasks of one item, each stacked on the item's previous unmerged task (or from `main`), then moves to the next item.
- `slicesPerTurn` is a project setting, a whole number from 1, default 4. With 1, the director alternates after every task.
- After the last item, it loops back to the first; that item's next task stacks on what of it is still unmerged. The count is per turn: a stack has no maximum depth.
- An item is skipped for a turn when it needs an item higher in the list that isn't merged, when its spec waits for approval, or when it is done or blocked. When every other item is skipped, the current one goes on past `slicesPerTurn`: if everything needs the first item, it is built through first.
- A small task (a fix, a doc) is an item of one task.
- Each review document says where its branch sits in its stack and on which base, so the user reviews from the bottom.
- Unchanged: the roadmap is never stopped by the number of unreviewed branches (DIR-D7); inventing new items stops at the unreviewed limit (DIR-R9).

## Alternatives considered
- **A limit of work in hours under a branch (ADR-0021):** turned down by the user.
- **Never stack (the director today):** a feature moves one slice per merge, tying the factory's pace to the user's.
- **Counting a feature's unmerged tasks instead of each turn's:** a limit again, by another name.
- **Several features in parallel:** too costly in quota and machine resources.
- **One branch per feature, slices as commits:** no stacked PRs, but bigger PRs to review.

## Consequences
- Stacks can grow while the user is away: about `slicesPerTurn` tasks per item per round over the roadmap. Keeping them mergeable needs the "prepare review" job (REV-D4), which refreshes waiting branches against `main`.
- Every merge of a stack's bottom retargets the next PR; the merge queue tests each PR in place, with `main` merged in, so its checks run (#191).
- The director's settings or the host file gain `slicesPerTurn`, and DIR-R4's rule for `after` changes (REV-S3).
- `design.md` ("Slices": "the gap with `main` never exceeds half a day of work", "slices are merged at every meeting") changes with REV-S4.
