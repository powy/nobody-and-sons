# feat(roles): run the corrections of a stack from the bottom

- **Task ID:** 2027-01-01-1647Z_none_stack-walk
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S4
- **Ticket:** none
- **PR:** none yet · Stack: 22 of 58 on fix/retry-reruns-reviews, base refactor/sessions-in-own-worktree
- **Feature flag:** none

## Context
When several branches of one stack were corrected, each correction above the lowest started from a base that lacked the lower one, since the branches between them were refreshed only after every correction. On a managed project, on 2026-12-18, each upper correction failed its check twice on what it inherited, about 1.5 hours each. The loop now walks the stack from the bottom: before a correction starts, each branch below it gets the tip of its own base, lowest first, with the light check and, when the merge needs one, an upkeep session. The upper correction then starts from corrected branches. A correction above a branch that can't follow its base waits, with its reason in `status.json`, and holds nothing else. Every other refresh comes after the corrections. This is slice ROL-S4 (ROL-R6, ROL-D23); it replaces the text of FLW-R8.

## Decisions made during the work
All are recorded in ROL-D23.

- To confirm: `main` is no branch below. A `main` that moved brings no merge before a correction, unless a base merged since left its tip out of the branch above. A conflict with `main` would otherwise hold a correction that doesn't need it. Alternative: bring the whole chain up to `main` first.
- To confirm: a correction above a branch that can't follow its base, or whose task isn't done and lacks its base's tip, waits. It interrupts no session and holds neither the roadmap nor the refreshes, and its task isn't tried again without it. This is an exception to FLW-R8's "a correction holds everything". Alternatives: start on the old base, as before; hold the whole loop.
- To confirm: a merge of the walk that needs an upkeep session gets it before the correction above it. Alternative: leave the correction waiting until the refreshes.
- To confirm: a corrector's worktree that can't be used holds the corrections that need a walk and, with no session running, all that comes after them, the roadmap included. ROL-D22 lets the roadmap go on in that case when no correction waits. A running session is not interrupted for it. Alternative: let the roadmap go on.
- To confirm: a refresh's push that fails without the mailbox refusing it no longer marks the branch as not following. It is tried again at the next step. Alternative: mark it, which now holds the corrections above until a tip moves.
- To confirm: a refresh's push skips the project's pre-push hook, as its merge skips the commit hooks (ROL-D21). A hook that can't run in the corrector's worktree would fail every time and hold the loop for good. The light check still runs before the push, and the mailbox's own gate still judges it. The pushes of upkeep and impact results still run the hook. Alternative: mark the branch after a few failures.

## Findings
- A branch's refresh can free a waiting correction in the middle of a step. Three things could then pass it: a new roadmap item, a plain attempt of its own task, and an impact session made ready by the same refresh. The step now ends before any of them.
- A failing pre-push hook gives only `failed to push some refs`, so its failure can't be told from a mailbox that isn't reached.
- While a session runs, nothing read the mailbox again. The loop now fetches it at each step while a correction waits for a branch below it, so that a repair made by hand is seen.

## Open points
- Size: about 820 changed lines before this report, for an aim of 360. Tests are about 445 of them. The rest is mostly what surrounds the walk: what waits, what is said, and what may start meanwhile.
- Four commits more than the slice's plan: the walk's file added to what a VM installs, and three for what the reviews found.
- A push that fails for a moment after an upkeep session still marks the branch, and so holds the corrections above it until a tip moves. Accepted in the review as minor, left for later.
- When nothing can start, the log's count shows a task whose correction waits as blocked. Wording only, left for later.
- `docs/glossary.md` still says that the code name of "Stack walk" is to be set. It is `stack-walk.mjs`, with `walkStep` and, in the loop, `walkBelow`.
- The case of a blocked correction below another one is lifted by ROL-S12 (ROL-Q17).

## How to check
- `node --test skills/director/lib/stack-walk.test.mjs`: the next step of the walk, and which corrections wait.
- `node --test --test-name-pattern="ROL-R6" skills/director/director-loop.integration.mjs`: the loop against a scratch mailbox, one to two minutes. The first of these tests plays the case of 2026-12-18.
- Read `walkStep` in `skills/director/lib/stack-walk.mjs`, then `correctionStep` and `walkBelow` in `skills/director/director-loop.mjs`, then the part of `step` around `correctionFreed`.
- On a VM, with a correction on the bottom and one on the top of a stack of three: the log says `<base> merged into <branch>, checked and pushed`, then that the upper correction started, then `the walk below it merged …`.

## Verification
- Unit tests: 1966 run before the last fixes, 1965 passed, none failed, one skipped; the walk's and the corrections' own files passed again after them. Typecheck: clean.
- Integration: the 754 tests outside the loop's file passed before the last fixes. The loop's own file, 280 tests, 14 of them the walk's, passed after them.
- Red tests: the arbiter asked for six changes, all made, then approved the tests before the code. It also approved the tests added for the review's findings, seen failing before their fixes.
- Review, first round of reviewers: 12 findings, one blocking (a freed correction passed by the roadmap). The arbiter accepted ten, all fixed, and rejected two.
- Review again, on the code with those fixes: 12 findings, two blocking (a push that always fails held the loop for good; an impact session started before a freed correction). Both are fixed. Of the ten minor ones, seven are fixed or settled in the contract, two are left under Open points, and one is the glossary's line. The reviewers did not read the fixes of this second review.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran: nothing here changes the system.
