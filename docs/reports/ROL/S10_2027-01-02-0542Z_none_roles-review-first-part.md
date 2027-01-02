# fix(roles): correct what the review of the first part found

- **Task ID:** 2027-01-02-0542Z_none_roles-review-first-part
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S10
- **Ticket:** none
- **PR:** none yet · Stack: 29 of 59 on fix/retry-reruns-reviews, base refactor/delivered-record-read
- **Feature flag:** none

## Context
Eleven slices (S1 to S9, S24, S29) changed the same loop one after the other, each reviewed alone. This one reads the whole first part together, as the code now stands, and fixes what only shows when the slices meet. Each finding fixed has its commit; the others are in ROL-D31 or below. It adds no new behavior beyond what the specs already ask for.

## Decisions made during the work
- To confirm: what the review leaves to S11, S12 and S14 (ROL-D31), since each point needs a behavior or a field that no requirement names. Alternative: a slice of its own before S11. To add to the roadmap's items:
  - ROL-S11: "an attempt says on disk that it is being interrupted before its session is signalled".
  - ROL-S12: "one definition of merged, also while a correction is blocked or waits; an impact still due on a merged branch ends `merged`, said in the correction's record; an impact whose branch was moved by hand doesn't hold those of other stacks".
  - ROL-S14: "the choice of the lowest repair is a pure function of `lib/`".
- To confirm: a refresh that was pushed but whose end was lost is recorded afterwards, when only the loop's own merges of the base are on top. A clean merge made by hand in exactly the loop's form is taken for one: its `light` record may stand for a check that never ran, until the stack's full check. Alternative: leave the old tip until the base moves, which blocks the impacts of the stacks. Recorded in the FLW spec, "What it does".
- To confirm: two existing tests outside this feature were changed (the last commit before this report). They failed about one time in two when run alone, also on the base branch. No assertion changed. Alternative: leave them, and the full check fails by chance.

## Findings
- The serious one: interrupted tasks went on up to the number of builders asked for, not the number proven. After a proof was withdrawn, two sessions could work in the same checkout, the second switching the first one's branch. It takes at least two builders, so a VM with the default of one was never exposed.
- Most of the others are one pattern: two files written in an order that loses something when the loop dies in between (an interruption, an impact's result, a refresh). The fix is each time to write last the file that says "finished".
- Undoing a failed refresh could move a local branch the check had switched to. If the check had removed the folder's `.git`, the undo would even have acted on a repository above it.

## Open points
- A loop that dies while interrupted sessions are ending still counts a failed attempt (ROL-D31, to S11). The fix here only removes the longer wait, behind another task's full check.
- The log of a failed check is kept across an interruption, but not across a stop or the end of the quota.
- If the process that runs a full check is killed in the milliseconds between starting it and naming its process group, the check runs on with no time limit and its copy is removed under it. This is older than the feature. A fix changes how every check starts, so it needs its own change.
- Some older tests (`corrector-nested`, `pause-*`, `limit-correction`) leave their stand-in `claude` processes running after they end.
- `docs/glossary.md` lacks "Repair" and "Re-check", and its "Stack walk" entry still says its code name is to be set: it is `lib/stack-walk.mjs`, `walkStep`.
- A few pure helpers still live in the loop file; they can move with S14's split. The name of `pause()` was questioned and kept, as decided in S7.
- Size: about 365 changed lines, without this report, for an aim of 200. More than half are tests, one for each fault.
- Commits beyond the plan: the specs' and design's text, a shared-helper clean-up in the tests, and the two tests above.

## How to check
- Start with `fix(roles): resume interrupted tasks up to the proven builders only`, then the `fix(follow)` commits: each holds its fix and the test that fails without it.
- `node --test --test-name-pattern="ROL-R16|FLW-R12|ROL-R8" skills/director/director-loop.integration.mjs`
- Read ROL-D31 in the spec: it changes what S11, S12 and S14 must do.

## Verification
- On the final code: the typecheck and the unit tests of `skills/` passed (443). The loop's integration suite passed but for one of the two unreliable tests above; once fixed, both passed 10 times in a row, and both still fail when the loop's part is removed.
- Red tests: each new test was seen failing for the intended reason. The arbiter approved those of the first round after asking for changes to three, and the change to the two existing tests. The three written or reworked after the second review were checked by running them without their fix.
- Review: two rounds, the whole first part, then this pull request's own changes. The first had one blocking finding; the arbiter accepted 19 of 21. The second had none blocking; its accepted minor points are fixed. The reviewers did not read those last fixes.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran.
