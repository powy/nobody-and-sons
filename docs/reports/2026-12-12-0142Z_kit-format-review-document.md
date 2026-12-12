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
- From the review, with the user: the roadmap's id rule is tightened to the kit's summary rule (`a--b`, `fix-` now stop the loop at once, naming the line, instead of failing after a task's whole work), and the kit's `task-id.mjs` always writes its ticket part (`none` when absent) and refuses a ticket that isn't a number, as the projects' CI wants. A `To confirm:` item may be numbered and wrap on indented lines; the review report shows the task's review time even when its document can't be read, beside the read error. Also from the review: the review time is cut to its first line and 300 characters at the source, so a session can't push the task's state past what the host reads; `**To confirm**:` (colon after the bold) counts too. TASK.md gives one literal form for the PR header line and the `To confirm:` bullet, since a model working alone copies what it sees.

## Findings
- `nbs pr` takes a branch's one report whole as the PR description (PRM-R2), while a kit project wants a short description that links the report. With the director now writing kit reports, every such PR would fail the project's description check. Added to the backlog in `docs/todo.md`.
- The kit's own `task-id.mjs` wrote the no-ticket form (`…Z_fix-rounding`) that snacky-scaffolding's CI refuses: "the kit's form" was really the stricter CI rule, now the kit's too. This repo's own root reports keep their convention (the two copies may drift).
- The heading pattern both readers shared, `^##[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$`, took 12 s on a heading of 60 000 spaces: a session's document could stall the loop, and a copy the host. Headings are now read with string operations.

## Verification
Unit tests 1535/1535, typecheck clean, the integration tests on scratch directories. Review: one round, three reviewers, no blocking finding; every minor finding fixed.
