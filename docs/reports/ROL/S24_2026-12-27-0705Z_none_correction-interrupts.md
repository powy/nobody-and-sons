# feat(roles): a correction the owner asks for interrupts the running task

- **Task ID:** 2026-12-27-0705Z_none_correction-interrupts
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S24
- **Ticket:** none
- **PR:** none yet · Stack: 19 of 58 on fix/retry-reruns-reviews, base feat/report-is-last-commit
- **Feature flag:** none

## Context
A correction of a delivered branch waited for the end of the running session, which can last hours. The director's loop now ends the running sessions as a stop does, with their work kept in a commit and their attempts recorded as `interrupted`, not counted as failed. It runs every pending correction, then goes on with the interrupted task in the same Claude session; if that session can't be resumed, a new attempt starts from the kept work. A running fill of the roadmap is ended too, and its valid items are kept. When a correction can't interrupt what runs, `status.json` says why it waits. The setting `correctionsInterrupt` (true by default) turns the interruption off. This is slice ROL-S24 (ROL-R16, ROL-Q20); `--urgent` comes with ROL-S23. It amends FLW-R4, FLW-R8, CHK-R9 and the director's contracts.

## Decisions made during the work
- To confirm: what "at most twice in a row" counts (ROL-D20). An attempt ended by a stop, by the quota or by a failed resume is ignored: it neither counts nor starts the count again. Any other end starts it again. Alternative: a stop or a quota starts it again, but an item could then be interrupted without end.
- To confirm: the interrupted task goes on right after the corrections, before the refreshes, even if a stop item is now ahead of it in the roadmap: it was already running (ROL-D20). Alternative: the stop item holds it.
- To confirm: a correction of a delivered branch runs before an older answer to a task still to be built (ROL-D20). The order was strictly the oldest first, and the answer's session would have held the correction. Alternative: keep the oldest first.
- To confirm: the session of an answer to a blocked task is not interrupted before ROL-S13, because it runs as a correction until then; the status says that the correction waits for it. Alternative: interrupt it as a build session.
- When several tasks run and one was already interrupted twice in a row, none is interrupted: a correction starts only when no session runs, so ending the others would gain nothing.
- A resumed session is judged by the general review command its first prompt gave, whatever the settings became.

## Findings
- **The CLI's resume, tried for real** (version 2.1.358, no terminal, the loop's flags: `-p`, `--output-format stream-json --verbose`, `--model`, `--effort`), with a small session on the `haiku` model. The session was ended by SIGINT to its process group while a command ran: exit 0, one `session_id` in its log. `--resume <id>` with the same flags went on under the same id, exit 0, and the session still knew a word it had been given and the command it was running.
- The resumed model believed that the user had refused the command the interruption ended. The resume prompt therefore says that nobody refused anything.
- With an id it doesn't know, the CLI exits 1 at once, with a `result` event that has no turn and the error "No conversation found with session ID". The loop knows a failed resume by the absence of any turn in the log.
- The gate rewrote `status.json` with a fixed list of the loop's fields. It now keeps every field it doesn't own.

## Open points
- Size: about 770 lines added before this report, for an aim of 340. Tests are 470 of them: each hold, several tasks at once, a fill, a round of refreshes and a failed resume needed a case of their own.
- The commits differ from the slice's plan in two ways: all the first red tests are in the first commit, those of the resume included, and a fourth commit holds the review's fixes.
- Not tried: a resume by the loop itself with the real CLI, on a long session. The loop's tests use a stub that answers as the CLI was seen to.
- A correction starts within a step or two of the loop (60 seconds each), plus the time the session takes to end. It still waits for a full check the loop is running.
- If the quota runs out during a resumed session, the task restarts in a new session from its branch, as before this change.
- A VM gets this at its next `provision-vm`.

## How to check
- `node --test skills/director/lib/interruptions.test.mjs skills/director/lib/corrections.test.mjs`: the count in a row, the session id, the failed resume, the resume prompt, what interrupts and in which order.
- `node --test --test-name-pattern=ROL-R16 --test-name-pattern=ROL-Q20 skills/director/director-loop.integration.mjs`: the loop against a stub session and a scratch mailbox.
- In `skills/director/director-loop.mjs`, read `interruptionOf` (when it interrupts), `resumeInterrupted` (when the task goes on) and `startSession` (the resume).
- On a VM, with a task running: send a correction of a delivered branch with `nbs correct`, then look at the task's file in `tasks/`. Its attempt is `interrupted` with a `sessionId`, and the next one names the same id in `continues`.

## Verification
- Unit tests: 1949 run, 1948 passed, none failed, one skipped. Typecheck: clean.
- Integration tests of `skills/`: all passed, the loop's 240 included.
- Red tests: the arbiter asked for six changes, all made as written; with them it approved the tests.
- Review: three reviewers, no blocking finding, six minor ones, all accepted by the arbiter and fixed. One was a real fault: with several tasks running, the full check of one that had ended could make an interrupted one count as past its time limit. Its test was seen failing without the fix. The reviewers did not run again after these fixes.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran: nothing here changes the system.
