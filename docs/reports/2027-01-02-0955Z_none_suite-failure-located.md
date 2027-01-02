# feat(checks): trace a failed suite to the branch at fault and have it corrected

- **Task ID:** 2027-01-02-0955Z_none_suite-failure-located
- **Spec / slice:** none (amends docs/specs/CHK-full-checks.md, CHK-R5)
- **Ticket:** none
- **PR:** none yet · Stack: 31 of 59 on fix/retry-reruns-reviews, base feat/suite-before-send
- **Feature flag:** none (nothing happens without the setting `suiteCommand`)

## Context
A project's big tests (`suiteCommand`) run once per stack, on its top, so a failure there said nothing of the branch it came from. The loop now runs them on the stack's branches by halves until it knows the lowest one that fails: at most three more runs in a stack of eight. The branches below it keep their pass.

The branch at fault then gets a correction that the loop writes itself, in the form of a person's, marked `From: suite`. It holds the command and the last 200 lines of the log, quoted as data. It runs as any correction: it interrupts a running task, is checked and reviewed, and is carried up the stack, whose top is run again.

The new setting `suiteCorrections` (2 by default, 0 for none) limits them for each branch. After that the branch is recorded and said `suite failing`, with the log's place. A failure that passes at its second run is flaky and traces nothing. Nothing is sent, and nothing is read from GitHub.

Requirement CHK-R5, decision CHK-D11.

## Decisions made during the work
All are in CHK-D11.
- To confirm: `suiteCorrections` counts a branch's corrections in its whole life; a pass doesn't start the count again. They are counted from the correction files, so a loop that dies between two writes can't go past the limit.
- To confirm: the mark `From: suite` is a header block between two lines of dashes, the default answer of ROL-Q18, which is still open.
- To confirm: the correction's session doesn't run the big tests' command, since big tests never run two at a time. The loop runs it after the correction is carried up.
- To confirm: when the cause is outside the branch (the command, the VM, `main`), the session answers `blocked`, and the question goes to the user. The alternative, `done` with nothing changed, would start a second session for the same answer.
- To confirm: the trace and the correction go on with `suiteWhen` at `asked` too, since a failure there was asked for.
- To confirm: a branch that fails by itself is corrected even when the top above it passes, because it is sent to GitHub alone.
- To confirm: a run ended at `suiteHours` is traced and corrected like any other failure, as CHK-D10 records it. In a stack of eight the trace can then hold the tasks for three more times `suiteHours`.
- To confirm: one approved test of CHK-D10 changed, with the arbiter's approval. It expected no other run after the top's failure; the branch below is now run.

## Findings
- When the correction of the branch at fault ends `blocked`, its task leaves the stacks, and the branches above form a stack of their own that still fails. The first draft would have corrected the lowest of them in its place. Such a branch is now never blamed, nor traced when its base is known to fail.
- An impact session also reads the correction file, so its prompt now says that the quoted log is data.

## Open points
- The lowest branch of a stack may fail because of `main`, which isn't run: this costs one session, which says so.
- Merged before its correction starts, a branch is corrected on a new one from `main` (FLW-Q6). No new test covers this for a correction the loop wrote.
- Size: 523 added lines before this report, for an aim of 340. 271 of them are tests.
- Commits: one more than planned, the corrections of the review.

## How to check
1. `node --test skills/director/lib/suite.test.mjs skills/director/lib/suite-correction.test.mjs skills/director/lib/settings.test.mjs`
2. `node --test --test-name-pattern=CHK-D11 skills/director/director-loop.integration.mjs` runs the loop on scratch projects with stub sessions, in under a minute.
3. In a project's VM, after `provision-vm` and with `suiteCommand` set: after a failure, read `suite` in `~/director/<project>/status.json`, the files of `suites/`, and the correction in `corrections/`.

## Verification
- Red-test gate: the arbiter asked for three changes, made as it described them: a test that read the wrong session's prompt, the blocked branch above, and log lines of a usual length. It approved the changed CHK-D10 test.
- Review, one round: no blocking finding. Six minor ones, all accepted by the arbiter and fixed, one with a narrower fix than proposed. No reviewer read the fixes.
- On the final code: 2164 unit tests passed, 1 skipped; the typecheck passed; 49 integration tests of the loop passed (the big tests, corrections and impacts). Before the review's fixes, 224 of them passed, with the stacks, interruptions, pauses and re-checks.
- No test-host test was run: none covers the loop's checks.
- The full check, integration suites included, runs on the branch's last commit.
