# feat(review): nbs meeting becomes nbs review

- **Task ID:** 2026-12-09-2310Z_rev-s5-review-command
- **Spec / slice:** docs/specs/REV-continuous-review.md, slice REV-S5 (the user's answer of 2026-12-09: no fixed meeting, review prepared on demand, `nbs meeting` → `nbs review`; recorded in the spec by #192, not repeated here)
- **Ticket:** none
- **PR:** base: main
- **Feature flag:** none

## Context
The command keeps its subcommands, flags and behaviour under its new name. The rest of the meeting vocabulary (units, state, modules) is left as it is, on purpose: see below.

## Decisions made during the work
- **The old name stays as an alias.** `nbs meeting …` parses as `nbs review …`, prints one line on stderr (`nbs meeting is now nbs review: it runs the same`), then runs the same. A host's installed timer unit runs `nbs meeting prepare --new`, and the user's habits still use it; nothing needs a reinstall. The old name's own refusals already name `nbs review`. Alternatives: remove the old name; give it a removal date.
- **Left unchanged, for the user to decide** (each a contract or on-disk state; renaming needs a reinstall or a migration on every host):
  - the units `nbs-meeting.timer` and `nbs-meeting.service`, their `ExecStart` (still `nbs meeting prepare --new`, which the alias serves) and their `Description=` lines;
  - `meeting-timer-plan.mjs`'s notes and the `meeting-timer` step of `nbs factory init|update`;
  - the state folder `meetings/` and `prepared.json`;
  - the module names `meeting-*.mjs`;
  - config keys;
  - the report's heading `# Meeting: <project>, <time>`;
  - the specs and ADRs (REV-S4 and the run's docs branch).
- **`meeting-io.mjs` is not touched**, to stay clear of REV-S2 (`feat/review-report`), which edits it.

## Open points
- After REV-S2 merges: `meeting-io.mjs:175` and `:289` still say "nbs meeting needs workspaces.root" (stderr of a run on the old layout); a one-line follow-up each.
- The list above, if the user wants the rename to go further (with a unit reinstall and a state-folder move).

## Verification
Arbiter: 2 rounds (round 1 asked for the run's heading on stdout to be tested under both names). Approved tests changed: two lines expecting `nbs review push` in the report (`meeting-plan.test.mjs:55`, `meeting.integration.mjs:158`). Typecheck clean; unit 1266/0; integration (`nbs`, `meeting`) 25/0; the full integration suite, run alone, 522 pass, 0 fail, 1 skipped. No test-host run: no test-host file runs `nbs meeting`.
