# feat(roles): interrupt the running task for every known correction

- **Task ID:** 2027-01-01-1944Z_none_every-correction-interrupts
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S29
- **Ticket:** none
- **PR:** none yet · Stack: 23 of 59 on fix/retry-reruns-reviews, base feat/stack-walk
- **Feature flag:** none

## Context
A build session stopped only for a correction written by hand. A merge conflict, a check that failed after a refresh, or an impact waited for the session's end, which can be hours away. Now every known correction interrupts it, whoever or whatever caused it: the work is kept, one interruption serves all that waits, and the same session goes on afterwards. While a session runs, the loop reads the mailbox at each step and asks `git merge-tree`, once per pair of tips, whether a base that moved conflicts with its branch. A base that merges cleanly still waits for the session's end. An item is interrupted at most twice in a row, whatever the causes, and `correctionsInterrupt` turns all of this off. This is slice ROL-S29 (ROL-R13, ROL-R16, ROL-D24, ROL-D25).

## Decisions made during the work
All are recorded in ROL-D25.

- To confirm: only a branch and its own base are compared. When `main` merges cleanly into the lowest branch of a stack but would conflict above it, this is seen once the lowest one is refreshed, between two sessions. Alternative: merge the whole stack in memory at each step.
- To confirm: once the task is interrupted, the written corrections go first, then the repairs from the bottom of each stack, then an answer to a blocked task, then the interrupted task. A repair goes before an answer even when no task is interrupted. Alternative: the answer first, as before, which held the repair for a whole build session.
- To confirm: a repair that the corrector's worktree can't make interrupts nothing and holds nothing, as ROL-D22 has it for refreshes. A repair that waits for another reason (two interruptions already, the quota, the disk) lets no new item start beside the running sessions. Alternative: hold the roadmap in both cases.
- To confirm: in `status.json`, `correctionWaits` is `{branch, reason}` for a correction that has no file. Nothing on the host reads the field yet. Alternative: a made-up file name.
- To confirm: with `correctionsInterrupt` off, no conflict is looked for and the status doesn't say that one waits. Alternative: look for it only to say it.

## Findings
- `git merge-tree` exits 1 for a conflict and also for a commit it doesn't have. Only the tree it prints tells them apart, so the loop reads both.
- A fetch rewrites `FETCH_HEAD`, which a session in the same checkout may be about to use. The fetch made beside a session leaves that file alone and starts no garbage collection.
- The loop's file held no list of what a correction is: the order of its steps said it. `correctionsDue` is now that list.

## Open points
- Size: about 310 changed lines of code and documents and 380 of tests before this report, for an aim of 260. The tests start the loop for each kind of correction and each reason to wait.
- Two commits more than the slice's plan, for what the reviews found.
- A correction file with a wrong name is set aside only once the repairs end, when a task is interrupted or an answer waits. Nothing is lost.
- Two older tests can fail when the machine is busy: "a watcher that dies says nothing of the code" and "when the checks' runner dies". The command they check kills its parent, perhaps before the parent has noted what to end. The second also fails on the base branch. Neither is changed here.
- The S4 test "a correction whose walk the corrector's worktree can't make" could use the new `blockCorrector` and `pushByHand` helpers: left for ROL-S10.

## How to check
- `node --test skills/director/lib/corrections.test.mjs`: what is a correction, in which order, and what isn't one.
- `node --test --test-name-pattern="ROL-R1[36]" skills/director/director-loop.integration.mjs`: the loop against a scratch mailbox. The first ROL-S29 test plays two stacks that conflict with `main` during one session.
- Read `correctionsDue` in `skills/director/lib/corrections.mjs`, then `interruptionOf` and `repairStep` in `skills/director/director-loop.mjs`, then the order of their calls in `step`.
- On a VM, when `main` conflicts with a delivered branch during a session: the log says `interrupted for the correction of <branch>: main conflicts with it`, then the upkeep session, then that the task goes on in the interrupted session.

## Verification
- Unit tests: 2079 run, 2078 passed, none failed, one skipped. Typecheck: clean.
- The loop's own integration file, run in parallel parts on the final code: 304 of 305 passed. The other, "a watcher that dies says nothing of the code", passed each time it was run outside the parallel parts. The tests with a computed name, not in these parts, passed apart.
- Red tests: the arbiter asked for nine changes, all made or planned for the documents, then approved the tests before the code.
- Review: 12 findings, one blocking (an answer to a blocked task started before the repair that had interrupted the builder). The arbiter accepted ten, all fixed, and rejected two: the slice's row, due in this commit, and the change to the S4 test.
- The correctness reviewer then read the fixes: nothing blocking, three minor findings, fixed except the delay listed under Open points. The arbiter approved the added tests and found nothing blocking open. No reviewer but the arbiter read the last three fixes.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran: nothing here changes the system.
