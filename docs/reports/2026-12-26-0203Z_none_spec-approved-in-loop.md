# feat(review): stack items on a spec approved before its merge

- **Task ID:** 2026-12-26-0203Z_none_spec-approved-in-loop
- **Spec / slice:** none (changes REV-R6 of docs/specs/REV-continuous-review.md)
- **Ticket:** none
- **PR:** none yet · Stack: 7 of 55 on fix/retry-reruns-reviews, base fix/session-waits-for-its-command
- **Feature flag:** none

## Context
On 2026-12-24, 290 items of a managed project waited for the merge of four specs their owner had already approved by message, because REV-R6 took the merge as the only approval. The director's folder may now hold `approved-specs`, one approval a line: the blob id of the version read, then the spec's path. The items chained after a spec start on its branch once its version at the branch's tip is approved. A spec changed after its approval waits again, and the status file says `approved at an older version`. A malformed line is said in the loop's log and ignored. Without the file, every decision is the same as before.

## Decisions made during the work
- To confirm: what a slice updates in its spec (the `Status:` header, and the PR, Report and Status cells of the Slices table) makes no new version, on a branch that changes something outside `docs/` (REV-D14). Every slice updates its row, so with the blob id alone only the first slice of each chain would be freed. Any other change to the spec holds the next slice. Alternatives: the blob id alone; the path alone, which lets a later edit pass unread.
- To confirm: an approval governs which items start, not what a done branch receives (REV-D15). A done slice still gets a later change of its spec, by the refresh (FLW-R4) or a correction's impact (FLW-R11). Alternative: no refresh while the spec waits.
- To confirm: "the status says" is read as the status file, `status.json`, in a new optional field `specs` that the quota gate keeps (DIR-R13). The review report on the host doesn't show it. Alternative: a line in the loop's log only. Recorded in the agent-log.
- To confirm: `TASK.md` now says that a spec's header still at `draft` is no reason to answer `blocked`, since the loop starts a slice only on an approved spec. Without it, the unattended rules forbid the slices this change lets start.
- Five commits beyond the three planned: three refactors or fixes from the review, the limits of an approval in the spec, and the status file's reading and writing put in one place first.
- Size: about 350 added lines for an aim of 220. The tests are nearly half of it; REV-D14 and the status file's shared code are most of the rest.

## Findings
- The list tried by hand on a managed project held paths only. It hid the question of REV-D14: tied to a version, an approval is lost as soon as a slice fills in its own row.

## Open points
- A spec whose file name isn't plain ASCII never counts as waiting: git quotes such paths, so the loop doesn't see a spec, and slices stack on it unapproved. It was so before this change. Likely fix: read git's `-z` output.
- The approval is checked before the quota gate, which can take two minutes, and the branch is fetched again at the start. A spec branch pushed in between, from outside the loop, gives that one slice an unread version; the next slice waits. Likely fix: check again after that fetch.
- This project's own `goals.md` says nothing stacks on a spec before its merge. A session here may still answer `blocked` on an approved spec until the user changes that line.
- A slice of `docs/` only that updates its row holds the next one, until its version is approved too.
- Proposed word for the glossary: "Spec approval", the user's approval of one version of a spec, by its merge or by a line of `approved-specs`; not the arbiter's approval of red tests.

## How to check
- `node --test skills/director/lib/stack.test.mjs`
- `node --test --test-name-pattern="REV-R6" skills/director/director-loop.integration.mjs`
- By hand, in a VM: write `<blob id> <path>` in `~/director/<project>/approved-specs`, the id from `git rev-parse origin/<spec branch>:<path>`. The next step of the loop starts the first slice on the spec's branch.

## Verification
- Full checks, all green: typecheck, commit titles, unit tests (1740 passed, 1 skipped), integration tests (775 passed) and the hourly copy's (16 passed). No test-host test was run: the change touches no host or VM code.
- Arbiter at the red-test gate: approval conditional on three additions (a slice changing its spec's substance, two approvals of one path, an escaped pipe in a table row). All three were made as given, and the tests failed as expected before the code.
- Review, two rounds, the arbiter after each: nothing blocking. Round 1 (correctness, design, risk) gave thirteen minor findings: eight fixed, two rejected (one repeated computation the approved tests rely on, one superseded ADR), three deferred to the open points above. Round 2 (correctness, design) found nothing new.
