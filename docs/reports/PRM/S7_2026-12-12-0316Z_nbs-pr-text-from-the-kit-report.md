# feat(pr): take the PR's title and description from the kit report

- **Task ID:** 2026-12-12-0316Z_nbs-pr-text-from-the-kit-report
- **Spec / slice:** docs/specs/PRM-pr-and-meetings.md, slice PRM-S7
- **Ticket:** none
- **PR:** base: main
- **Feature flag:** none

## Context
Observed on picaron-website (PRs #47 to #51): `nbs pr` posted the director's whole review document as each PR's description, and titled each PR after the branch's first commit, which named one part of the slice. The five PRs were corrected by hand. The request that reported it was written against the old review document, with a "Proposed pull request" block that DIR-D23 (#239) no longer has.

## Decisions made during the work
- Where the PR text comes from (user): built from the kit report the loop already checks (its `#` line, its Context), not from a block in the report (it would stay in `main` and repeat the title) nor from the session's answer (`nbs pr` would depend on the hourly copy). Recorded as PRM-D20.
- The description's references follow the kit's PR template style: `Report:`, `Spec:`, `Ticket:`, each left out when `none`.
- The batch dry run can't know a stacked branch's base without asking `factory` for a bundle, so it says what decides it instead of guessing; a single branch says `main`.
- Left out of this slice: the kit's files blocking a fresh project's first task, and `goals.md` versus `roadmap.md` in the install notes. #238 documents both and adds the backlog item.

## Findings
- Every `nbs pr` run, a single branch included, goes through the batch (`runBatch`), so `runPr`'s own dry-run path is not what the command uses: the single-branch dry run had to be fixed in the batch.
- `ops/` and `skills/` may not share code, so the kit report's name rule and the director's heading rule now have a copy in `ops/lib/pr-plan.mjs`, each pointing at the other.

## Open points
- The approval list shows the first 12 lines of each description; the rest reaches GitHub unseen (accepted in PRM-D20; the whole report did before).
- A refused report title names "the branch's kit report", not its path: the locked tests fix `reportTitle`'s result to `{title}`.

## Verification
Unit tests and typecheck green; `pr.integration.mjs`, `pr-batch.integration.mjs`, `pr-merged.integration.mjs` and `review.integration.mjs` 64/64 on scratch repos. Review: one round, three reviewers; one blocking finding (a detached doc comment), accepted by the arbiter and fixed; thirteen minor ones fixed or accepted.
