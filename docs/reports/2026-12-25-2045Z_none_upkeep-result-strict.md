# fix(follow): push an upkeep session's result only when it is the merge asked

- **Task ID:** 2026-12-25-2045Z_none_upkeep-result-strict
- **Spec / slice:** docs/specs/FLW-follow-main-and-corrections.md, FLW-R5, FLW-R11 and FLW-D22 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 3 of 55 on fix/retry-reruns-reviews, base fix/wip-commit-form
- **Feature flag:** none

## Context
When a branch can't take its base's changes cleanly, the director starts an upkeep session to resolve the merge, then pushes what it left. Any finished commit holding the branch's tip and the base's was accepted: a session that ignored its prompt could merge a third branch in, or leave a local branch moved, which a later attempt would then start from.

The result is now pushed only when the merge has the branch's tip as first parent and the base's as second, no other branch is merged in, and every local branch is where it was before the session (FLW-R5). An impact session's result follows the same rule on local branches (FLW-R11). The branches are recorded before the session starts; whatever its result, the ones moved or deleted are put back, and the commit found is kept under `refs/nbs/found/` (FLW-D22). A refusal is one line in the task's record that names the commits and branches found.

## Decisions made during the work
- To confirm: a local branch made during the session also refuses the result, and is left where it is, said. Alternatives: ignore it; delete it, which could lose the only name of its commits. Recorded in FLW-D22 and the agent-log.
- To confirm: a branch that only went forward to commits the mailbox's branch of the same name holds is no change. `nbs start` moves `main` this way while a session runs, and the loop finds its own move this way when it died after a push. Alternative: no exception, which refuses right results. Recorded in FLW-D22 and the agent-log.
- To confirm: a branch checked out in another worktree is not put back; the result is still refused. Alternative: put it back, which would undo the work of a person committing there. Recorded in FLW-D22 and the agent-log.
- To confirm: the commit found on a branch put back is kept at `refs/nbs/found/<session>/<branch>`, a new ref namespace that nothing cleans up. Alternative: the reflog alone, which expires. Recorded in FLW-D22 and the agent-log.
- To confirm: a result without any merge commit is accepted when it holds both tips. This happens only when the base already held the branch's tip, so the merge was a fast-forward. Alternative: refuse it. Recorded in the spec's "Its end" row and the agent-log.
- Both sessions' prompts now say what gets a result refused. Recorded here only.
- Size: about 550 changed lines for an aim of 240. Some 330 are tests; the exceptions above came from the review and brought their own.

## Findings
- `nbs start` updates the VM's `main` even when the director already runs (`updateMainScript` in `ops/lib/nbs-vm-plan.mjs`). During a session the checkout is detached, so it runs `git fetch origin main:main`: a local branch can move without the session having done anything.
- `git rev-list HEAD` fails on a branch with no commit, which a session can leave with `git switch --orphan`. The commits are read only once HEAD is known to hold both tips.

## Open points
- A person who commits on a local branch, or makes one, while a session runs gets a right result refused (FLW-D22's known limit).
- `nbs project remove` checks `refs/heads/` before it removes a VM, not `refs/nbs/found/`: a commit kept only there would go unseen with the VM's disk.
- When the checkout was on another branch than the task's and the loop dies after the checkout went back but before the task's record, a pushed upkeep is still recorded as failed. This was so before the change.
- No test covers a loop that dies while it puts the branches back, nor two halves of FLW-D22's rules: a branch moved backwards to a commit the mailbox has, and a session with an answer but no pid.
- A session already running when the loop is updated has no recorded branches: that check is skipped for it.

## How to check
- `node --test skills/director/lib/upkeep.test.mjs skills/director/lib/impact.test.mjs`: which results are refused, and the words of each refusal.
- `node --test --test-name-pattern="FLW-(R5|R11|D22)" skills/director/director-loop.integration.mjs`: the loop with sessions that merge a third branch, swap the parents, move, delete or make branches, and the cases that must not be refused.

## Verification
- Full checks, all green: typecheck, commit titles, unit tests (1723 passed, 1 skipped), integration tests (764 passed) and the hourly copy's (16 passed). The parts of the command were run side by side. No test-host test was run: the change touches no host or VM code.
- Arbiter at the red-test gate: refused once, for a missing guard on a base whose history holds merges and for an assertion on an order nobody asked for; approved after both were fixed. The tests added after the review were approved too.
- Review, two rounds (reviewer-correctness, reviewer-design, reviewer-risk). Of round 1's blocking findings the arbiter accepted two, `main` moved by `nbs start` and a branch moved in another worktree, and downgraded three; all five are fixed, with tests. The minor findings were taken, except one: `impactProblem` keeps its `hasMerges` parameter, which tests of earlier slices use. Round 2 found nothing blocking.
