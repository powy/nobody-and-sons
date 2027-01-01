# feat(send): send every ready branch after one approval

- **Task ID:** 2026-12-27-0545Z_none_send-ready
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S4
- **Ticket:** none
- **PR:** none yet · Stack: 5 of 14 on docs/send-spec, base feat/send-checks-record
- **Feature flag:** none

## Context
Sending finished branches meant finding out which ones could go, then typing their names in one command. `nbs pr <project> --ready` now finds them and sends them, bases first, after one approval on the terminal (SND-R5).

A branch is ready when it has something to send, no problem, a full check passed at its tip, and a base that is `main`, ready in the same run, or in an open pull request that holds its tip. A branch whose pull request was closed, or merged by a squash, is left out (SND-Q8). The approval names each branch left out with its reason, then what will be pushed, then how old the checks records are. A branch left out is no failure, whatever the reason. `--dry-run` says the same and sends nothing.

`nbs pr <project> --check` says `ready` or why not under each branch, and ends with the count, in place of the line that no branch has a problem. Its exit code is unchanged. A send of named branches does what it did, with the same calls to GitHub.

Two reasons to wait are not looked at yet: work still running in the VM (SND-R9) and conflicts between branches (SND-R13). The details that SND-R5 leaves open are in SND-D14.

## Decisions made during the work
- To confirm: a run that finds nothing ready prints one line, which points to `--check` for the reasons.
  SND-R5 asks for one line; the alternative is to list the branches left out there too. Recorded in SND-D14.
- To confirm: a branch whose pull request was merged with a merge commit, with only merges since, is left out.
  It has nothing to send, as the listing of `nbs pr --sync` already judges. The alternative opens a pull request titled "… (continued)" that holds a refresh of `main` alone. Recorded in SND-D14.
- To confirm: a base that isn't ready counts only when its open pull request is known to hold its tip.
  When neither the mailbox nor the checkout has that pull request's head, a send of named branches goes on (PRM-D21's limit) and `--ready` doesn't. Recorded in SND-D14.
- To confirm: the approval names the branches left out before the list of what is sent, and gives one line of one problem for each.
  The VM decides how many branches and problems there are: after the list, they could push it off the screen. `--check` gives the rest. Recorded in SND-D14.

## Open points
- "Ready branch" has no entry in `docs/glossary.md`. It is more than the state `ready` of a checks record in the review report, which only says that a full check passed at the tip.
- A pull request closed or merged while the question is on screen: the send still opens a new one, as for named branches. SND-R7 changes that for both.
- `mergedTitle` (`ops/lib/pr-io.mjs`) keeps its own way to find the newest merged pull request; `newestPr` could serve it.
- Size: about 340 added lines of code and 490 of tests, well above the 280 aimed at in all. The tests cover each place of a pull request's head, each end of a closed one, and both forms of the command.
- Commits: two more than planned. The steps shared with a send of named branches moved in a commit of their own, and the review's corrections are in another.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-ready-plan.test.ts ops/lib/pr-check-plan.test.ts ops/lib/nbs-usage.test.mjs`
- `node --test --test-name-pattern="SND-R5" ops/lib/pr-batch.integration.mjs` (scratch repositories; `gh` is a stand-in)
- On a host: `nbs pr <project> --ready --dry-run` names the branches that `nbs pr <project> --check` calls `ready`, in the order they would go, and pushes nothing.

## Verification
- Red-test gate: the arbiter asked for three gaps to be closed (a branch with two reasons, a pull request closed after an earlier merge, a problem in a run with nothing ready and in a dry run) and approved the rest, the edits of the tests of SND-S2 and SND-S3 included.
- Review: correctness, design and risk reviewers, no blocking finding; six minor ones. The arbiter accepted five, all fixed, and rejected the glossary entry, which is not this slice's to write (first open point). It also approved two edits of approved tests: a `wip` commit missing from an expected list, and the new order of the approval. No reviewer read the corrections, as none was blocking.
- After the corrections: the typecheck, the unit tests (1,966 passed) and the integration tests of the batch, the check and the single branch passed.
- The full check, slow suites included, runs on the branch's last commit.
