# fix(checks): tell a retry to run the reviews again on its final code

- **Task ID:** 2026-12-25-1950Z_none_retry-reruns-reviews
- **Spec / slice:** docs/specs/CHK-full-checks.md, CHK-R9 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 55 on fix/retry-reruns-reviews, base main
- **Feature flag:** none

## Context
The director's loop refuses a task answered done when that session's own log shows no finished run of the arbiter, reviewer-correctness and reviewer-design agents (CHK-R9). A retry's prompt only quoted the earlier failure, so a session that found the work already reviewed skipped the agents and lost its attempt: three retries out of three on 2026-12-23. The prompt of every attempt after the first, a correction's retry included, now asks for the three agents again on the code as it ends, and says that only this attempt's own log is judged. When the last attempt was refused for a missing review, the prompt also names the agents that were missing. A first attempt's prompt does not change. CHK-R9 in the spec says so. Which agents are required does not change.

## Decisions made during the work
- To confirm: the text is given after any earlier attempt, also one that was blocked, stopped or ended by the quota, not only after a failed one. Each attempt is judged on its own log, so each needs it. Alternative: failed attempts only. Recorded in CHK-R9.
- To confirm: a correction's first attempt does not get the text, only its retries. It is judged the same way, and relies on TASK.md's general rule as a task's first attempt does. Alternative: give it the text too, by passing all the task's attempts in `correctionPrompt`. Recorded in CHK-R9.
- To confirm: the missing agents are read from the start of the attempt's recorded reason, up to its first colon, instead of from a new field of the task state file, whose format is a contract. Alternative: a field kept by `endAttempt`, as `check` is. Recorded in the comment on `NO_RUN` in `skills/director/lib/review-ran.mjs`.

## Open points
- The integration test compares a first attempt's whole prompt with a literal text, to prove it unchanged to the byte. A later rewording of any part of that prompt has to update it.
- The text reaches a running director only once the skill's files are installed again in its VM.

## How to check
- `node --test skills/director/lib/review-ran.test.mjs skills/director/lib/corrections.test.mjs`
- `node --test --test-name-pattern="CHK-R9" skills/director/director-loop.integration.mjs`: a retry after a missing review, a retry after another failure, and the first prompt compared to the byte.

## Verification
- Full checks, all green: typecheck, commit titles, unit tests (1709 passed, 1 skipped), integration tests (746 passed) and the hourly copy's (16 passed). The parts of the command were run side by side. No test-host test was run: the change touches no host or VM code.
- Arbiter at the red-test gate: approved, no blocking gap. Two of its suggestions were added: a blocked session whose summary imitates the refusal is not one, and a correction's first prompt is the same whatever the task's own attempts. The comparison of the first prompt to the byte passed on the code before the change.
- Review, two rounds (reviewer-correctness, reviewer-design): nothing blocking. Of four minor findings, three were applied: the comment on `NO_RUN`, the review paragraph placed after the full-check one, CHK-R9's words on a correction's first attempt. The fourth, dropping the literal copy of the first prompt, was not: the item asks for that proof. The second round, on the final code, found nothing. reviewer-risk was not run: no sensitive area is touched.
