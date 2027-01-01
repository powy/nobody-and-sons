# feat(ui): prepare review runs on the first click

- **Task ID:** 2026-12-27-0858Z_none_ui-prepare-one-click
- **Spec / slice:** docs/specs/PRV-prepare-review.md, PRV-D10 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 2 of 49 on docs/remote-spec, base main
- **Feature flag:** none

## Context
The interface's `prepare review` buttons, on each project's line and for every project, showed a dry run before offering the real run. A prepare only copies the logs and writes reports, and its real run already says why a copy was not refreshed, so that first step added a click for nothing. The click now starts the real run, its output streamed and kept as before, and its page links the reports it wrote. Every other button keeps its dry run first. This is the decision of 2026-12-11 (PRV-D10, PRV-R7; the exception is written in UI-R4 and UI-R7).

## Decisions made during the work
- To confirm: a prepare started by one click ends the real runs other pages still offer (after a dry run of `stop`, for example), as any real run does under UI-R7 and as a real prepare did before. Alternative: keep them, since a prepare changes no VM. Recorded in PRV-D10 and the agent-log.
- To confirm: reloading a prepare's page and accepting the browser's prompt to send the form again prepares again. Before, the used one-time token refused it. The second report leaves out the suggestions, corrections and resolutions the first one listed; the first report stays on disk, named in its run file. Alternatives: a one-time token in the button's form, or a sentence on the page. Recorded in PRV-D10 and the agent-log.
- To confirm: on the home page, the column of buttons is titled `Commands` instead of `Dry run`, and the note under the projects says that prepare review runs at once and every other button shows its dry run first. Both old texts had become false. Alternative: a column of its own for prepare review. Logged in the agent-log.
- One commit more than the test and the feature: a fix from the review, about offers lost when a prepare can't start.

## Open points
- `docs/todo.md` (the line on "Prepare review on demand") still lists PRV-D10 under "Left": to remove there. PRV-D7 stays.
- A real run started from a dry run's offer still loses that offer, and the others, when it is refused as it starts (409: no state folder, or another `nbs ui` just took the marker): `startReal` empties them first. It costs a new dry run. Not changed here.
- The context of ADR-0028 says that each command of the interface starts after a dry run; prepare review is now the exception.

## How to check
- `node --test ops/lib/ui-reports.test.mjs ops/lib/ui-reports.integration.mjs`
- On a host: `nbs ui`, then `prepare review` on a project's line. The page is titled `nbs review prepare <project>`, without `--dry-run`, and ends with a link to the report. `stop` on the same line still shows its dry run and offers the real run.

## Verification
While working: typecheck clean; unit tests 1928 passed, 1 skipped, before the review; the interface's unit and integration tests, 117 passed, after its fixes. The buttons were exercised over HTTP against a stub of `nbs`, not on a host or in a browser. No test-host test was run. The full check, integration suites included, runs on the branch's last commit.
Arbiter, on the red tests: approved, no blocking gap; its three minor suggestions on the tests that were taken make them stricter or free them from exact wording.
Review: `reviewer-correctness`, `reviewer-design` and `reviewer-risk` found nothing blocking. Of six minor findings, the arbiter accepted five: four fixed, and the reload recorded in PRV-D10. It rejected the change to `docs/todo.md`, which is under Open points instead. The test added for the lost offers failed before its fix (403 instead of 200) and passes after. The reviewers did not read the fixes.
