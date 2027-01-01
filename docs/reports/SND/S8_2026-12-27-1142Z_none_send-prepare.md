# feat(send): write the plan of a send, named by its digest

- **Task ID:** 2026-12-27-1142Z_none_send-prepare
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S8
- **Ticket:** none
- **PR:** none yet · Stack: 9 of 14 on docs/send-spec, base feat/send-json
- **Feature flag:** none

## Context
A send could only be approved on a terminal, at the moment it was shown. `nbs pr <project> <branch>... --prepare`, or `--ready --prepare`, syncs `main`, runs every check of a send, then writes the plan it would send to the user's state folder and prints what the approval would show, the file's path and the plan's digest (SND-R6).

The digest is the SHA-256 of the plan's canonical JSON, so approving it later can cover exactly that content (SND-D1). The command pushes nothing, opens nothing, asks nothing and never waits. With a problem, or nothing to send, no plan is written. Nothing reads a plan yet: `--approve` is slice SND-S9.

## Decisions made during the work
- To confirm: what the approval shows but doesn't send is shown by `--prepare` and not held by the plan.
  This is the branches left out or already in `main`, the state copy's age, and the line on task files that can't be read. The contract has no field for them, and the digest binds what will be sent. The alternative is more fields, which version 1 can still gain. Recorded in SND-D17.
- To confirm: plans older than a day are removed at the start of each real `--prepare`, by the file's modification time, even when the run then ends with a problem.
  SND-R6 says only "by the next `--prepare`". A plan that can't be removed is said and stops nothing. Recorded in SND-D17.
- To confirm: a dry run shows the list and where the plan would go, without a digest.
  The plan holds the time it was made, so a real run would give another digest. Recorded in SND-D17.

## Open points
- The fetch of `main` in the user's checkout now has a time limit for this form, and a command past its limit is killed. Whether a `git fetch` killed that way can leave a lock or a temporary file in the checkout was not tried. SND-S9 puts the same limit on the push: to look at there.
- `conflicts`, the plan's last field, comes with SND-S12.
- Not tested: the message when an old plan can't be removed, and the refusal when the mailbox has no `main`.
- An integration test of the director loop failed once in a full run, and passed eight times out of eight alone: "no fill beside a running task, even with keepGoing and room for more", with `the session … does not lead its process group: not signalled`. This branch changes nothing under `skills/`. The cause is not known.
- Size: about 750 changed lines with this report, above the 300 aimed at. About 430 are tests; the stand-in for a host now runs the real sync.
- Commits: the sync that never waits has its own, as plumbing; SND-D17 and the review's corrections have theirs.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-send-plan.test.ts ops/lib/nbs-usage.test.mjs`
- `node --test --test-name-pattern="SND-R6" ops/lib/pr-batch.integration.mjs ops/lib/pr-sync.integration.mjs` (scratch repositories; nothing reaches GitHub)
- On a host: `node ops/nbs.mjs pr <project> <branch> --prepare` ends with `digest: <64 characters>`, and the file it names is in `nbs-instance/state/pr/<project>/plans/`, mode 600. Neither `+ sudo -n …` line is followed by `a password is required`.

## Verification
- Red-test gate: the arbiter asked for four blocking changes and seven minor ones; all were made as it described, which it had approved in advance. The main one: the test of `nbs.mjs` itself now brings `main` in and records the words given to `sudo`. It approved the edit of the pinned usage text.
- Review: correctness, design and risk reviewers. Nothing blocking; risk found nothing. The arbiter accepted the four minor findings, all fixed, and approved two additions to approved tests and the fixes.
- After the corrections: the typecheck, the unit tests (2,003 passed), and the integration tests of the batch and of the sync, all passed.
- No test-host test was run: the change touches none of what they cover.
- The full check, slow suites included, runs on the branch's last commit.
