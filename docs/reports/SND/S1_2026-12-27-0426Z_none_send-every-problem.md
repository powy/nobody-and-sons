# feat(send): list every problem of every branch before asking

- **Task ID:** 2026-12-27-0426Z_none_send-every-problem
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S1
- **Ticket:** none
- **PR:** none yet · Stack: 2 of 14 on docs/send-spec, base main
- **Feature flag:** none

## Context
`nbs pr <project> <branch>...` stopped at the first problem it met, so a batch with three problems took three runs, and its dry run never looked at the branches. It now runs every check on every named branch and prints every problem under its branch, in the words each check already had (SND-R1). With a problem it exits 1 and asks, pushes and opens nothing. A check that another problem keeps from running is said `not checked`, with why. What concerns the whole run (the sync, the bundle, `gh`) still stops it at once.

The dry run makes the same checks and prints the same list before its steps, which name each branch's own base. It therefore needs the `factory` account, refreshes the bundle and the staging repo, and says when GitHub's `main` is not the mailbox's, since it does not sync. The staging repo is refreshed and read under the sync's lock, released before the question (SND-Q11).

A batch without a problem is sent as before: one question, then the approved commits. PRM-R9, PRM-D16, PRM-D20 and PRM-D21 are amended where they described the early stop.

## Decisions made during the work
- To confirm: which base counts as known (SND-D12).
  A left-out branch with an open pull request is a base even when that pull request lags or diverged: its problem is said, and the titles above it are still read. A branch built on a left-out branch without a pull request has none, even with a named branch under it too, since the left-out one may sit between them; its title is `not checked`. The alternative, reading the title against the nearest named branch, could be a guess.
- To confirm: two sent bases at the same commit further down a stack no longer stop the run (SND-D12).
  The nearest base is known and the two were not named. The former check refused the whole batch for them. The alternative is to look at every ancestor.
- To confirm: a dry run with problems prints its list, then the steps under `once these are fixed, a run does this:`, and exits 1.
  SND-R1 puts the list before the steps and doesn't say whether the steps still follow. The alternative is to stop after the list, which is shorter.
- To confirm: a dry run that can't read GitHub's `main` says so and goes on.
  SND-R2 says it of `--check`, which is the same kind of read. The alternative is to stop.
- To confirm: a batch of only refused names stops with its list, without a sync nor a bundle.
  Nothing is left to check. As soon as one name is accepted, every check runs.
- `batchOrder` returns `{order, refused}` instead of an order or one error. Its existing tests read `refused` where they read `error`; the words they check are the same.

## Findings
- A branch checked out in the checkout is now found after the sync of `main`, and a left-out branch without a pull request no longer ends the `gh` calls: both follow from checking everything.
- Two test branches with the same subject, made from the same commit within one second, get the same commit id. "PRM-D15: one branch of the batch can't go (no title)" uses `wip` twice that way and depends on the clock; the new tests use another subject.
- Two siblings built on the same unmerged branch are refused for shared commits, today as before: their merge base is not in `main`. With every problem listed, a branch in a wide stack can get one such line per sibling.

## Open points
- The sync lock's handling now exists three times (`pr-batch-io.mjs`, `pr-sync-io.mjs`, `pr-follow-io.mjs`), each answering a held lock in its own way. One shared helper is a follow-up; SND-S2 works on the same lock.
- SND-Q11 names two commands that refresh the staging repo without the lock. Two more do: the listing of `nbs pr --sync` (`pr-merged-io.mjs`) and `nbs director approve-spec` (`approve-spec-io.ts`). Neither is changed here.
- `prWork` in `ops/nbs.mjs` refuses a dry run without the `factory` account; no test covers that line.
- Size: about 350 added lines of code and 440 of tests, above the 260 aimed at. `runBatch` was one function of 140 lines, and making each check return its problems rewrote it; the rest is the tests that pin every refusal's words.
- Commits: three more than planned, one per kind of correction from the review.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-problems-plan.test.ts ops/lib/pr-batch-plan.test.mjs ops/lib/pr-plan.test.mjs`
- `node --test ops/lib/pr-batch.integration.mjs` (scratch repositories; `gh` is a stub)
- On a host: `nbs pr <project> <branch> <a branch that doesn't exist> --dry-run` lists the missing branch under its name, then the steps of the other, and exits 1.

## Verification
- Red-test gate: the arbiter asked for five changes (the order of two problems, a refused name beside others, six refusals each beside another branch's problem, shared commits under both branches, two unpinned texts), then approved. The tests of the refusals' words passed on the code before the change.
- Review: correctness, design and risk reviewers, no blocking finding, nine minor ones. The arbiter accepted eight: seven are fixed, the shared lock helper is left as a follow-up; it rejected one as out of scope (the second open point). The two tests added for the corrections were approved by it.
- While working: the typecheck, the unit tests (1,934 passed, 1 skipped, before the review's corrections) and, after them, the integration tests of the batch (47 passed) and of a single branch. `branchContent`'s cut of git's words has no test of its own; it uses the helper that is tested.
- No test-host test ran: none covers `nbs pr`.
- The full check, slow suites included, runs on the branch's last commit.
