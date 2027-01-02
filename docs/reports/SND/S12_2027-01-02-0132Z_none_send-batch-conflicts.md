# feat(send): say which branches of a batch can't be merged one after the other

- **Task ID:** 2027-01-02-0132Z_none_send-batch-conflicts
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S12
- **Ticket:** none
- **PR:** none yet · Stack: 12 of 14 on docs/send-spec, base feat/send-retitle
- **Feature flag:** none

## Context
Finished branches can each be fine alone and still conflict with one another, and nothing said so before they were queued for merging. `nbs pr --check`, `--ready` and `--prepare` now merge the branches of the batch one after the other into the mailbox's `main`, bases first, and say which ones conflict (SND-R13). The list has a line `conflicts with <branch> in <files>`, and the JSON document and the prepared plan have a `conflicts` field.

A branch that conflicts isn't ready, nor is any branch built on it, so `--ready` leaves them out (SND-R5). A conflict is not a problem: `--check` still exits 0, and `--prepare` of named branches still writes its plan, with the line shown.

The merges use `git merge-tree` in the user's staging repo. They touch no folder and no branch, and their objects are removed at the end. Nothing is tested and nothing of the branches is run. With a git before 2.38, one line says that conflicts weren't checked.

## Decisions made during the work
All are recorded in SND-D20.
- To confirm: a send of named branches approved on the terminal, and its dry run, look for no conflict.
  SND-R13 names `--check`, `--ready` and `--prepare` only. The alternative is to show conflicts in that approval too.
- To confirm: no branch above one that conflicts is ready, even when its base's open pull request holds the base's tip.
  This narrows SND-Q2 and PRM-D21 for `--ready`. A send of named branches still accepts such a base.
- To confirm: a branch that git can't merge for another reason isn't ready, and the list gives git's words.
  Its `conflicts` field stays empty. The alternative is to stop the whole run.
- To confirm: all the merges of a run get 2 minutes together; past that, the branches not merged yet aren't ready.
  The content comes from the VM and the sync's lock is held meanwhile. Skipping the check instead would let one crafted branch switch it off.
- To confirm: a stack takes the place of its lowest branch in the batch's order, and what its top settles is no conflict.
- To confirm: `--approve` shows the conflicts written in the plan and looks for none again.
  A plan made before this change has no such field and is refused; plans live 30 minutes.

## Findings
- Two branches can each merge cleanly with a third, and conflict with it once both are in. The test does it with a rewrite and a rename: together, git no longer sees the rename.
- A branch that shares no commit with `main` already has a problem under SND-R1, since its reports can't be compared. The merge only adds git's reason.

## Open points
- Other git commands on the VM's content run under the same lock without a time limit: `index-pack` and `repack` when the staging repo is refreshed, and the 15-minute timer's own merges. They were there before.
- If git's output passes 64 MiB, the list says that the merges took too long. The branch isn't ready in either case.
- Time running out while the conflicting branch is being looked for is handled, but no test covers it.
- Size: about 1,000 changed lines with this report, well above the 280 aimed at. More than half are tests.
- Commits: beyond the three planned, a rename and the corrections from the review, and this report.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-conflicts-plan.test.ts ops/lib/pr-ready-plan.test.ts ops/lib/pr-check-plan.test.ts`
- `node --test ops/lib/pr-conflicts.integration.mjs` (scratch repositories; nothing reaches GitHub)
- On a host: `node ops/nbs.mjs pr <project> --check` lists the conflicts, and `--check --json` gives the same in `conflicts`.

## Verification
- Red-test gate: the arbiter approved the tests with four blocking changes and five minor ones; all were made. It also approved the four tests added after the review.
- Review: correctness, design and risk reviewers, nothing blocking. The arbiter accepted their seven minor findings, all fixed, and then checked the fixes.
- Typecheck and unit tests passed. The integration tests of `nbs pr` and of the retired branches: 296 passed.
- No test-host test was run: this change touches none of what they cover.
- The full check, slow suites included, runs on the branch's last commit.
