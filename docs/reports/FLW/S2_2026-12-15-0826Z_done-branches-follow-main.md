# feat(director): refresh done branches with their base between tasks

- **Task ID:** 2026-12-15-0826Z_done-branches-follow-main
- **Spec / slice:** [docs/specs/FLW-follow-main-and-corrections.md](../../specs/FLW-follow-main-and-corrections.md), slice FLW-S2
- **Ticket:** none
- **PR:** base: main
- **Feature flag:** none

## Context
FLW-S2 with no model: a task's attempt merges its base, done branches follow their base between tasks (merge, check, push, records) and a branch that can't is marked. The review found that the refresh changes how a merged branch is recognised (PRM-D5), on the VM and on the host; the fix, chosen by the user, is in this PR.

## Decisions made during the work
- The refresh merges on a detached HEAD at the mailbox's tip of the branch; the local branch only moves forward afterwards, by a compare-and-swap, when it isn't checked out elsewhere. A failed merge or check never touches it, and local commits the mailbox lacks are never lost.
- A branch that can't follow is marked at once (S2 has no model) and isn't tried again until its mailbox tip or its base's tip moves; a held branch prints nothing at each step.
- The refresh runs in the same step, just before the next item is chosen, so a new task stacks on a fresh base. The step fetches the mailbox once.
- The refresh's check output is appended to the task's last session's `.check.log`, the log its checks record already names.
- `workTip` (FLW-D12, by the user): a done task counts as merged when main holds its tip or the tip of its own work. Promoted to the spec, with PRM-D5's note.
- Open PRs following their branch automatically, for refreshes only, and a merged PR retiring its branch (FLW-D13, by the user): a new slice, FLW-S7, after this one.

## What was tried
- Counting a branch merged when everything main lacks is merge commits (`--no-merges`): rejected, it would hide a conflict's resolution once S3's upkeep sessions write them.
- Comparing content with `git merge-tree`: rejected for now, it needs git 2.38 on every VM and the host and costs a merge per branch.

## Findings
- Before S2, a done branch's tip never moved after its push, so "its tip is in main" was a safe test for "merged", in three places (the loop's merged tasks, its unreviewed count, the host's review report) and in `nbs pr --sync`'s listing. Any later feature that pushes to a done branch (S4's corrections) must keep `workTip` true.
- The director files list of the VM layer (`ops/lib/base-image-content.mjs`) must name every new `lib/` module, or the loop crashes in a VM on import; its test caught `follow.mjs`.

## Open points
- S3: an upkeep session that resolves a conflict in a merge commit must move `workTip` (FLW-D12's known limit).
- A loop killed between a refresh's push and its state write leaves the task's tip, review copy and checks record on the older tip until the next push; the mailbox is right. Rare; not reconciled here.
- The host doesn't show `followedAt` or `notFollowing` yet (S5).

## Verification
Unit tests (1586), typecheck, and 172 integration tests (the loop, the gate and flags, review, prepare-review, pr-batch, pr-merged) pass. Review: 3 reviewers and the arbiter, 2 rounds; 1 blocking finding accepted and fixed with the user's choice (FLW-D12); 13 minor ones fixed, 3 deferred (Open points); round 2: no blocking finding, its minors fixed (a test of the unreviewed count, seen failing without the fix).
