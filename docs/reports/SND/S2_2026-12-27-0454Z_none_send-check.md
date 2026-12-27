# feat(send): list the problems of branches with nbs pr --check

- **Task ID:** 2026-12-27-0454Z_none_send-check
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S2
- **Ticket:** none
- **PR:** none yet · Stack: 3 of 14 on docs/send-spec, base feat/send-every-problem
- **Feature flag:** none

## Context
Knowing which branches of the mailbox can be sent meant starting a send, by name and on a terminal. `nbs pr <project> --check [<branch>...]` prints each branch with its tip, base, title, open pull request and problems, in the words a send has for them, and sends nothing (SND-R2). Without a branch it covers every branch of the mailbox not in its `main`, their pull requests read in one `gh pr list`. It exits 0 when no branch has a problem, 1 otherwise, 2 for a wrong command line.

It asks nothing, needs no terminal and waits for nobody: `sudo -n`, git without a prompt or an askpass program, and 10 minutes at most for each network or wrapper command. It doesn't sync `main`: it says when GitHub's is another commit than the mailbox's, or can't be read, and goes on.

It reads the mailbox only through `factory`'s bundle and the plain file of its `main`, and changes only the user's own copies of it (SND-R12, ADR-0015). A send behaves as before.

## Decisions made during the work
- To confirm: `--check` stops before its list on what a sync refuses without contacting GitHub: no checkout, no `origin`, or an `origin` that isn't the host file's repository.
  SND-R1 says that what concerns the whole run stops it, and a send stops there too. The alternative is to say it and list the branches all the same.
- To confirm: the askpass program is turned off for `--check` alone; the 15-minute timer keeps the user's.
  The spec asks for none in the forms without a question. `GIT_ASKPASS` is set empty and not removed, since git would then fall back on `core.askPass`. The timer's may be a script that answers, so changing it could break a working host.
- To confirm: a named branch already in `main` is said and skipped, and the check still exits 0.
  A send does the same. The alternative is to call it a problem.
- To confirm: `--check --dry-run` is refused.
  The Contracts give a dry run to each form but `--check`; the refusal's words follow those of `nbs ui` and `nbs report`.
- `--check` is started by `ops/nbs.mjs` beside the other forms of `nbs pr`. A `run` exported by `ops/lib/commands/pr.ts` would take over all of them, which is a move of its own.
- The words of a branch's line without a title (`no usable title`), without a base (`base not known`) and of a pull request's state are this slice's, as the Contracts leave them to each slice.

## Findings
- The time limit can end a wrapper run through `sudo`: SIGTERM reaches it, with and without a terminal (sudo 1.9.15). It ends the command, not always what that command started: without a terminal, a child of it ran on until its own end. Such a leftover git is harmless, since only the wrapper puts a finished bundle in place. The spec's Constraints now say both.
- `gh`'s stand-in in the tests answered every field whatever was asked, so a forgotten field would have passed. It now answers only those asked for.

## Open points
- How `ops/nbs.mjs` starts the check (`sudo -n`, the wrapper's limit, the exit code) has no automatic test: it needs a `factory` account, which the development VM lacks. The first run on a host is the check ("How to check").
- The check for shared commits compares every pair of branches while it holds the sync's lock. A whole-mailbox check of 35 independent branches took 3.9 s on scratch repositories with empty commits and a stand-in for `gh`; a real one may be slower. Comparing each pair once, and remembering which merge bases are in `main`, is a follow-up.
- Two small duplications are left: the limit of 1000 of `gh pr list` (`pr-io.mjs`, `pr-merged-io.mjs`), and the bundle wrapper's words in the dry-run lines, which could call `bundleWords`.
- Size: about 300 added lines of code and 410 of tests, above the 220 aimed at: the time limits, the environment without prompts and the single list of pull requests each needed a change in the code a send shares, and tests that a send is unchanged.
- Commits: three more than planned: the changes to shared code apart from the feature, and two corrections from the review.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-check-plan.test.ts ops/lib/nbs-usage.test.mjs`
- `node --test --test-name-pattern="SND-R2|SND-R12|SND-Q11" ops/lib/pr-batch.integration.mjs` (scratch repositories; `gh` is a stand-in)
- On a host: `nbs pr <project> --check < /dev/null` lists the branches not in `main`. Its line `+ sudo -n …` isn't followed by a password error, and `echo $?` gives 0 for a list without a problem, 1 with one.

## Verification
- Red-test gate: the arbiter asked for five changes (a stand-in for `gh` that answers only the fields asked for, a branch merged then worked on, a title of 256 characters, the default time limit, a trial of `sudo`), then approved. It approved the usage text's new line apart.
- Review: correctness, design and risk reviewers, no blocking finding, nine minor ones after merging duplicates. The arbiter accepted seven: three are fixed (long names cut, two corrections of wording) and four are the first three open points; it rejected two. It approved the test added for the cut names.
- While working, after the corrections: the typecheck, the unit tests (1,944 passed, 1 skipped), the 62 integration tests of the batch and the check, and those of the single branch, the sync, the listing, the review and the timer's follow, all passed.
- Test host: `ops/lib/limited-run.testhost.ts` ran and passed in the development VM.
- The full check, slow suites included, runs on the branch's last commit.
