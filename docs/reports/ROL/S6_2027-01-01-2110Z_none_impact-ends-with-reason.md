# fix(roles): end an impact that can't become ready, with its reason

- **Task ID:** 2027-01-01-2110Z_none_impact-ends-with-reason
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S6
- **Ticket:** none
- **PR:** none yet · Stack: 25 of 59 on fix/retry-reruns-reviews, base feat/recheck-on-base-move
- **Feature flag:** none

## Context
After a correction, each branch built on the corrected one is due an impact session, which checks whether it needs the same change. When the correction could no longer reach a branch, its impact stayed due forever, held the ones above it, and nothing said so. The loop now ends such an impact at the start of a step. It ends as failed when its branch, or one below it, can't follow its base. It ends as merged when a branch below was merged without the correction. The reason is one line in the impact's record and in the review report, and the impact above can then start. This is slice ROL-S6 (ROL-R10, ROL-D27).

## Decisions made during the work
All are recorded in ROL-D27, except the last, which is in ROL-R10.

- To confirm: an impact also ends when the branch that can't follow is one below its own, if the correction must come through it. Alternative: end only the impact of the branch that can't follow, which leaves those above due, unsaid.
- To confirm: of several corrections in one impact, only those that can't come are ended. The others stay due. Alternative: end the whole impact, and lose the check of a correction that did arrive.
- To confirm: an impact ends as merged even if the corrected branch may bring the correction to `main` later. Alternative: wait for that merge, with the impacts above held until then.
- To confirm: this is done at each step, even while a build session runs. Alternative: only between sessions, which can hold the impacts above for hours.
- To confirm: the requirement's second case, "its corrected base was merged at an earlier tip", is read as a branch between the corrected one and the impact's. The corrected branch itself, merged at its earlier tip, doesn't count as merged (FLW-D12), and its correction still comes up. A test holds this.

## Findings
- The mailbox as last fetched can be older than a correction's push. An impact whose corrected branch is still below it is therefore never ended for a missing commit.
- The review report reads only the corrected task's record. That record is now written before the impact is removed, so a failed write or a killed loop can't lose the line.
- One existing test relied on the old behaviour: the impact of a branch that can't follow stayed due. It now uses an impact on another branch, and still proves that a freed correction goes before an impact session.

## Open points
- Size: about 320 changed lines, above the aim of 200, more than half of them tests. The tests play both cases, a stop, a failed write and a git failure.
- Two commits more than the slice's plan: a small refactor first, and the fixes for what the reviews found.
- Not tested: nothing is ended while a task's own end is kept in memory because its file couldn't be written.
- An impact could still be ended wrongly if git fails on the merge check of a merged branch that is also marked as not following, while `main` has the correction and the branch above doesn't yet. All of these must hold at once.
- If an end is half written, listed in a review report, then made again with another result, the report doesn't list the second one.
- A session's own end still writes the impact's task before the corrected one, as before: a loop killed in between loses that report line.
- The line said when git can't compare two commits speaks of "the correction" even when the commit is a base's tip.

## How to check
- `node --test skills/director/lib/impact.test.mjs`: which impacts end, with which result and reason.
- `node --test --test-name-pattern="ROL-R10" skills/director/director-loop.integration.mjs`: the loop against a scratch mailbox.
- Read `stuckImpact` in `skills/director/lib/impact.mjs`, which decides, then `endStuckImpacts` and `endStuckImpact` in `skills/director/director-loop.mjs`. `stuckImpact` deserves the most attention: an impact ended is not tried again.

## Verification
- While working: the director's 433 unit tests pass and the ROL-R10 integration tests pass. Before the review's fixes, all 334 integration tests of the loop and the typecheck passed.
- Red tests: the arbiter asked for two more cases, both added, and approved the tests. It also approved the change to the existing test.
- Review: nothing blocking. The first look gave nine minor findings, all fixed. The three reviewers then read those fixes and gave six more minor findings, all fixed. The arbiter checked the final code and found nothing blocking. The reviewers did not read the last six fixes.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran: nothing here changes the system.
