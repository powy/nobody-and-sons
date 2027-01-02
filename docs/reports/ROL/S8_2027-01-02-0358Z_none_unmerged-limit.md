# feat(roles): hold new items at a limit of unmerged branches

- **Task ID:** 2027-01-02-0358Z_none_unmerged-limit
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S8
- **Ticket:** none
- **PR:** none yet · Stack: 27 of 59 on fix/retry-reruns-reviews, base feat/director-pause
- **Feature flag:** none (no limit until a project sets `unmergedLimit`)

## Context
The director could deliver branches much faster than they were merged, and nothing held it back. A project can now set `unmergedLimit` in its `settings.json`. While that many delivered branches are unmerged, no roadmap item starts for the first time. A running task finishes, and retries, interrupted tasks, corrections, refreshes, impacts and full checks go on. The director's `status.json` says it in `waiting`, for example `6 branches unmerged (limit 6)`, and the log says how many items are held. A merge frees a place. Without the setting nothing changes. This is slice ROL-S8 (ROL-R20, ROL-D29).

## Decisions made during the work
All are recorded in ROL-D29.

- To confirm: a branch counts from its first push to its merge, also while it is being corrected or its correction is blocked. Alternative: count only the tasks in state `done`, so that an item could start during each correction.
- To confirm: the limit doesn't hold the filling of an empty roadmap, which stays under `unreviewedLimit`. The items a fill adds wait. Alternative: hold the fill too.
- To confirm: `waiting` is in the status as soon as the limit is reached, even when no item is left to hold. Alternative: only when an item could start.
- To confirm: when the limit holds an item above a stop item, the log says the limit, not the stop, since removing the stop would start nothing. Alternative: say the stop, as for an item that waits for a merge.

## Findings
- The loop's list of merged tasks holds only tasks in state `done`. A branch merged while its correction is blocked is not in it, and would have held the roadmap until someone answered that correction. The count also looks for the branch's work in `main`.
- After a merge, the next item can start one step later than the step that sees it: the branches of the chain left behind get their full check first (CHK-D8).

## Open points
- A delivered branch that will never be merged counts for good. The runbook says to raise the limit for it.
- With several builders, tasks already running can take the count past the limit.
- The host's review report lists only the gate's holds, so it shows neither this limit nor a pause.
- One commit more than the slice's plan: what the review asked for.
- A `settings.json` with the new key stops a loop that doesn't know it: `provision-vm` comes first, as the runbook says.

## How to check
- `node --test skills/director/lib/settings.test.mjs skills/director/lib/delivered.test.mjs skills/director/lib/turns.test.mjs`: the setting, the count, and what is held.
- `node --test --test-name-pattern="^ROL-R20" skills/director/director-loop.integration.mjs`: the loop at the limit, about 25 seconds.
- Read `unmergedHoldNow` in `skills/director/director-loop.mjs` and the `held` case of `blocker` in `skills/director/lib/turns.mjs`.

## Verification
- While working: the typecheck and the loop's 592 integration tests passed on the code before the review's changes. After them, the director's 442 unit tests and the 9 integration tests of ROL-R20 passed.
- Red tests: the arbiter first refused them, for want of the case of a branch merged while its correction is blocked. It was added, with the full checks at the limit and the fill. The arbiter later approved the correction of one test, which expected the next item one step too early, and the test changes that came with the review.
- Review: no finding on correctness or risk, five minor ones on design. Four were accepted and fixed. The arbiter rejected the fifth, another name for `waiting`, because the user's plan for this slice prescribes that name. The reviewers did not read those fixes.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran.
