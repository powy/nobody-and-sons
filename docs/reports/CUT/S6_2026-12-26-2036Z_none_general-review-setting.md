# feat(cut): let a project set a general review by another model

- **Task ID:** 2026-12-26-2036Z_none_general-review-setting
- **Spec / slice:** docs/specs/CUT-cut-and-review-once.md, slice CUT-S6
- **Ticket:** none
- **PR:** none yet · Stack: 14 of 59 on fix/retry-reruns-reviews, base feat/refresh-one-check-per-stack
- **Feature flag:** none

## Context
A project can name, in the director's settings, the command of a general review by another vendor's model (`generalReviewCommand`, none by default; CUT-R6). Each task's and each correction's prompt then gives that command with the branch's own base, to run once on the final code beside the reviewers.

The review never blocks. A call of the command found in the session's own log is enough, however it ended, and so is the line `General review: not run (<reason>)` in the review document. A delivery with neither is refused once, by an attempt marked `incomplete` that isn't counted against `maxAttempts`; the next one is accepted, and its review copy says the review was not attempted. Without the setting, nothing about a general review is asked, judged or written.

## Decisions made during the work
- To confirm: a delivery with neither a run nor the line is refused once, then accepted (CUT-Q6's default).
- To confirm: that refusal isn't counted against `maxAttempts` (CUT-Q13's default); its cost is one more session.
- To confirm: the command is the setting's text followed by `origin/<base>` (CUT-D22).
- To confirm: a refusal for a missing agent or review document that also names the general review is its one refusal.
  CUT-Q13 says one refusal names everything missing; the alternative is a second refusal for the general review alone.
- To confirm: an attempt keeps the command its prompt gave and is judged by it, not by the settings of the moment.
  Otherwise a command set while a session runs refuses a session that was never told of it, against DIR-R1. A new optional field of the task file, in the DIR and CUT contracts.
- To confirm: the task file records `generalReview: "not attempted"`, from which the review copy's line is made each time the copy is written again.
- To confirm: a run is a Bash call holding the setting's own text where a command starts, so a command only quoted in a message or a file is none. The trial matched a fixed script name instead.
- Size: about 500 changed lines before this report, above the aim of 220. More than half are tests; the rest beyond the plan is the detection of a run and the review's corrections.
- Expected commits: three more than the three planned, for the corrections of the two review rounds.

## What was tried
- One regular expression to find the run, as in the trial: it can't tell a command from the same text inside a commit message or after a comment, which CUT-R6 asks for.

## Findings
- The loop reads its settings at every step, so any judgment that depends on what a session was told must use what its attempt recorded.

## Open points
- Some ways of writing the call are not recognised (listed in `lib/general-review.mjs`): `bash -c "…"`, backticks, a call after another inside `"$(…)"`. The cost is one uncounted refusal, and, missed twice, a review copy that says "not attempted" though it ran.
- A loop from before this change refuses the new key and starts nothing: the key is set only after `provision-vm`.
- The kit's own script for the command is CUT-S11's.

## How to check
- `node --test skills/director/lib/general-review.test.mjs skills/director/lib/settings.test.mjs skills/director/lib/tasks.test.mjs`
- `node --test --test-name-pattern="CUT-R6" skills/director/director-loop.integration.mjs`: deliveries with a run, with the line, with neither, in a stack, by a correction, and with a setting changed meanwhile.

## Verification
- On the code of the second review round: typecheck clean; unit tests 1876 (1875 pass, 1 skipped); the loop's integration tests 209 of 209. The full check runs on the branch's last commit. Test-host tests did not run: no code they cover changed.
- Red-test gate: the arbiter asked for two edits, on the combined refusal and on a correction's prompt in a stack; with them it approved the tests, which failed on their own assertions once the key existed.
- Review: two rounds of reviewer-correctness, reviewer-design and reviewer-risk in parallel, each followed by the arbiter. Nothing blocking. All minor findings were accepted and fixed except two: replacing the run detection with one expression, and naming CUT-S11 in the runbook. The last corrections (one expression, one unit test, texts) were read by no reviewer, as the arbiter agreed.
