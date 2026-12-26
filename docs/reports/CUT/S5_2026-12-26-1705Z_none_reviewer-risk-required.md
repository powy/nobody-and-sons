# feat(cut): require the risk reviewer on every pull request

- **Task ID:** 2026-12-26-1705Z_none_reviewer-risk-required
- **Spec / slice:** docs/specs/CUT-cut-and-review-once.md, slice CUT-S5
- **Ticket:** none
- **PR:** none yet · Stack: 12 of 59 on fix/retry-reruns-reviews, base fix/build-cache-cap
- **Feature flag:** none

## Context
The director's loop accepted a finished task without a run of the risk reviewer, which was left to the review skill's judgment and was skipped on sensitive branches of a managed project. The loop now requires a finished run of `reviewer-risk` beside those of the arbiter and the two other reviewers, judged from the session's own log (CUT-R4). Without it the attempt fails before the full check and the push, and the refusal and the retry's prompt name it.

A correction is judged the same way; upkeep and impact sessions still need no review. The task sessions' rules name the four agents, and CHK-R9 is amended: its sentence that left the risk reviewer out is struck, with the reason.

## Decisions made during the work
- To confirm: the arbiter's run on the findings must start after the risk reviewer's end too.
  CHK-R9 orders the arbiter after the required reviewers, and this one is now required. It replaces the choice made with the arbiter's order, when the risk reviewer was optional and its end was not waited for. The alternative is to require its run without waiting for it. Recorded in CHK-R9.
- To confirm: no transition for a session that began under the old rules.
  It is refused if it is judged by the new loop without a risk review: one failed attempt, or a blocked task when it was the last one allowed. Its commits stay on the branch. The alternative is to judge by the attempt's start date. `provision-vm` installs the loop only while the director is stopped, which leaves few such sessions.
- `TASK.md` says to run the risk reviewer even where a review skill keeps it for sensitive changes: the skill installed in a VM can be older than the loop.
- Expected commits: one more than planned, for the review's correction of a test.

## Findings
- The trial changed the list of agents only. Here the same list also drives the arbiter's order and the retry's text, both added since.

## Open points
- The loop is best installed when no finished session waits to be judged (second decision above), and in the same `provision-vm` run as the review skill of CUT-S7.

## How to check
- `node --test skills/director/lib/review-ran.test.mjs skills/director/lib/review.test.mjs`
- `node --test --test-name-pattern="CHK-R9|CUT-R4" skills/director/director-loop.integration.mjs`: a task, then a correction, refused without the risk reviewer and delivered with it.

## Verification
- On the code, before the review: typecheck clean; unit tests 1843 (1842 pass, 1 skipped); integration 883 of 883, the hourly copy's file left out. After the review's correction, the changed test passes. The full check, the hourly copy included, runs on the branch's last commit. Test-host tests did not run: no code they cover changed.
- Red-test gate: six unit and three integration tests failed for the missing agent. The arbiter asked for two exact edits, so that a push of the refused correction would be seen and a test would fail on its assertion; with them it approved the tests.
- Review: one round, reviewer-correctness, reviewer-design and reviewer-risk in parallel, then the arbiter. Nothing blocking. One minor finding, a test helper written twice, was accepted and fixed; the arbiter approved that edit, and no reviewer ran again after it.
