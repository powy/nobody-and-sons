# feat(follow): check a refreshed stack once, on its top

- **Task ID:** 2026-12-26-2005Z_none_refresh-one-check-per-stack
- **Spec / slice:** docs/specs/CHK-full-checks.md, CHK-R6, CHK-Q3, CHK-D8 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 13 of 59 on fix/retry-reruns-reviews, base feat/reviewer-risk-required
- **Feature flag:** none

## Context
On this project, on 2026-12-26, each of some twenty merges made the director's loop check up to twelve refreshed branches again, about seven minutes each, one after the other. Two of those checks were on branches already merged, and no item started for eight hours.

After `main` moves, the loop still merges it into every done branch, bottom up, with the light check. The full check now runs once per stack, on its top branch, and a pass is recorded for every branch of the stack at its own tip. A failure is traced by halves to the lowest branch that fails. When `main` moves again, only the last tips are checked.

An item that can start goes first. The checks run when none can, or when the loop leaves a chain. Until then a refreshed branch is said to be unchecked, in its checks record and in the status file, and no new item is built on it. A branch merged meanwhile is retired before anything is checked, and a running check ends when a branch it covers is merged.

## Decisions made during the work
- To confirm: a lower branch that passes only thanks to the branches above it is recorded as passing. This is the risk of checking the top only. Alternative: check every branch, as before. Recorded in CHK-D8.
- To confirm: when the checks run is built in, without a setting. Alternative: add the setting in this change.
- To confirm: a branch whose full check failed at its tip is no base for a new item either; an item already started goes on. Alternative: only unchecked branches make an item wait. Recorded in CHK-D8.
- To confirm: when the loop leaves a chain, it also checks the chain whose turn has come and that waits only for its check. Otherwise that chain would wait as long as others have items. Recorded in CHK-D8.
- To confirm: the branches above the lowest failure that didn't run themselves are recorded as failing, with a note naming that branch. Alternative: leave them unchecked. Recorded in CHK-D8.
- To confirm: a running check ends when any branch it covers is merged, not only the one it runs on, since the rest of the stack is then refreshed and the result would be out of date. Recorded in CHK-D8.
- To confirm: the pending checks run before the loop fills the roadmap. Alternative: fill first.
- To confirm: after a check that can't be judged (exit 75), the next stack is tried in the same step, unless a correction waits. Otherwise the first stack would hold up all the others. Recorded in CHK-D8.
- The commits differ from the plan: a fix, a refactor and a line of the spec, all from the review, follow the four planned commits.
- Size: about 870 lines added for 320 aimed at, about half of them tests. The rest above the aim is mostly the process that watches a running check, and the review's fixes.

## Open points
- A pass through the top counts as a full pass on the host too. With `follow.sendResolutions` on, a conflict's resolution can be sent on such a pass.
- While the environment is down (exit 75), each step tries every stack again, without a delay.
- With an invalid `settings.json`, a correction waiting and a first stack that exits 75, the other stacks stay unchecked until the settings are fixed. Nothing else could start then either.
- Two cases have no test: a failed fetch before the checks, which runs none of them, and a correction that arrives during a check that exits 75.
- A stop request during a check still waits for the check to end.
- No check runs while a session runs. With several sessions side by side, the checks would wait for a moment without any.
- The glossary's "Stack" row says the unmerged branches of one chain; CHK-D8's stack is narrower (done branches, each holding the tip below). `docs/specs/ROL-builder-and-corrector.md` still describes CHK-R6's older rule in its table. Neither is changed here.
- The integration test "DIR-R12, CMD-R12: a stop request…" failed once in the runs of this work (`doesn't lead its process group: not signalled`), then passed 12 times out of 12 alone and in every later run. This change doesn't touch the code it tests; it looks like a race on a loaded machine.
- The change reaches a VM at its next `provision-vm`.

## How to check
- `node --test skills/director/lib/stack-check.test.mjs skills/director/lib/turns.test.mjs`: which branches form a stack, which one runs next, what a result says of the others, what waits.
- `node --test --test-name-pattern="CHK-D8" skills/director/director-loop.integration.mjs`: the loop on scratch repositories, with a branch merged before or during a check, a failure traced, exit 75, the time limit and a quota hold.
- Read CHK-D8 in `docs/specs/CHK-full-checks.md`, then `checkNextStack` in `skills/director/director-loop.mjs`.

## Verification
- Before the review's fixes: typecheck and commit titles clean; unit tests 1857 passed, 1 skipped; integration tests 896 passed; the hourly copy's, alone, 16 passed. After them, the director's unit tests (295) and the loop's CHK-D8 tests (18) passed. The full check runs again on the branch's last commit. No test-host test was run: none covers these scripts.
- Arbiter at the red-test gate: one blocking change asked for and made (a traced failure that names a branch that never ran). It approved one more loop step in four older tests.
- Review, two rounds by the three reviewers, the arbiter after each. Two blocking findings, both fixed: a stack that exits 75 held up all the others, and a check that was ended had no time to clean up. The arbiter's last word: nothing blocks the delivery.
