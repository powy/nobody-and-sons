# fix(director): keep a task's worktree whose commits no branch has

- **Task ID:** 2026-12-25-2110Z_none_worktree-commits-kept
- **Spec / slice:** none (contract: docs/specs/DIR-director.md, DIR-D21 and "Concurrent tasks"; docs/specs/FLW-follow-main-and-corrections.md, FLW-R15)
- **Ticket:** none
- **PR:** none yet · Stack: 4 of 55 on fix/retry-reruns-reviews, base fix/upkeep-result-strict
- **Feature flag:** none

## Context
When several tasks run at once, each works in its own worktree. A session can leave its branch and commit on a detached HEAD. The loop kept such a worktree when the attempt ended, but the next attempt of the task removed any clean worktree it found there, and the commits no branch had went with it.

The next attempt now removes a left worktree only when it is on the task's branch or when a branch holds its HEAD, the rule a merged task's retirement already follows (FLW-R15). Otherwise the worktree is kept, said with its commit at each start, and the attempt runs in a folder beside it: `<id>.2`, then `<id>.3` (DIR-D21).

## Decisions made during the work
- To confirm: the folders beside are named `<id>.2`, `<id>.3` and so on, the first free number being taken. A roadmap id holds no dot, so none can be another task's. Alternatives: a time stamp in the name; moving the kept worktree away, which would change the path already said. Recorded in the DIR spec's "Concurrent tasks" and the agent-log.
- To confirm: "a branch" includes the mailbox's branches as last fetched, since that ref holds the commit in the VM's repository too. Alternative: local branches only, which keeps more folders. Recorded in the same place and the agent-log.
- To confirm: every folder left to a task is looked at, at a new attempt and when a merged task is retired. One left beside on the task's branch would otherwise hold the branch, and nothing would ever remove it. Alternative: `<id>` alone in the retirement. Recorded in the FLW spec's "In the VM: the branch" row and the agent-log.

## Open points
- Commits of a session that left its branch can still be lost another way, as before this change. When such a session also leaves uncommitted files, or answers `done`, `commitLeftovers` or `deliver` switches the worktree back to the task's branch. The loop still says the worktree is kept, but the next attempt finds it on the branch and removes it; only its reflog knew the commits. A follow-up could keep the HEAD found under a ref before the switch, as FLW-D22 does for the branches it puts back. It has no line in `docs/todo.md` yet.
- A worktree kept in the middle of a rebase of the task's branch still holds that branch for git, so the task doesn't start and each step says so. Before, the worktree was removed. It is listed in the DIR spec's known limits.
- Kept worktrees are never cleaned up by the loop: each one stays until a person has looked at its commits and removes it.

## How to check
- `node --test --test-name-pattern="DIR-D21|FLW-R15" skills/director/director-loop.integration.mjs`: two sessions in a row that leave their branch with a commit, the third attempt starting in `<id>.3` with both commits still there; the worktrees that are still removed; the merged task's folders.

## Verification
- Full checks on the final code, all green: typecheck, commit titles, unit tests (1723 passed, 1 skipped), integration tests (769 passed) and the hourly copy's (16 passed). The parts of the command ran side by side, the loop's 160 tests in four groups. No test-host test was run: the change touches no host or VM code.
- Arbiter at the red-test gate: refused once, for a guard that didn't tell "reachable from a branch" from "at its tip" and for a retirement test without a folder to keep; approved after both were fixed.
- Review (reviewer-correctness, reviewer-design): no blocking finding. Of the minor ones, the outdated comment of `worktreeFate`, the inspection written twice, an ambiguous name and the rebase limit were taken; the other path to lost commits is the first open point.
