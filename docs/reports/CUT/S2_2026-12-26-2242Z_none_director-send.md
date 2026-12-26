# feat(cut): send a roadmap folder to a director from the host

- **Task ID:** 2026-12-26-2242Z_none_director-send
- **Spec / slice:** docs/specs/CUT-cut-and-review-once.md, slice CUT-S2
- **Ticket:** none
- **PR:** none yet · Stack: 17 of 59 on fix/retry-reruns-reviews, base feat/director-check-folder
- **Feature flag:** none

## Context
A roadmap prepared on the host was copied into the VM by hand, and a mistake in it stopped the director until someone noticed. `nbs director send <project> <folder>` now takes the folder's `roadmap.md`, `goals.md`, `settings.json`, `cuts/` and `briefs/`, has them checked in the VM by the loop's own parser, and installs them in the director's folder only when that check accepts them (CUT-R11, slice CUT-S2). `--dry-run` runs the same check and lists the files that would change.

In the VM, `nbs-director check <folder> --against <project>` checks the director's folder as it would be after the install. It refuses when an item already started, and not merged, changed or vanished, and it names the other items that would go.

The director may be running. Each file is replaced at once by a rename, `roadmap.md` last, after a second check. What is replaced or removed is copied to `sent/<stamp>/` in the director's folder. No director is started or stopped.

## Decisions made during the work
- To confirm: a folder without `roadmap.md` can be sent, one that holds none of the five names is refused, and other names in it are said to be left aside (CUT-D28). Goals or a brief can then be sent alone, and a mistyped folder can't.
- To confirm: an item counts as merged from the mailbox's `main` as the loop last fetched it (CUT-D28). The check changes nothing, so it doesn't fetch; a merge not seen yet only makes it refuse more.
- To confirm: the scratch folder is `.nbs-send.*` inside the director's folder, not in `/tmp`. A rename is immediate only within one filesystem, and the loop ignores names starting with `.nbs-`. The folder is removed at the end, but a VM that loses power in the middle keeps it.
- To confirm: the command is started from its own block in `ops/nbs.mjs`, as `approve-spec` is, since it plans no step that `nbs` could print and run.
- `runInVm` takes its options by name, and can give the script an input: Linux takes no argument over 128 KiB, and a folder can be 2 MiB.
- Requirement CMD-R20 was added to the spec of the `nbs` commands, which lists every command.
- Expected commits: six more than the four planned: a refactor, the check's `--against` apart from the command, and, after the review, three fixes and one change to the documents.
- Size: about 1,100 changed lines before this report, for an aim of 340. More than half are tests. The rest above the aim is the check's `--against`, the refusals before anything reaches the VM, and the review's corrections.

## Findings
- The loop left changes made from outside uncommitted when they were all in one subfolder: `git add` drops the named files, without an error, when names to exclude are given beside them. A send of `briefs/` alone would have met it. It is fixed here, with a test.

## Open points
- The loop reads `roadmap.md` at the start of a step. An item it chooses during the very step of a send can start from the old text. Closing this needs the loop to read the file again just before it starts an item, in a separate change.
- The check of the chains doesn't know what is merged, even with `--against`: two items that both stack on one merged item are refused, though the loop would start each from `main`. This was already open after CUT-S1.
- The new step of `ops/lib/host-copy.testhost.mjs`, a send to a real VM, has not run. In the dev VM that file stops at its first install step, because `install-host` refuses an SSH server shared through `ssh.socket` (LNX-R4). The transport was checked by hand instead (Verification).
- `nbs correct`, `nbs director approve-spec` and `nbs director send` each hold the same few lines that look whether the VM runs and can be reached. A shared function would rewrite the two others, so it is left to a refactor of its own.
- `sendScript` is one long function, about 100 lines of Bash in the order they run. Splitting it into named parts was suggested by the review and not done.

## How to check
- `node --test ops/lib/director-send-plan.test.ts ops/lib/director-send.integration.mjs skills/director/director-check.integration.mjs`
- On the host, once the VM has this version of the director: `node ops/nbs.mjs director send <project> <folder> --dry-run`, then the same without `--dry-run`. The runbook has the section "Send a roadmap from the host".

## Verification
- Full check on the code before this report: typecheck and commit titles clean; unit tests 1924 (1923 pass, 1 skipped); integration tests 949 of 949, then the hourly copy's 16 of 16.
- By hand, before the review's corrections: the script sent through a real SSH server on this machine's loopback. The dry run changed nothing, and seven briefs of 256 KiB arrived whole.
- Test host: `host-copy.testhost.mjs` was run and stopped as said in the open points: 1 pass, 1 fail, the others skipped.
- Red-test gate: the arbiter asked for six changes to the tests, then approved them. It also approved the tests changed and added after the review.
- Review: one round of reviewer-correctness, reviewer-design and reviewer-risk, then the arbiter. It accepted 18 findings, two of them blocking: the runbook's way back would have lost files, and the plan had no unit tests. Both are corrected, and so are the minor ones, except the split of `sendScript` and what is left to other changes (the loop reading its roadmap again, and the function shared by the three commands). No reviewer read the corrections; the arbiter read those to the tests and to how the loop commits.
