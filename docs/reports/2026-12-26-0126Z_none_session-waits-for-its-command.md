# fix(director): tell sessions how to wait for a long command

- **Task ID:** 2026-12-26-0126Z_none_session-waits-for-its-command
- **Spec / slice:** none (rules file of docs/specs/DIR-director.md, DIR-R7)
- **Ticket:** none
- **PR:** none yet · Stack: 6 of 55 on fix/retry-reruns-reviews, base fix/arbiter-after-reviews
- **Feature flag:** none

## Context
On 2026-12-25 a task session of a managed project waited 43 minutes, until a person ended it, on a loop that looked for its check's name among the processes. Such a loop finds the waiting shell itself, whose command line holds the name, and never ends. TASK.md now says, at the step of the full checks, to run a long command in the foreground or to wait for the command itself, and never to loop on `pgrep -f <name>` or `ps | grep <name>`. A correction session follows the same rule, since CORRECTION.md builds on TASK.md (DIR-R7).

## Decisions made during the work
- To confirm: TASK.md also allows the tool's own background mode, and says to raise the tool's time limit. A full check can outlast one foreground call, and `wait <pid>` works only in the shell call that started the command. Alternative: name only the foreground and `wait <pid>`. Recorded in the agent-log.

## Findings
- Tried in bash: a loop on `pgrep -f <name>` and one on `ps ax | grep <name>`, with a name no process has, both still ran when stopped after 4 seconds. `wait <pid>` from another shell returns 127 at once, which could pass for the end of the command.

## Open points
- TASK.md doesn't tell a session not to end while a command it started in the background still runs. Sessions of a managed project have done so.
- The rule reaches a running director once the skill's files are installed again in its VM.

## How to check
- `node --test skills/director/lib/review.test.mjs`: the test on waiting for a long command reads the rule in the section "Before you answer `done`".
- Read the bullet "Waiting for a long command" in `skills/director/TASK.md`.

## Verification
- Full checks, all green: typecheck, commit titles, unit tests (1732 passed, 1 skipped), integration tests (770 passed) and the hourly copy's (16 passed). No test-host test was run: the change touches no host or VM code.
- Arbiter at the red-test gate: approved, no change needed.
- Review, two rounds (reviewer-correctness, reviewer-design), the arbiter run after each: nothing blocking. Of round 1's three minor findings, two were fixed (the tool's time limit, a clearer sentence). The third, a commit title that is not imperative, was rejected: it is the planned title and passes the title check. Round 2 found nothing new. reviewer-risk was not run: no sensitive area is touched.
