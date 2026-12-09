# feat(review): nbs meeting becomes nbs review

- **Task ID:** 2026-12-09-2310Z_rev-s5-review-command
- **Spec / slice:** docs/specs/REV-continuous-review.md, slice REV-S5 (the user's answer of 2026-12-09: no fixed meeting, review prepared on demand, `nbs meeting` → `nbs review`; recorded in the spec by #192, not repeated here)
- **Ticket:** none
- **PR:** base: main
- **Feature flag:** none

## Context
The command keeps its subcommands, flags and behaviour under its new name. The rest of the meeting vocabulary (units, state, modules) is left as it is, on purpose: see below.

## Decisions made during the work
- **The old name stays as an alias.** `nbs meeting …` parses as `nbs review …`, prints one line on stderr (`nbs meeting is now nbs review: it runs the same`), then runs the same. It serves the user's habits and any host whose timer unit hasn't been rewritten yet. A refusal under the old name prints that line first too (review of REV-S5), and its errors name `nbs review`. Alternatives: remove the old name; give it a removal date.
- **The timer runs the new name** (review of REV-S5, the director's decision): the service's `ExecStart` is `ops/nbs.mjs review prepare --new --host <h>`. `planUserTimer` rewrites the service on the next `nbs factory update`, after install-host has updated the engine, so no manual step is needed; until then the installed unit's `nbs meeting` runs through the alias.
- **Left unchanged, for the user to decide** (each a contract or on-disk state; renaming needs a reinstall or a migration on every host):
  - the units' names `nbs-meeting.timer` and `nbs-meeting.service`, and their `Description=` lines;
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
Arbiter: 2 rounds (round 1 asked for the run's heading on stdout to be tested under both names). Approved tests changed: two lines expecting `nbs review push` in the report (`meeting-plan.test.mjs:55`, `meeting.integration.mjs:158`), and the timer's expected `ExecStart` (`meeting-timer-plan.test.mjs`, after the review). Correctness review: nothing blocking; applied (the timer's `ExecStart`, the note on a refusal, the dependency on #192 in the PR text). The timer's run now prints `nbs review prepare --new …` as its heading on stdout (its journal); nothing reads it. Typecheck clean; unit 1267/0; integration (`nbs`, `meeting`) 26/0; the full integration suite, run alone, 523 pass, 0 fail, 1 skipped. No test-host run: no test-host file runs `nbs meeting`.
