# feat(send): send with --ready only what passed the project's suite

- **Task ID:** 2027-01-02-0819Z_none_send-needs-suite
- **Spec / slice:** none
- **Ticket:** none
- **PR:** none yet · Stack: 14 of 14 on docs/send-spec, base fix/send-review
- **Feature flag:** none

## Context
Most of nine pull requests sent on a managed project on 2026-12-25 failed the forge's full check, which the director's own check had not run. A project can now name its big tests, its suite, in the director's setting `suiteCommand`. `nbs pr` reads what they proved for each branch and uses it.

`nbs pr --check` says it under each branch, and its JSON document holds the same in a field `suite`. `nbs pr --ready` sends a branch only when the suite passed at its tip. For each branch left out it says what the suite proved and the command that asks for it. A branch named on the command line is sent whatever its suite says, and the approval names it (SND-D2). A prepared plan holds the suite too: `--approve` refuses the plan when the suite's state has changed, unless it has passed since.

Nothing changes for a project that names no suite, or whose director doesn't know the suite yet. `nbs pr` runs no test and starts nothing in the VM.

Requirements SND-R3 and SND-R5, with SND-R4 and SND-R7 for the document and the plan. Decision SND-D21.

## Decisions made during the work
- To confirm: the form of the suite's record, which the director's loop has yet to write (SND-D21, and Contracts in the sending spec).
  One file a branch, `suites/<type>/<slug>.json`, with `sha`, `state` (`passed`, `failed`, `correcting`, `failing`), `at` and `corrections`. The alternative was a field of the checks record, which the loop writes again at every check.
- To confirm: the folder `suites/` is the sign that the loop knows the suite (SND-D21).
  The loop must make it as soon as it reads `suiteCommand`, before any run. With the setting alone as the sign, a loop that never runs the suite would hold back every branch.
- To confirm: beside that folder, settings that are missing, unreadable or hold an invalid `suiteCommand` count as naming a suite (SND-D21).
  The branches then wait, where the alternative would send them untested without a word.
- To confirm: a failure stands until a pass, even when the branch has moved since, as it does for the checks record (SND-R3).
- To confirm: a prepared plan holds the suite, and a changed state refuses it (SND-R7, SND-D21). The task didn't ask for it in words; SND-R7 already treats a warning that the plan didn't show as a difference.
- To confirm: a run of `--ready` that finds nothing ready stays one line (SND-R5). It ends with `nbs director suite <project>`, without the state of each branch, which `--check` gives.

## Findings
- An empty folder of the director's reaches the state copy, so a suite that never ran is told from a loop that doesn't know it.
- The hourly pass replaces a file in two steps, so `settings.json` can be missing from the copy for a moment. The first version then took the project for one without a suite.

## Open points
- The change that makes the loop run the suite must write the records in the form above. Until then no project sees any of this.
- `nbs director suite` doesn't exist yet. If the loop learns the suite before that command is merged, `--ready` names a command that is refused.
- Branches that change only documents are to be recorded as needing no suite. The record has no state for that: such a branch would read `not run` and never be ready. That change must add the state here (the record's reader, the words, readiness), and the same for the checks record, though its planned area is the director's code alone.
- The glossary lacks the word. Proposed: "Suite: a project's big tests, named by `suiteCommand`; not to be confused with the full check (`fullCheckCommand`)". The checks' spec calls the full check "the full suite" in places.
- Size: about 620 changed lines with this report, above the 260 aimed at. About 280 are tests and 50 this report. The rest beyond the aim is the plan's comparison and the record's reader.
- Commits: after the three planned ones, one for the spec and the runbook, then two for the review's findings.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-suite-plan.test.ts`
- `node --test --test-name-pattern="suite" ops/lib/pr-batch.integration.mjs` (scratch repositories; nothing reaches GitHub)
- On a host, with a project that names no suite: `node ops/nbs.mjs pr <project> --check` prints no `suite:` line.

## Verification
- Red-test gate: the arbiter asked for one blocking change, a failure at an older tip tested in each of its three states, and six minor ones. All were made. 13 of the 15 tests failed before the code; the two others hold that nothing changes without a suite, and passed.
- Review: correctness, design and risk reviewers, nothing blocking. Of nine minor findings the arbiter accepted eight, all fixed, and rejected one, the glossary, which other changes own. It approved the changes to the approved tests and to the pinned usage text. No reviewer read these last corrections.
- After the corrections: the typecheck, the 1,672 unit tests of `ops/`, and 201 integration tests of the send, the approval, the retitle, the conflicts, the follow and the review, all passed.
- No test-host test was run: the change touches none of what they cover.
- The full check, slow suites included, runs on the branch's last commit.
