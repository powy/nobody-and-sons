# fix(review): keep the review timer's unit green when a prepare is running

- **Task ID:** 2026-12-25-1905Z_none_review-timer-busy-exit
- **Spec / slice:** docs/specs/PRV-prepare-review.md, no slice (a change to PRV-D6 decided on 2026-12-11)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 1 on fix/review-timer-busy-exit, base main
- **Feature flag:** none

## Context
Only one `nbs review prepare` runs at a time: a second one is refused at once with exit 75. When the refused one was the hourly review timer's, systemd marked `nbs-review.service` failed although nothing was wrong. The unit now has `SuccessExitStatus=75`, so that refusal counts as a success; every other failure still marks the unit failed.

An installed host gets the new unit from `nbs factory update`, which rewrites the service, reloads the user manager and leaves the timer alone. The backlog line of `docs/todo.md` no longer lists this change.

References: PRV-D6, PRV-R5, PRV-D11.

## Decisions made during the work
- To confirm: PRV-D11 (the removal of `prepareMeetings`) is marked done in PRV-S4 (#229) and dropped from the backlog line, with no code change here. A search finds the function nowhere in the code: commit f0081f6, part of #229, removed it with its two tests. Alternative: leave its "to build" mark. Recorded in the spec (PRV-D11) and the agent-log.

## Findings
- On the timer's run, 75 only ever means a live prepare holds the lock. A lock left stuck, a lock that can't be taken and a report that fails all exit 1, so accepting 75 hides none of them.

## Open points
- The refused run leaves no mark on the unit; its message, naming the running prepare, is in the journal (`journalctl --user -u nbs-review.service`).
- No test-host test was run or added: the installed unit on a real host is checked by the last step below.

## How to check
- `node --test ops/lib/review-timer-plan.test.mjs`: the two tests named PRV-D6 cover the unit's line and the rewrite of an installed unit.
- systemd's own behaviour, with throwaway units: `systemd-run --user --wait -p Type=oneshot -p SuccessExitStatus=75 sh -c 'exit 75'` succeeds; without the `SuccessExitStatus` property it fails.
- On the host, once installed: `nbs factory update --dry-run` lists the rewrite of `nbs-review.service` before the update and nothing for it after; `systemctl --user show -p SuccessExitStatus nbs-review.service` prints 75.

## Verification
- Full checks, on the code as it ends: typecheck and commit titles pass; unit tests 1707 passed, 1 skipped, 0 failed; integration tests 745 passed; hourly copy integration tests 16 passed.
- `systemd-analyze --user verify` accepts the generated service (systemd 255), and the throwaway units above behaved as described.
- Red-test gate: both tests failed before the change for the expected reason; the arbiter approved them without changes.
- Review: one round, `reviewer-correctness` and `reviewer-design`, no findings. `reviewer-risk` was not run: no permission, data or external input is touched.
