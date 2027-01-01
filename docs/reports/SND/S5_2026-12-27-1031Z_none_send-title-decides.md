# feat(send): let the report's title decide the pull request's type

- **Task ID:** 2026-12-27-1031Z_none_send-title-decides
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S5
- **Ticket:** none
- **PR:** none yet · Stack: 6 of 14 on docs/send-spec, base feat/send-ready
- **Feature flag:** none

## Context
`nbs pr` refused a branch whose report had a title of another type than the branch: a task named `feat/…` whose work turned out to be a fix was stopped for nothing. The pull request now takes its report's title whatever the type (SND-R8, SND-D3). The branch's type is the gate's concern, the title is the history's.

When the two types differ, the approval and `nbs pr <project> --check` say so under the branch: `title: type fix, branch type feat`. It is not a problem, and the branch can still be ready.

The title must be one the commit title rule accepts, with one of the ten branch types. Two kinds of title that passed before are now refused: a subject that says nothing (`feat: update`), and a scope with other characters than letters, digits and `. / _ -`. `style: …` and git's own `Revert "…"` stay refused, as the title check of CI refuses them. The refusal says which rule is broken.

A branch without a kit report keeps its rule: its first commit titled with the branch's type. The draft pull requests of `nbs review push` follow the new rule too. PRM-R2 and PRM-D20 are amended.

## Decisions made during the work
- To confirm: the approval says the types that differ for a branch with an open pull request too.
  That pull request keeps its own title, so the one shown isn't sent. The spec's example of `--check` shows the line in that case, and the approval already prints the title there; the alternative is to say it for a new pull request only. Recorded in the agent-log.
- To confirm: the refusal of a report's title has its own words.
  Those of the commit title rule offer the type `style`, which is refused here. `titleFault` (`ops/lib/commit-title.ts`) now gives the broken rule apart from its words, which are unchanged for commits. The alternative is to reuse the commit's words. Recorded in the agent-log.

## Open points
- The commit title check of CI still doesn't say which characters a scope can have when it refuses one.
- Size: about 200 changed lines before this report, above the 140 aimed at. More than half are tests.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-plan.test.mjs ops/lib/pr-batch-plan.test.mjs ops/lib/pr-check-plan.test.ts ops/lib/commit-title.test.ts`
- `node --test --test-name-pattern="SND-R8" ops/lib/pr.integration.mjs` (scratch repositories; `gh` is a stand-in)
- On a host, with a `feat/…` branch whose report is titled `fix(…): …`: `nbs pr <project> --check <branch>` gives the title, then the two types, and no problem about them.

## Verification
- Red-test gate: the arbiter asked for three gaps to be closed (the reason given for each refused title, GitHub's length limit on a report's title, the dry run's sentence about the old rule), and approved the rest, the edits of the tests that pinned the replaced rule included.
- Review: correctness, design and risk reviewers, no blocking finding; three minor ones, all accepted by the arbiter and fixed: a parameter no longer used, a refusal that didn't say what a scope can hold, a comment to rewrap. It also approved the edits of tests that the first two needed. No reviewer read the corrections, as none was blocking.
- After the corrections: the typecheck, the unit tests (1,970 passed) and the integration tests of the single branch, the batch and the review (115 passed).
- The full check, slow suites included, runs on the branch's last commit.
