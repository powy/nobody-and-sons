# feat(roles): deliver a task only when its last commit is its report

- **Task ID:** 2026-12-27-0616Z_none_report-is-last-commit
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S1
- **Ticket:** none
- **PR:** none yet · Stack: 18 of 58 on fix/retry-reruns-reviews, base main
- **Feature flag:** none

## Context
A finished task was delivered whatever its branch ended with, so code could follow the report that describes it. The director's loop now delivers a task only when the last commit its session left changes the task's report and nothing outside `docs/`. Any other last commit, what the session left uncommitted included, fails the attempt before the full check and the push, and the next attempt's prompt says what to do. The merges of a base that the loop makes itself on top of the report are not judged, so a retry with nothing to change still delivers. This is the first slice of the builder and the corrector (ROL-S1: ROL-R2, ROL-D10, ROL-D19); it amends DIR-R8 and CHK-R1. Corrections are not judged by the rule before ROL-S12, nor answers to blocked tasks before ROL-S13.

## Decisions made during the work
- To confirm: a clean merge of the base on top of the report is skipped whoever made it, a session included (ROL-D19). The task's state file is a contract and has no field that names the loop's merges, so they are known by their message, their second parent and their tree; such a merge brings nothing but the base. Alternative: record the commit each attempt starts from.
- To confirm: the answer to a blocked task that was never delivered (FLW-R10) is not judged by the rule until ROL-S13. It runs as a correction, and corrections keep their path in this slice, but ROL-R2 itself names no such exception. Alternative: judge that one case now.
- To confirm: a `done` that lacks a review agent and whose last commit isn't its report is refused once, with both reasons. With `maxAttempts` at 2, two refusals in turn would block the task.
- The title `docs(<scope>): report of <task id>` is asked for and not judged: ROL-D10 judges the changed paths only.
- The loop's rescue commit is refused by its title, even when it changes only the report: by its paths alone it would pass, and ROL-R2 refuses leftovers.
- The first slice of the feature sets its spec's status to `slices in progress`.

## Findings
- The stub session of the loop's integration tests committed the work and the report together, which the rule refuses. It now makes two commits, so two older tests changed: DIR-R6's reads the last commit's title, and the CHK-D6 case with a commit after the pass now commits the report again.

## Open points
- Size: about 260 changed lines before this report, for an aim of 220. The rest is tests: the loop's merges needed cases of their own (several in a row, a stacked base, a session's merge that brings something else).
- A VM follows the rule once `provision-vm` has brought it the loop and `TASK.md`, which are installed together. A task whose branch already ends with code then has one attempt refused, and its retry is told why.

## How to check
- `node --test skills/director/lib/review.test.mjs skills/director/lib/follow.test.mjs`: the judgement of a last commit, the refusal's text, and the rule in `TASK.md`.
- `node --test --test-name-pattern=ROL-R2 skills/director/director-loop.integration.mjs`: the loop against a stub session and a scratch mailbox, about 20 seconds.
- In `skills/director/director-loop.mjs`, `isBaseMerge` holds what is skipped and `judgeReviews` what is refused.

## Verification
- Unit tests: 1932 run, 1931 passed, none failed, one skipped. Typecheck: clean.
- The loop's integration tests: 228 run in parallel parts, 227 passed. The one failure, CHK-D8's "a watcher that dies", timed out waiting for a process to end; it doesn't touch this change, had passed in the parallel run before it, and then passed six times out of six by itself.
- Red tests: the arbiter asked for two changes (the CHK-D6 case above, and a case where the loop's merge hides code), then approved them, with five integration tests red for the missing rule.
- Review: three reviewers, no blocking finding, four minor ones, all accepted by the arbiter and fixed: the exemption of answers to blocked tasks is written down, a stacked base has its test (seen failing without the code it covers), a cut list of paths says so, and the merge's message moved to `follow.mjs`. The reviewers did not run again after these fixes.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran: nothing here changes the system.
