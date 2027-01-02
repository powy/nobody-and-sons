# fix(send): approve every plan of --ready, and name every diverged base

- **Task ID:** 2027-01-02-0215Z_none_send-review
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S11
- **Ticket:** none
- **PR:** none yet · Stack: 13 of 14 on docs/send-spec, base feat/send-batch-conflicts
- **Feature flag:** none

## Context
Sending without typing was built in eleven slices, each reviewed alone. This one reviews the whole against its thirteen requirements (SND-R1 to SND-R13) and fixes what that found. It adds no option and no output.

Three fixes change what a user sees. A plan made by `--ready --prepare` could be refused every time by `--approve`, though nothing had moved, when a branch without a pull request lay under its base: it is now sent, while the base's pull request holds the base's tip. A branch built on a base that has diverged from its open pull request was sent without a word when the checkout had never fetched the mailbox's tip: it is now a problem, in every form. A base already sent could be left out of the search for conflicts: its conflict is now said.

Two fixes lower what `--check` and `--ready` cost on a whole mailbox. Shared commits are looked for with one git command per branch, where there were one or two per pair. Of the reports a branch adds, only the one that gives the title and the description is read.

The rest is names, repeated code, comments, the usage text, the runbook and the spec's table.

## Decisions made during the work
- To confirm: `--approve` no longer asks for an open pull request of every branch under a base that the plan shows (SND-D18, PRM-D21).
  The commits of those branches are on GitHub already, in the base's pull request. A plan doesn't say which form made it, so a plan of named branches gains this too. A send on the terminal is as strict as before. The alternative, a stricter `--ready`, would have left out branches that SND-R5 calls ready.
- To confirm: BRD-R10 is left as it is, though it expects the digest alone on the last line and `--prepare` prints `digest: <64 characters>`.
  Recommended: correct that line of BRD before the board is built. It is another feature's approved requirement, so it isn't changed here, although the arbiter would have.
- To confirm: three limits are not built, since each is new behavior: a time limit for the whole reading under the sync's lock, a cap on the shared commits read and on the lines about them, and a size limit for a report (each is bounded by 64 MiB today).
  Recommended, as a roadmap line: `- send-bounded-reading: bound the time, the commits and the report sizes that nbs pr reads under the sync's lock`.

## Findings
- `git merge-base` gives one merge base even when there are several. Two branches that had merged each other's older commits could therefore be judged on a commit of `main`. They are now judged on all the commits they share.
- A report that isn't used no longer stops its branch when it can't be read.
- S6 left a question to this review: a task that waits for its next attempt gives no line. No case was found where that hides work on a branch that can be sent, so nothing changes.

## Open points
- What `readBatch` returns is described again by each of its callers, `pr-batch-io.mjs` has several jobs, and some types shared by every form are in the module of one form. Left out for size: no behavior is wrong.
- `pr-sync-io.mjs` and `pr-merged-io.mjs` keep their own copy of `stop`. `ops/nbs.mjs` imports `runPr` without using it, since before this feature.
- As the earlier slices said: the real `gh pr edit` was never run, and whether a git command killed at its time limit leaves a lock in the checkout was not tried.
- Size: about 510 changed lines with this report, above the 200 aimed at. About 200 are tests.
- Commits: the tests come first, in one commit; then one commit per finding, where close ones share one; then the corrections from the second review.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-approve.integration.mjs ops/lib/pr-conflicts.integration.mjs ops/lib/pr.integration.mjs` (scratch repositories; nothing reaches GitHub)
- `node --test --test-name-pattern="SND-R1" ops/lib/pr-batch.integration.mjs`
- On a host: `node ops/nbs.mjs pr <project> --ready --prepare`, then `node ops/nbs.mjs pr <project> --approve <digest> --dry-run`, which compares and sends nothing. It should find no difference.

## Verification
- Review of the whole feature: two correctness reviewers, who shared the thirteen requirements, a design reviewer and a risk reviewer. Of the twenty findings, one was blocking, the plans of `--ready`. The arbiter accepted nineteen, one of them in part, and rejected one. Sixteen are fixed here; the others are above.
- Red-test gate: the arbiter asked for two blocking changes to the tests of the approval and three smaller ones, all made. The tests of the three visible fixes failed before them for the expected reason. The one of several merge bases passed already.
- Review of the fixes: correctness, design and risk reviewers, nothing blocking. Of eight minor findings the arbiter accepted seven, now fixed but for the cap above, and rejected one as out of scope. It approved in advance the test that only one report is read, which fails when all are. No reviewer read these last corrections.
- After the corrections: the typecheck, and 194 integration tests of the send, the batch, the approval, the conflicts and the review. The 1,625 unit tests of `ops/lib` passed before them, and those of the titles and reports again after.
- No test-host test was run: the change touches none of what they cover.
- The full check, slow suites included, runs on the branch's last commit.
