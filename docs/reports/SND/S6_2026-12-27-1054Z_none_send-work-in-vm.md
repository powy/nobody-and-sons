# feat(send): say the work a VM still has on a branch

- **Task ID:** 2026-12-27-1054Z_none_send-work-in-vm
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S6
- **Ticket:** none
- **PR:** none yet · Stack: 7 of 14 on docs/send-spec, base feat/send-title-decides
- **Feature flag:** none

## Context
A branch was offered as ready while its VM was about to change it: a correction waiting, an attempt running, an upkeep or an impact due or running. `nbs pr <project> --check` now says that work under the branch, for example `vm: its tip will move: a correction is waiting`, and the branch is not ready for `--ready` (SND-R9).

A branch the user names is still sent, after an approval that names the work and gives the age of the hourly copy it was read from. A correction sent since that copy isn't seen.

A branch whose task is blocked on a question is not ready either, since the answer will change it. A branch that can't follow its base is said and stays ready (SND-Q9).

Without a copy of the VM's files nothing is said and nothing fails. When some task files of the copy can't be read, one line says that work may be missing.

## Decisions made during the work
- To confirm: the proposed answer of SND-Q9 is applied: a blocked task keeps its branch out of `--ready`, a branch that can't follow its base stays in.
  The question had no answer in the spec. The alternative offers a branch while the question about it is open. Recorded in the agent-log.
- To confirm: task files that can't be read are said in one line, and change neither what is ready nor the exit code.
  SND-R9 asks for silence only without a copy. The alternatives are to say nothing, or to call no branch ready then, which one bad file of the VM would be enough to cause. Recorded under SND-R9.
- To confirm: a branch gives at most five pieces of work, and past 20 lines in the approval each branch gets one line.
  The VM decides how many tasks name a branch. Recorded in SND-D15.
- To confirm: the correction that the running attempt runs is said as running, not as waiting too.
  Its file stays in `corrections/` until it ends, and it is one piece of work. Recorded in SND-D15.
- To confirm: the dry run of named branches doesn't say the work in the VM.
  It doesn't say the checks either since SND-S3; the approval and `--check` say both. The dry run of `--ready` does say it. Recorded in the agent-log.

## Open points
- A task whose last attempt failed, and that waits for its next one, gives no line unless a correction is pending: SND-R9 names only an attempt that runs. For the review of the whole feature (SND-S11).
- Size: about 590 changed lines before this report, well above the 180 aimed at. About 360 are tests: each kind of work, the names of ended corrections, tasks already merged, and the limits.
- Commits: one more than planned, for the review's corrections.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-vm-work-plan.test.ts ops/lib/pr-check-plan.test.ts ops/lib/pr-ready-plan.test.ts`
- `node --test --test-name-pattern="SND-R9" ops/lib/pr-batch.integration.mjs` (scratch repositories; `gh` is a stand-in)
- On a host: `nbs correct` a finished branch, wait for the next hourly copy, then `nbs pr <project> --check` shows the correction under it for as long as it is waiting or running.

## Verification
- Red-test gate: the arbiter asked for two changes (the expected form of a carriage return, two tasks on one branch) and six minor additions, all made, and approved the rest.
- Review: correctness, design and risk reviewers. The arbiter accepted all five findings, and all are fixed. Two were blocking: the number of lines a VM could add to the approval, and a comparison of file names whose time the VM decided. Three were minor: unread task files passed over in silence, the dry run of `--ready` without the work, spaces lost. It also approved the edits of approved tests that these needed, and the one of the pinned usage line. No reviewer read the corrections.
- After the corrections: the typecheck, the unit tests (1,988 passed, 1 skipped) and the integration tests of the batch, the single branch and the review (125 passed).
- The full check, slow suites included, runs on the branch's last commit.
