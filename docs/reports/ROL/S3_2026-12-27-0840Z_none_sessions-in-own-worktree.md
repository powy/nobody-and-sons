# refactor(roles): run upkeep and impact sessions in the corrector's worktree

- **Task ID:** 2026-12-27-0840Z_none_sessions-in-own-worktree
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S3
- **Ticket:** none
- **PR:** none yet · Stack: 21 of 58 on fix/retry-reruns-reviews, base refactor/follow-in-own-worktree
- **Feature flag:** none

## Context
An upkeep session (a conflict or a failing check after a refresh) and an impact session (a correction read against the branches above it) ran in the task's checkout: someone's changes there held them, and the files they left held everything after them. They now run in the corrector's worktree, `~/<project>-corrector`, on no branch, at the tip of the branch they work for, and their prompt names both. The checkout is left alone. Before each job in that worktree, a refresh or a session, the files left there are named in the log, then removed; what git ignores stays. A conflict shows the base's text between the two sides', and the prompt says so. This is slice ROL-S3 (ROL-R8, ROL-R9, ROL-D22); it amends FLW-Q4, FLW-D18, FLW-D21, FLW-D22, FLW-D25 and their contracts. Corrections still run in the checkout until ROL-S12.

## Decisions made during the work
- To confirm: a git repository left in the corrector's worktree is not removed (ROL-D22). `git clean -fd` keeps it, and its commits may be nowhere else. It holds the refreshes, the sessions and the stacks' full checks, not the roadmap, and the log says to remove it by hand. Alternatives: `git clean -ffd`; the whole worktree renamed beside.
- To confirm: the base's text counts in a small conflict's size (ROL-D22), as an approved test of FLW-D25 already said of diff3 output. With the same limit of 60 lines, fewer conflicts get a short session. Alternative: count the two sides only.
- To confirm: a rebase, a cherry-pick or revert of several commits, an `am` or a bisect left open is ended before the next job. The commit a rebase or a bisect started from is kept at `refs/nbs/found/` when no branch holds it (ROL-D22). Alternative: rename the worktree beside, and lose what is installed in it.
- To confirm: a running upkeep or impact records its folder in a new field, `checkout`, as a task's attempt does (spec, Contracts). Without it, a session that an older loop started in the checkout is settled there. Alternative: assume the corrector's worktree, and refuse that session's result.
- To confirm: after a session, a changed local branch that the checkout has checked out is left where it is, and said (FLW-D22). The session is no longer in the checkout, so moving the branch would leave someone's files out of step with it. Alternative: put it back all the same.
- To confirm: the merge an upkeep session starts from skips the commit hooks, as a refresh's does (ROL-D21). A hook that failed for want of dependencies marked the branch as not following. The session's own commits still run them, and its prompt says that they may need an installation first. Alternative: run them.
- The files a failed short session left are still kept at a ref before the cleaning, as FLW-D25 says.

## Findings
- `git reset --hard` ends a cherry-pick of one commit, not of several, and `git switch` then refuses to leave the worktree. Every branch due for a refresh would have been marked as not following. The review found it.
- A session that removes the worktree's `.git` would have had the loop's `git reset --hard` act on a repository above it, such as a home folder under git. The loop now checks the folder first; the next job makes the worktree again.
- `git branch -D` refuses a branch that another folder has checked out, so a session can no longer delete the one the checkout is on.

## Open points
- Size: about 760 changed lines before this report, for an aim of 340. Tests are about 350 of them. The rest is mostly the settling of a session, where each use of the checkout is now either the checkout or the session's folder.
- One commit more than the slice's plan: the fixes the review called for.
- `conflictStyle=zdiff3` needs git 2.35 or later. The base image's Ubuntu 24.04 has 2.43.
- Known limit, as before: a loop that dies between a session's start and the write of its pid leaves that session unrecorded, and its folder is put back, now also cleaned, under it.

## How to check
- `node --test skills/director/lib/upkeep.test.mjs skills/director/lib/impact.test.mjs skills/director/lib/small-conflict.test.mjs skills/director/lib/delivered.test.mjs`: the prompts, and the recorded folder.
- `node --test --test-name-pattern="ROL-R8|ROL-R9" skills/director/director-loop.integration.mjs`: the loop against a scratch mailbox, one to two minutes.
- In `skills/director/director-loop.mjs`, read `readyCorrector` and the functions it calls (what is made, ended and removed before a job), then `putFolderBack` (after a session), then `startDueUpkeep` and `settleUpkeep`.
- On a VM, while an upkeep session runs: `git worktree list` in `~/<project>` shows `~/<project>-corrector` on a detached HEAD, and the checkout's own line has not changed. The next job's line in `loop.log` names any file it left.

## Verification
- Unit tests: 1955 run before the review, 1954 passed, none failed, one skipped; the director's 373 passed again after its fixes. Typecheck: clean.
- The loop's integration tests, in parallel parts, after the review's fixes: 263 run, all passed.
- Red tests: the arbiter asked for four additions, all made. 13 of the loop's tests and 5 unit tests failed before the code. The cases of a broken worktree already passed: they guard the move. The arbiter then approved the tests added later; each case of an operation left open was seen failing without its fix.
- Review: three reviewers, 10 findings after merging duplicates, one of them blocking (the cherry-pick left open), and two more from the arbiter. All 12 were accepted and are fixed. The reviewers did not run again after these fixes.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran: nothing here changes the system.
