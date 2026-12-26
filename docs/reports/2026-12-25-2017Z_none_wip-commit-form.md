# fix(director): give the commit that keeps unfinished work a form any project accepts

- **Task ID:** 2026-12-25-2017Z_none_wip-commit-form
- **Spec / slice:** docs/specs/DSK-vm-disk-safety.md, DSK-R3, DSK-Q4 and DSK-D4 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 2 of 55 on fix/retry-reruns-reviews, base fix/retry-reruns-reviews
- **Feature flag:** none

## Context
When a session's attempt ends, the director's loop commits what it left uncommitted. That commit had a title alone, which named the director. On 2026-12-17 a managed project's `commit-msg` hook, which required a body, refused it, and that project's rules also keep agents' names out of the history. The commit is now titled `chore: keep the unfinished work of <id>`, with a body that says what it holds and gives the attempt's result on its second line (DSK-D4). The next attempt's advice to fold such commits still recognizes the old title, which existing branches may hold. The commit still skips the `pre-commit` and `commit-msg` hooks (DSK-Q4), and a hook that refuses it anyway blocks the task with the hook's message (DSK-R3).

## Decisions made during the work
- To confirm: the result line reads `Result: <result>`, e.g. `Result: failed`. Alternative: a sentence. Recorded in DSK-D4 and the agent-log.
- To confirm: `--no-verify` stays, as DSK-Q4 was approved with it. The new form therefore matters for a `prepare-commit-msg` hook, which git runs all the same, and for the rules a project applies to its history. Alternative: drop the flag, so that a `commit-msg` hook judges the commit and a refusal blocks the task. Recorded in the agent-log.
- To confirm: the body is the same whatever the result, also when the session answered `done` and no next attempt follows. Alternative: leave out "the next attempt goes on from here" for that result. Recorded here only.

## Findings
- `--no-verify` does not skip `prepare-commit-msg`. The hook tests use that one: a refusing `commit-msg` hook, which DSK-R3's row of the test plan named, never runs on this commit. The row is corrected.

## Open points
- A task answered `done` with files left uncommitted has this commit pushed as it is, although DSK-Q4 says it never is: the advice to fold it reaches only a next attempt. This was so before the change.
- The body's first line is longer than 72 characters. A project that refuses such lines in a `prepare-commit-msg` hook would still refuse the commit.
- The new form reaches a running director only once the skill's files are installed again in its VM.

## How to check
- `node --test skills/director/lib/work-in-progress.test.mjs`: the whole message, and both titles recognized.
- `node --test --test-name-pattern="DSK-" skills/director/director-loop.integration.mjs`: a hook that requires a body lets the commit pass; one that refuses everything blocks the task with its message.

## Verification
- Full checks, all green: typecheck, commit titles, unit tests (1712 passed, 1 skipped), integration tests (748 passed) and the hourly copy's (16 passed). The parts of the command were run side by side. No test-host test was run: the change touches no host or VM code.
- Arbiter at the red-test gate: approved, no blocking gap. Its suggested assertion on the title was added, and the spec lines it named were updated.
- Review, one round (reviewer-correctness, reviewer-design): nothing blocking, four minor findings. Two were the same and were applied: the message form is a dated decision, DSK-D4, instead of an addition to DSK-Q4's approved answer. That edit of the spec came after the round; the code did not change. The body's words for `done` are left to confirm above. Dropping the form without a result was not done: the item asks for it. reviewer-risk was not run: no sensitive area is touched.
