# feat(send): say what each branch's checks record proves for its tip

- **Task ID:** 2026-12-27-0516Z_none_send-checks-record
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S3
- **Ticket:** none
- **PR:** none yet · Stack: 4 of 14 on docs/send-spec, base feat/send-check
- **Feature flag:** none

## Context
Whether a branch's full checks had passed was only in the review report, not where the decision to send is taken. `nbs pr <project> --check` now says under each branch to send what its checks record proves for its tip: full check passed at this tip, passed at an older tip, light check only, failed, or no record, with the record's age (SND-R3). The list starts with the age of the state copy the records come from, called stale past one hour (SND-Q4).

A send isn't held back by a record (SND-D2). Its approval names every branch without a full check passed at its tip, just before the question. A missing or unreadable copy or record is `no record`, never an error.

The record is the VM's own claim (PRM-R5): it is judged by the rule of the review report (`readiness`), so the two never disagree. How the checks are said is decided in SND-D13.

## Decisions made during the work
- To confirm: the state copy's age is left out when no branch of the list has a `checks:` line (each is in `main` or missing from the mailbox).
  The spec's text says the list always gives it. It dates the records shown, and there are none. Recorded in SND-D13.
- To confirm: a record whose time isn't an ISO 8601 UTC time reads `time unknown`, and one ahead of the host's clock says so.
  The time is the VM's text. The alternatives are to show it as it is, or to count a time ahead as 0 minutes. Recorded in SND-D13.
- To confirm: the approval names the branches without a full pass together, after every description, and not under each branch.
  A description is the VM's text and is shown indented under its branch, where it could imitate such a line. Recorded in SND-D13.
- To confirm: a dry run of a send doesn't say the checks.
  It shows the steps and never showed the approval's list; `--check` gives the records without sending. The alternative is to print the approval's lines there too.
- To confirm: a record that can't be read is said with the reason, e.g. `no record (record unreadable: not JSON)`.
  A broken record is then told apart from a missing one. The reasons are fixed words of the host's code.

## Open points
- Size: about 140 added lines of code and 240 of tests, above the 260 aimed at in all. The tests cover each state, each unreadable form of the copy, and both forms of the command.
- Commits: one more than planned, for the review's corrections. The tests of the list and of the approval are in the commit that adds them, not in the first one.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-checks-plan.test.ts ops/lib/pr-check-plan.test.ts ops/lib/pr-batch-plan.test.mjs`
- `node --test --test-name-pattern="SND-R3" ops/lib/pr-batch.integration.mjs` (scratch repositories; `gh` is a stand-in)
- On a host: `nbs pr <project> --check` starts its list with the state copy's age, and each `checks:` line agrees with the branch's line in the report of `nbs review prepare <project>`, when the branch hasn't moved between the two.

## Verification
- Red-test gate: the arbiter asked for one gap to be closed (a branch already in `main` gets no `checks:` line and isn't named in the approval), gave the two additions, and approved the rest, the edits of three SND-R2 tests included.
- Review: correctness, design and risk reviewers, no blocking finding; three minor ones, from the design reviewer, all accepted by the arbiter and fixed. The arbiter added two: a comment out of date, fixed, and the age left out of some lists, recorded in SND-D13.
- After the corrections: the typecheck, the unit tests (1,951 passed, 1 skipped) and the 66 integration tests of the batch and the check passed. Those of the single branch and of the review passed before the corrections, which don't touch them.
- The full check, slow suites included, runs on the branch's last commit.
