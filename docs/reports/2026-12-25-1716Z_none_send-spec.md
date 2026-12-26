# docs(send): add the spec of sending without typing

- **Task ID:** 2026-12-25-1716Z_none_send-spec
- **Spec / slice:** docs/specs/SND-send-without-typing.md (the spec itself, no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 14 on docs/send-spec, base main
- **Feature flag:** none

## Context
This adds the spec SND (draft): sending finished branches to GitHub without typing their names and without meeting their problems one at a time. Today `nbs pr` stops at the first problem, can only be approved on a terminal, needs every branch named, and never touches a pull request once it is open. With the spec, every problem is listed at once, `--check` lists them without sending or needing a terminal, `--ready` finds the branches that can go, and `--prepare` writes a plan that `--approve` sends by its digest. Only the user's account still sends, after an approval of exactly what was shown.

The spec has 13 requirements (SND-R1 to R13) and 12 slices. Every requirement was checked against `ops/` and `skills/director/`; where the code differs from the text the spec started from, a line "Checked against the code" stands under the requirement and wins over it. PRM's spec gets one line naming its rules that SND changes (PRM-R1, R2, R9, D15, D16, D20); each is edited there by the slice that changes it. No code changes.

## Decisions made during the work
Defaults taken for the questions left open (spec, Open questions; SND-Q8 to Q12 were added during the work):

- To confirm: SND-Q1, a prepared plan can be approved for 30 minutes.
- To confirm: SND-Q2, `--ready` takes a branch whose base has an open pull request.
- To confirm: SND-Q3, a branch whose open pull request is behind the mailbox counts as having something to send, as the code does today.
- To confirm: SND-Q4, the state copy is called stale after one hour.
- To confirm: SND-Q5, a branch named by the user is sent even without a full pass at its tip, and the approval says so.
- To confirm: SND-Q6, `--check` and a dry run may ask `factory` for a fresh bundle.
- To confirm: SND-Q7, the command doesn't try to tell an agent's session from the user's: any process of the user's account can approve a plan. This is the one to weigh first, since the terminal question it replaces could not be scripted.
- To confirm: SND-Q8, `--ready` leaves out a branch whose last pull request was closed without a merge, or merged by a squash.
- To confirm: SND-Q9, a blocked task keeps its branch out of `--ready`; a branch that can't follow its base only gets a line.
- To confirm: SND-Q10, of two branches that conflict the later one waits, and branches that can go are merged before those that can't.
- To confirm: SND-Q11, every form of `nbs pr` holds the sync's lock while it refreshes and reads the staging repo; a run that finds it held stops.
- To confirm: SND-Q12, SND-S9 doesn't wait for ADR 0028, as SND-D1 says. CONTRIBUTING.md asks for the ADR in the pull request that makes the decision, so this is an exception to allow or refuse.
- To confirm: the decisions an agent took when the feature was first drafted, SND-D1 to D11.

Decisions added by the check and the review, written under the requirements:

- To confirm: SND-R7, a plan is moved to `sent/` before the send, not after, so that two runs can't send it twice.
- To confirm: SND-R7, `--approve` runs every check again, and refuses a plan when the checks state or the work in the VM is no longer what the plan showed. The plan holds these too.
- To confirm: SND-R3, the list always says the copy's age, not only when it is stale.
- To confirm: the forms that ask no question never wait for a password, and each network or wrapper command stops after 10 minutes, as the timer's service does.

How the document is written:

- To confirm: a requirement found wrong or incomplete keeps its text, with the correction beside it, because the slices are cut from that text. The alternative, rewriting it, reads better but hides what changed.

## Findings
Where the code differs from the text the spec started from. Paths are under `ops/lib/` unless they start otherwise; lines are those of `611ded8`.

- **Dry run.** It checks more than the layout and the names: the sync's own dry run also checks the checkout and its `origin` (`syncChecks`, `pr-sync-io.mjs:34`). Three tests of `pr-batch.integration.mjs` (lines 207, 223 and 420) pin a dry run that asks nothing of `factory` and knows no base: SND-S1 rewrites them.
- **Problems.** `batchOrder` returns one error for the whole batch (`pr-batch-plan.mjs:12`). A branch checked out in another worktree, or one that diverged on GitHub, is found only at the push (`sendBranch`, `pr-io.mjs:239`).
- **Branches of the mailbox.** `listBranches` reads them from the bundle (`pr-merged-io.mjs:66`), not from the mailbox's ref files.
- **Checks record.** `readiness` (`review-report-plan.mjs:175`) knows two cases beyond the five states: a project without checks, and a failure at an older tip.
- **Age of the copy.** It is the modification time of `usage.json` (`copyFacts`, `review-io.mjs:123`), written even when the copy of the state failed.
- **Pending corrections.** They are files, not fields of the task file (`skills/director/director-loop.mjs:517`), and the hourly copy never deletes (`hourly-copy.mjs`): an ended correction still has its file in `corrections/`. `parseTaskState` (`review-plan.ts`) drops `upkeep` and `impact`.
- **Base with an open pull request.** PRM-D21 also asks that its head hold the mailbox's tip (`pr-batch-io.mjs:112`).
- **State folder.** `userStatePaths` (`layout.mjs:161`) has no entry for `<state>/pr`, and the options of `nbs pr` are in a table shared by every command (`nbs-plan.mjs:47`).
- **Approval text.** A description is cut at 12 lines (`descriptionLines`, `pr-batch-plan.mjs:53`), so `--prepare` doesn't show it whole.
- **Waiting without a terminal.** Both wrappers run `sudo` without `-n` (`bundleAsFactory` and `syncMain`, `ops/nbs.mjs`), and `sendBranch` pushes in the user's plain environment (`userEnv`, `pr-io.mjs:15`).
- **Unattended pushes.** The 15-minute timer already pushes the director's refresh merges to open pull requests (`followOpenPrs`, `pr-follow-io.mjs:87`), so a pull request's head can move between a plan and its approval.
- **Titles.** `titleProblem` (`commit-title.ts`) accepts `style` and `Revert "…"`, which `.github/workflows/pr-title.yml` refuses. `nbs review push` uses the same `branchTitle` (`review-io.mjs:407`).
- **Untrusted text.** `printable` (`pr-plan.mjs`) keeps newlines, so a file name could make a line of the list: `oneLine` is the function to use.
- **Log.** `sendBranch` doesn't return the pull request's address, nor whether the push went through.
- **Mailbox.** The user already reads two things in it as plain files, never with git (`mailboxMain`, `pr-sync-io.mjs`; `mailboxTip`, `pr-follow-io.mjs:32`).
- **Retiring a branch.** A wrapper that deletes mailbox branches exists, for merged ones only (`nbs-retire-merged`, ADR-0025's amendment).
- **Conflicts.** `mergedTreeOf` (`merge-check-io.mjs:13`) already runs `git merge-tree`, but doesn't name the files. Tried with git 2.43 in a scratch repository: it merges commits, not trees, so each step needs a commit; and the objects it writes survive `repack -a -d`.
- **Dates.** SND-D11 carries a session date, 2026-12-26, later than the day this was written. It is kept as recorded.

## Open points
- The `pr` command's own options module and the layout's entry for `<state>/pr` must be on `main` before SND-S1. They are separate changes, not slices.
- Whether a time limit can stop a wrapper run through `sudo`, as root, was not tried. SND-S2 tries it on the test host.
- SND-S5 replaces the rule pinned by two tests (`pr-plan.test.mjs`, `pr.integration.mjs`): they come with its red tests.
- `nbs review push` and `nbs project remove` refresh the staging repo without the lock, as today.
- Suggested by the review and not taken, because the slices are fixed: SND-S6 before S4, so that `--ready` never offers a branch whose correction is waiting; and the log of SND-S9 as a slice of its own.
- Glossary: "prepared plan" and "ready branch" have no entry in `docs/glossary.md`; "plan" there means what a dry run prints.

## How to check
Read the spec from Goal to Contracts, then the PRM line against the list of changed rules at the end of the command-line contracts. For a finding above, open the named function. `git diff --stat origin/main...HEAD` shows changes under `docs/` only.

## Verification
The full checks pass (`npm ci --ignore-scripts`, typecheck, commit titles): `node --test` 1706 tests, 1705 pass, 1 skipped; the integration suites 745 of 745, then the hourly copy's 16 of 16. Test-host tests did not run: no code changed.

Arbiter, on the test plan in place of red tests: all 13 rows were incomplete at first; approved provided its clauses went in as worded, then, after the fixes, provided seven more clauses and two corrections did. All are in; it did not run again after that.

Review: three rounds, with reviewer-correctness, reviewer-design and reviewer-risk. Round 1 found eight blocking problems. The arbiter accepted seven and downgraded one, the example of `--check`; all eight are fixed. Round 2 found one, a shortcut that skipped the bundle and could have missed new branches: removed. Round 3, by reviewer-correctness alone, found nothing blocking; its minor findings were applied without a further round.
