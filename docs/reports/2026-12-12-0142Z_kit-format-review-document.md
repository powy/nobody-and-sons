# feat(director): write the review document as the kit's report

- **Task ID:** 2026-12-12-0142Z_kit-format-review-document
- **Spec / slice:** docs/specs/DIR-director.md (DIR-R8, DIR-D23), docs/specs/REV-continuous-review.md (REV-R4, REV-R7); no slice
- **Ticket:** none
- **PR:** base: main
- **Feature flag:** none

## Context
The director's first real run on a kit project (snacky-scaffolding) produced reports its CI refused: the loop required a format of its own (stamped name without the ticket part, five headings), while the factory installs the kit's report format in every project.

## Decisions made during the work
- The kit's task ID summary is the roadmap id, so a roadmap id must also fit the kit's slug rule (single dashes, no trailing dash). The roadmap's own id rule is looser; an item like `a--b` can't have a valid review document. Kept the kit's rule, which is what the projects' CI enforces; tightening roadmap ids would be a contract change of its own.
- The stack line (REV-D5) goes into the report's `- **PR:**` header line after its base, instead of a free line under the title, so the report stays the template's shape. The host's review copy still gets the loop's own line after the title.
- Old-form documents already copied to `reviews/` are still read by the host's review report (review time, decisions to confirm); the loop no longer accepts them for a new task.
- From the review: a roadmap id that can't be a kit summary now gets its own reason ("rename the roadmap item") instead of "adds no docs/reports/…"; the review time is cut to its first line and 300 characters at the source, so a session can't push the task's state past what the host reads; `**To confirm**:` (colon after the bold) counts too. TASK.md gives one literal form for the PR header line and the `To confirm:` bullet, since a model working alone copies what it sees.

## Findings
- `nbs pr` takes a branch's one report whole as the PR description (PRM-R2), while a kit project wants a short description that links the report. With the director now writing kit reports, every such PR would fail the project's description check. Added to the backlog in `docs/todo.md`.
- The kit's own `task-id.mjs` writes the no-ticket form (`…Z_fix-rounding`) that snacky-scaffolding's CI refuses, so "the kit's form" is really the stricter CI rule. The director doesn't use the tool; the kit's fix is in the backlog.

## Open points
- Only the first line of a `To confirm:` bullet reaches the review report; numbered or nested ones are not read.
- When a review copy can't be read, the report shows the read error, not the review time the task's state holds.

## Verification
Unit tests 1527/1527, typecheck clean, the loop's and the review report's integration tests 109/109 on scratch directories. Review: one round, three reviewers, no blocking finding; nine minor ones fixed, the rest deferred or in the backlog.
