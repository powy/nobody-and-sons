# refactor(layout): name the state folders of the next specs

- **Task ID:** 2026-12-25-1540Z_none_user-state-folders
- **Spec / slice:** none
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 1 on refactor/user-state-folders, base main
- **Feature flag:** none

## Context
userStatePaths returns three more folders of the user's state: sent (pr/), ui (ui/) and board (board/), in both layouts, and docs/layout.md lists them with who writes each: the user's commands and the interface, never factory. The features that will write them are built side by side; naming the folders first, one path per line, keeps those branches from changing the same line. Nothing reads, writes or creates the folders yet. The rule for the user's state is LAY-R6.

## Decisions made during the work
- To confirm: on the old layout the three folders follow the state folder itself: an absolute `XDG_STATE_HOME` moves them, a relative one is ignored, as for the interface's runs and prune's report.
  Alternative: always under the home folder, as the review reports are there. Recorded in the function's comment and the agent-log.
- To confirm: `migrate-layout` doesn't move the three folders from the old layout to the split one, since nothing writes them (see Open points).
  Alternative: add them to the moved folders now. Recorded in the agent-log.

## Open points
- `WHAT` in `ops/lib/user-state-move.ts` is a fixed list. If the first writer of one of these folders can run on the old layout, it adds its key there, or its files stay behind when the host moves.
- "Board" has no row in `docs/glossary.md` yet; `docs/layout.md` says in a few words what it is.

## How to check
`node --test ops/lib/layout.test.mjs`, then read the three rows after `nbs-instance/state/` in section 1 of `docs/layout.md`.

## Verification
- Full checks passed: typecheck; unit 1705 pass, 1 skipped, 0 fail; commit titles; integration 745 pass; `hourly-copy` alone 16 pass. No test-host test ran: nothing here changes a system.
- Arbiter on the red tests: approved, nothing blocking. The two exact-match tests of `userStatePaths` were extended; no earlier assertion changed.
- Review, one round (reviewer-correctness and reviewer-design): nothing blocking. Minor findings: the wording of `pr/` and of the board fixed after the review (a comment and a table cell); the fixed list above left as an open point. No risk review: no permission, data or external input is touched.
