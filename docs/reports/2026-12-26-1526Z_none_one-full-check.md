# feat(checks): reuse a full check the session passed on the same commit

- **Task ID:** 2026-12-26-1526Z_none_one-full-check
- **Spec / slice:** docs/specs/CHK-full-checks.md, CHK-R2, CHK-R4, CHK-D6 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 9 of 59 on fix/retry-reruns-reviews, base main
- **Feature flag:** none

## Context
On a managed project, on 2026-12-25, the same check of about 20 minutes ran twice on the same commit for every item: once in the session, once in the director's loop. A session now runs its full check with `nbs-director full-check`: the project's `fullCheckCommand` in a clean copy of HEAD, as the loop does. A pass is recorded in the director's folder as `check-passes/<commit>.json`. At the delivery of a task or a correction, the loop reuses a pass of exactly the branch's tip, with the same command, less than a day old, and says so in its log and in the checks record. Any other case runs the check as before (CHK-R1, R4, CHK-D6).

The setting `reuseFullCheck`, true by default, turns the reuse off. `TASK.md` asks for this check once, on the final commit. The light check and the checks of a refresh, an upkeep or an impact are unchanged.

What the rule rests on: the pass is written by the factory's own script, in a folder a session is told never to write. It is not a protection, since a session runs as the same user as the loop and could write the file. The checks a project runs on its pull request stay outside the VM's reach. The helper's run also differs a little from the loop's: it drops the session's `DIRECTOR_*` variables, but any other variable the session exports reaches the check.

## Decisions made during the work
- To confirm: CHK-D6, with the reuse on by default. It amends CHK-D3 (the full suite still runs on every delivered commit, but once) and CHK-D2 in part (the loop still decides, on a run a script made in the session). Recorded in the spec.
- To confirm: in `TASK.md` the full check comes last, after the report's commit. A pass of an earlier commit is never reused, so the report can't give the result of that check: it says that it runs on the last commit. Alternative: reuse a pass when only `docs/` changed since. Recorded in the agent-log.
- To confirm: one run at a time in a checkout, by a lock; a second one exits 2. Added after the review: two runs shared the folder of their copy, and a false pass could stay. The loop's own lock is reused (`lib/lock.mjs`).
- To confirm: a pass is recorded only when the copy is still at the commit when the command ends. A project whose full check commits in its copy always gets exit 1 from the helper; the loop then runs the check itself.
- To confirm: `check-passes/` is never committed in the director's folder, as `fill/` isn't. The lasting trace is the `note` of the checks record, which the host's reader ignores.
- To confirm: the results of upkeep and impact sessions don't reuse a pass, since the item leaves the checks of a refresh alone.
- The commits differ from the plan: the moves of shared code (clean copy, git, lock, `/proc` readers) are commits of their own, and the review's fixes follow the planned four.
- Size: about 750 lines added for 320 aimed at, 340 of them tests; the lock and the moves of existing code make most of the rest.

## Findings
- Node's `spawnSync` refuses a time limit that is not a whole number of milliseconds, which `taskHours: 1.1` gives.
- After a time limit, `spawnSync` still reports exit status 0 when the command handles the signal and exits 0.

## Open points
- The lock follows the helper, not the command it started. When only the helper is killed, or at the time limit (only `sh` gets the signal), the command's children may go on and disturb the next run through ports or files. They can't record a pass. The loop's own check has the same limit.
- A killed helper leaves its copy in the temporary folder. The next run in the same checkout removes it; above `maxConcurrentTasks` 1, the checkout is the task's worktree and no later run may come.
- In the loop, older than this change: a check cut off by its time limit that exits 0 still passes (`fullCheckVerdict`, `checkFailure`), and `taskHours: 1.1` makes `runFullCheck` fail every attempt and `runCheck` end the loop. The same two one-line fixes as in the helper would do.
- A command that itself exits 2 can't be told from "nothing ran" by the status alone; the message tells them apart.
- `director-loop.mjs` builds the check log's path by hand in five places, and `recordPush` takes seven parameters.
- "Check pass" (`check-passes/<commit>.json`), not to be confused with the checks record, has no row in the glossary.
- The helper and the new `TASK.md` reach a VM at its next `provision-vm`.

## How to check
- `node --test skills/director/lib/check-passes.test.mjs skills/director/director-full-check.integration.mjs`: when a pass counts, the clean copy, the record, the lock, the exit statuses.
- `node --test --test-name-pattern="CHK-D6" skills/director/director-loop.integration.mjs`: the check runs once with a pass for the tip, and twice in every other case.
- Read step 3 of "Before you answer `done`" in `skills/director/TASK.md`.
- In a VM, after `provision-vm`: in the checkout, `nbs-director full-check`, then `ls ~/director/<project>/check-passes`.

## Verification
- On the code, all green: typecheck, commit titles, unit tests (1816 passed, 1 skipped), integration tests (828 passed) and the hourly copy's (16 passed). A comment and one test came after; the helper's suite then passed (10). The full check runs again on the branch's last commit. No test-host test was run: none covers these scripts.
- Arbiter at the red-test gate: two blocking changes asked for and made (the task's prompt was not proved to name the helper; the test of `TASK.md` was too weak), with five minor ones.
- Review, three rounds (reviewer-correctness and reviewer-design in each, reviewer-risk in the first two), the arbiter after the first and the last. One blocking finding, fixed: overlapping runs in one checkout. The minor ones were fixed or are under "Open points"; three were rejected, in whole or in part (the glossary is reserved to other items, two contradicted approved tests or their approval). The arbiter's last word: nothing blocks the delivery.
