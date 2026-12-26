# fix(checks): require an arbiter run after the last reviewer

- **Task ID:** 2026-12-26-0104Z_none_arbiter-after-reviews
- **Spec / slice:** docs/specs/CHK-full-checks.md, CHK-R9 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 5 of 55 on fix/retry-reruns-reviews, base fix/worktree-commits-kept
- **Feature flag:** none

## Context
The director's loop accepted a task answered done when its session's log held one finished run of the arbiter, whenever it ran. The run on the red tests was enough: on 2026-12-23 a managed project's task was delivered with nobody having triaged its reviews. CHK-R9 now also requires a finished arbiter run that starts after the last end of reviewer-correctness and reviewer-design, by their order in the session's own log. Without it the attempt fails before the full check and the push, with the reason `arbiter: not run on the review's findings`, and the retry's prompt names it. A review run again after a fix needs an arbiter run of its own. TASK.md tells a session about the two runs and what to ask the arbiter when no finding is blocking. The required agents and a first attempt's prompt do not change.

## Decisions made during the work
- To confirm: a finished agent continued with a message (`SendMessage`) counts as a run that starts at that message, for the reviewers and the arbiter alike. Most re-reviews in the real logs are done this way, and would otherwise go unseen. Alternative: count only launches by the `Agent` tool. Recorded in CHK-R9.
- To confirm: the end of reviewer-risk is not waited for, since it is not a required agent. An arbiter started while only reviewer-risk still runs is accepted. Alternative: count its end when it ran. TASK.md asks for the arbiter after the last reviewer, whichever it is.
- To confirm: a reviewer run that failed or never ended after the arbiter's run counts for nothing, as before for every agent. Alternative: refuse the attempt. Recorded in CHK-R9.
- To confirm: TASK.md sends the arbiter every finding, minor ones included, and asks for the run even when there are none, because the loop requires it on every task. The kit's review skill, which sends it only the blocking ones, and the kit's arbiter do not change: the exception is the director's.

## Findings
- A message to a finished agent is answered at once, then logs a run of its own under the message call's id: `task_started` with the agent's type, later `task_notification`. A message to an agent still running logs no new run, and that agent ends under its launch's id.
- Read against the 21 earlier task sessions logged in this repository's VM on 2026-12-25 and 26, the rule accepts 4. In the 17 others the last reviewer ended after the last arbiter run had started, often because the arbiter was launched beside the reviewers or a second review had no arbiter run.

## Open points
- `launchedAgents` and `missingAgents` in `review-ran.mjs` are now used only by their tests. A later cleanup can remove them and move those tests to `reviewMissingVerdict`.
- The rule reaches a running director once the skill's files are installed again in its VM. TASK.md and the loop must be installed together: with the old TASK.md, most sessions would lose an attempt.
- Size: about 240 changed lines before this report, for an aim of 180. The runs of agents continued with a message, and their tests, make the difference.

## How to check
- `node --test skills/director/lib/review-ran.test.mjs`
- `node --test --test-name-pattern="CHK-R9" skills/director/director-loop.integration.mjs`: a session whose arbiter ran only before the reviewers is refused with nothing pushed or checked, then its retry is told and passes.

## Verification
- Full checks, all green: typecheck, commit titles, unit tests (1731 passed, 1 skipped), integration tests (770 passed) and the hourly copy's (16 passed). No test-host test was run: the change touches no host or VM code.
- Arbiter at the red-test gate: approved, no blocking gap. Three suggested tests or fixture changes were added: a subagent's own arbiter run, a queued message, the start event of a launch.
- Review, two rounds (reviewer-correctness, reviewer-design), the arbiter run after each: nothing blocking. Round 1's six minor findings were accepted and fixed; the arbiter approved the two test changes they needed. Round 2, on the final code, left one minor finding, deferred by the arbiter (first open point). reviewer-risk was not run: no sensitive area is touched.
