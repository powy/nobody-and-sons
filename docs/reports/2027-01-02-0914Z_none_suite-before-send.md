# feat(checks): run a project's big tests in a queue, once per stack

- **Task ID:** 2027-01-02-0914Z_none_suite-before-send
- **Spec / slice:** none (amends docs/specs/CHK-full-checks.md, CHK-R2 and CHK-R4)
- **Ticket:** none
- **PR:** none yet · Stack: 30 of 59 on fix/retry-reruns-reviews, base fix/roles-review-first-part
- **Feature flag:** none (nothing happens without the setting `suiteCommand`)

## Context
Of nine pull requests sent from a managed project on 2026-12-25, most failed the forge's full check, which the director's own check had not run. A project can now name its big tests in the setting `suiteCommand`: those that need much memory, an emulator or fixed ports, and whatever else its forge runs on a pull request.

The director's loop keeps one queue for them and never runs two at a time. By default it runs them once per stack, on its top, when it leaves a chain or when no task can start. A pass is recorded for every branch it covers, at that branch's own tip, in the form `nbs pr` is to read. A failure is recorded and said, and holds nothing. The run uses no session and costs no quota.

`suiteWhen` chooses what enters the queue and `suiteHours` bounds a run. Tasks wait for a run, unless the proof of several builders had the big tests beside it.

Requirements CHK-R2 and CHK-R4, decision CHK-D10.

## Decisions made during the work
All are in CHK-D10.
- To confirm: a run is started apart from the loop and judged at a later step. The alternative, a run the loop waits for as it does for the full check, would leave running sessions unsettled for hours.
- To confirm: past `suiteHours` a run is recorded as a failure. Judging nothing, it would take as long again at every turn.
- To confirm: `suiteHours` bounds the first run and its second run together, so it is the longest a task waits.
- To confirm: after exit 75, a run that died or a record that can't be written, the entry waits an hour. Tried at each step, it would hold the tasks again and again.
- To confirm: the big tests wait for their stack's refresh and full check. When the top fails the full check, they run on the highest branch that passes it.
- To confirm: a run is ended when `suiteCommand` is no longer the command it runs, and nothing is recorded.
- To confirm: while a correction waits for the quota, neither the big tests nor the stacks' full checks run. The full checks already behaved so.
- To confirm: a tip that has a result is never run again, even when the setting was at fault. The runbook says which file to delete.
- To confirm: one assertion of an approved test changed, in `provision-director-files-install.test.mjs`, with the arbiter's approval. The script that installs the director's files is one ssh argument, tested with three times today's files, and two more files went over its limit. The script now writes its comparison once.

## Findings
- The size test of that install script has room for about four more files. Each file's `install` and `mv` lines still repeat their failure clause, the next thing to shorten.
- Older tests of the loop leave stub sessions running in the VM after they end (`corrector-nested`, `pause-oldest`, `interrupt-unproven` and others). Some had run for hours. They were left alone.

## Open points
- The reader of the records is on `feat/send-needs-suite`, not merged here. Its contract was read there: `sha`, `state` and `at` are what it needs. Its `--ready` names `nbs director suite`, which doesn't exist yet.
- A branch that changes only documents gets a run like any other.
- After a change of `suiteWhen` from `branch` to `stack`, the branches under a top that already passed stay without a record until their stack moves.
- The glossary lacks the word. Proposed: "Big tests, or suite: the tests named by `suiteCommand`, run one at a time in their queue; not the full check".
- Size: about 1,120 added lines before this report, for an aim of 380. 575 are tests. The rest beyond the aim is the run apart from the loop: its start, its end, and each way it can be lost.
- Commits: two more than planned, the shorter install script and the corrections of the review.

## How to check
1. `node --test skills/director/lib/suite.test.mjs skills/director/lib/settings.test.mjs`
2. `node --test --test-name-pattern=CHK-D10 skills/director/director-loop.integration.mjs` runs the loop on scratch projects with stub sessions, in about two minutes.
3. In a project's VM, after `provision-vm`: set `suiteCommand` as the runbook says ("The big tests, in their queue"), then read `suite` in `~/director/<project>/status.json` and the files of `suites/`.

## Verification
- Red-test gate: the arbiter asked for five changes, then approved the tests. It later approved the changed assertion and the four tests added after the review.
- Review, one round: one blocking finding, fixed (a run that ended on a full disk kept the loop from the cleanup that could free it). Of 19 minor ones, 15 were accepted: 13 fixed or tested, two settled in the documents. Four were rejected. No reviewer read the fixes.
- On the final code: unit tests 2148 passed, 1 skipped; the tests of CHK-D10 (23) and of CHK-D7 and D8 (35) passed. Before the review's fixes, the loop's whole integration suite passed (397). Three of the four added tests were seen to fail on the code before the fixes, the fourth with its guard removed.
- No test-host test was run: none covers the loop's checks.
- The full check, integration suites included, runs on the branch's last commit.
