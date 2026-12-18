# feat(director): refuse a done whose session never ran the arbiter and the reviewers

- **Task ID:** 2026-12-18-2315Z_none_review-required
- **Spec / slice:** docs/specs/CHK-full-checks.md, slice CHK-S4
- **Ticket:** none
- **PR:** none yet · base: fix/director-survives-failed-commit (stack 4 of 8, base fix/first-slices-review)
- **Feature flag:** none

## Context
A director session could end done without having run the arbiter on its tests or the review skill's reviewers: a rule the model reads and may skip. The loop now judges it from the session's own log (the stream-json file in sessions/), never from what the session says. Before the full check and the push of a done task, it requires that the session itself launched the arbiter, reviewer-correctness and reviewer-design agents and that each finished (the log holds its completed task notification; an agent that was only started, failed, or is mentioned in text does not count). A session missing any of them fails the attempt, and the reason, naming the missing agents, reaches the retry's prompt with the earlier attempts. The requirement is CHK-R9, added to the spec as slice CHK-S4; TASK.md tells sessions about it.

## Decisions made during the work
- To confirm: reviewer-risk is not required, since the review skill calls it only on sensitive diffs; the required set is the arbiter, reviewer-correctness and reviewer-design.
- To confirm: an agent counts only when its completed notification is in the log, because real agents run in the background and the launch acknowledgement alone proves only the start (the correctness review found this against real logs).
- To confirm: upkeep, impact and correction sessions are not required to run the review; CHK-R9 covers a task's done as the roadmap item says. A correction's done passes the same delivery, so it is covered too.
- To confirm: the check runs after the review-document check and before the full check, so a missing review costs no check run.

## How to check
- `node --test skills/director/lib/review-ran.test.mjs`
- `node --test skills/director/director-loop.integration.mjs` (the two CHK-R9 tests: no agents, then retry; only the arbiter)
- `npm run typecheck`

## Verification
- Unit tests of skills/director/lib: 206 passed before the change; review-ran: 8 passed. Loop integration: 123 passed. Typecheck clean.
- Full check (`npm ci`, typecheck, `node --test`, commit titles): green, 1684 passed. The base image's list of the loop's scripts now includes `lib/review-ran.mjs`; without it the layer test failed.
- Real logs: the gate finds the arbiter and the three reviewers in the earlier review session and only two reviewers in the CHK-S1 session.
- Arbiter at the red-test gate: approved. Its gaps (a retry must be judged on its own session's log only, a missing log reads as all missing) are not pinned by a test; the first holds by reading `attempts.at(-1).session`.
- Review: reviewer-correctness found the async-launch gap (fixed, with tests of the real shapes); reviewer-design's findings on the reason text, the unused parameter and the nested call were applied; the shared log-line parser and the stub's modes were left as they are. No test-host test applies.

## Open points
- Upkeep and impact sessions are not checked for a review run.
- A session that launches the agents but ignores their findings still passes: the loop sees the run, not the outcome.
