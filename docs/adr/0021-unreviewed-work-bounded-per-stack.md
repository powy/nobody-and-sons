# ADR-0021: The gap with `main` is bounded per stack, not by a meeting

- **Status:** superseded by [ADR-0022](0022-turns-over-the-roadmap.md) (never accepted: the user turned down a limit in hours, 2026-12-09, REV-Q8)
- **Date:** 2026-12-08
- **Related:** spec [REV](../specs/REV-continuous-review.md) (REV-R5, REV-R6, REV-Q8); completes [ADR-0016](0016-continuous-review.md) (proposed); DIR-R4, DIR-R9, DIR-D7

## Context
`design.md` ("Slices") keeps the gap with `main` under half a day of work: the feature agent chains its slices, each one starting from the previous one, and "the stack stays short because slices are merged at every meeting". With no fixed meeting ([ADR-0016](0016-continuous-review.md)), nothing keeps the stack short any more.

The director as built (DIR, unmerged branches up to `feat/director-concurrent-tasks`) avoids the question by never stacking: every task starts from `main`, and an item whose `after` items are not merged waits. The gap is then one task per branch, but a feature moves one slice per merge, however long the user is away, while independent items pile up without limit (DIR-D7: unreviewed branches never stop the roadmap).

The todo item of 2026-12-08 asks for a limit on unreviewed work, so the director stops stacking and turns to independent work when the queue is full.

## Decision
- A roadmap item may start on top of an unmerged item it depends on (stacking), when that item's branch is finished and waiting for review.
- The work a new task would sit on (the attempts of the unmerged branches below it) stays under a limit, a setting of the director (`stackLimitHours`, default 4 hours). At the limit, the item waits for a merge and the director turns to independent items.
- Nothing stacks on a spec waiting for approval: a branch that adds a spec, or changes a spec whose `Status:` header is `draft` on `main`. Its slices wait for its merge. A slice branch that only updates an approved spec (its Slices table) can be a base.
- The other limits stay: the roadmap is never stopped by the number of unreviewed branches (DIR-D7); inventing new items stops at the unreviewed limit (DIR-R9).

## Alternatives considered
- **Never stack (the director today):** the gap per branch is smallest, but every slice after the first waits for a merge; with continuous review that ties the factory's pace to the user's.
- **One limit on the whole review queue:** stops independent work as well, which DIR-D7 (the user's) rules out.
- **A limit counted in branches:** simple, but a branch of ten minutes and one of three hours count the same; the design speaks of work, not branches.
- **A limit counted from the review documents' estimated review time:** free text written by the model, not readable by a script with confidence.

## Consequences
- `design.md` ("Slices") changes with ADR-0016: "the gap with `main` never exceeds half a day of work" becomes "bounded: the stack below a new task stays under `stackLimitHours`"; "slices are merged at every meeting" goes.
- The director's settings gain a key, and DIR-R4's rule for `after` changes (REV-S3). A limit of 0 keeps today's behaviour.
- A rejected base puts the branches stacked on it back in question, as the design already says; the review report shows each branch's base so the user reviews bases first.
- `nbs pr`'s batch already opens a stacked branch's PR against its base (PRM-D16).
