# docs(roles): add the spec of the builder and the corrector

- **Task ID:** 2026-12-25-1645Z_none_roles-spec
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md (the spec itself, no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 1 on docs/roles-spec, base main
- **Feature flag:** none

## Context
This adds the spec ROL (draft) and ADR-0026 (proposed): a project's director becomes two roles. The builder follows the roadmap and never returns to a branch once it is delivered (checked and pushed), its report being the last commit. The corrector owns every delivered branch until its merge: corrections, updates from the base, and carrying a change up a stack from the bottom. Until now a correction was a new attempt of its task: it waited for the running session, which can take hours, and held the roadmap. With the spec, a correction interrupts a running build session, which is resumed afterwards, and both roles work at once only in a project that proved it can.

The spec has 26 requirements (ROL-R1 to R26) and 28 slices in three parts. Every requirement was checked against the loop, its libraries and the host's scripts; where the code differs from the text the spec started from, a line "Checked against the code" stands under the requirement and wins over it. A table names each rule of the FLW, CHK, DIR and REV specs that changes, with the requirement and the slice that change it; those specs are not edited here. docs/design.md gets one paragraph that points to the ADR. No code changes.

## Decisions made during the work
Answers left open in the spec, with the default it takes (all recorded in its Open questions, ROL-Q14 to Q20 in the agent-log too):

- To confirm: ROL-Q5, the report's commit may change nothing outside `docs/`, not even a changelog at the root.
- To confirm: ROL-Q7, a walk up a stack runs the light check on a clean merge and the full one before a branch is ready. Answered "for now", to look at again once it has run.
- To confirm: ROL-Q10, a held branch also holds the branches above it.
- To confirm: ROL-Q12, between ROL-S12 and the two services, corrections run as corrector sessions inside the one loop, on `main`.
- To confirm: ROL-Q13, for now no "full check on the top of the stack only"; the idea is written there with its risk (a lower branch that passes only with the ones above it).
- To confirm: ROL-Q14, a correction of a task already merged is the corrector's work, delivered as a new branch.
- To confirm: ROL-Q15, each role re-checks what it owns: the builder a blocked task never delivered, the corrector a blocked correction.
- To confirm: ROL-Q16, a project's light check must work in a fresh worktree, because the corrector's has no dependencies installed. This one asks something of every project before its next provision.
- To confirm: ROL-Q17, the unfinished work of a correction is kept in a commit held by a ref of its own.
- To confirm: ROL-Q18, the options of a correction file stand in a block between two `---` lines, so that a remark starting with `Bug: …` is not read as one.
- To confirm: ROL-Q19, a correction keeps the report's Context, How to check and Verification true, and its title when the remark changes what the pull request is, and adds its dated line; it never rewrites the builder's decisions. This follows the answer to ROL-Q2, which keeps FLW-R9.
- To confirm: ROL-Q20, a correction also interrupts a filling of the roadmap.
- To confirm: the decisions an agent took when the feature was first drafted, ROL-D2 to D13, D17 and D18. The four that shape the rest are D2 (one writer per state file), D3 (two processes of one script), D4 (one role at a time by default) and D5 (a detached worktree for the corrector). The reasons given for D3, D5 and D6 were partly wrong; each now carries a correction, and the decisions stand.

How the documents are written:

- To confirm: a requirement found wrong or incomplete keeps its text, with the correction beside it, because the slices are cut from that text. The alternative, rewriting it, reads better but hides what changed.
- To confirm: docs/design.md gets its paragraph now, marked proposed, since CONTRIBUTING.md asks for it in the pull request of the ADR. The alternative is to wait for the first code slice.
- To confirm: "user" is written everywhere, the word of this repository, in the recorded answers too.

## Findings
Where the code differs from the text the spec started from, with the function that shows it. Paths are under `skills/director/` unless they start with `ops/`.

- **Order of a step.** A stop request is read first but answered only once everything running is settled (`step`, `director-loop.mjs`). `nextStep` and `correctionStep` ask the full-check hold (`fullCheckHeld`), then the quota gate, then the disk hold (`diskHeld`), which also cleans Docker.
- **Corrections in a stack.** A correction already merges the pushed tip of its direct base (`startSession`, `mergeBase`) and the lowest already goes first (`nextCorrection`, `lib/corrections.mjs`). What fails is narrower than described: a branch without a correction between two corrected ones is refreshed too late. ROL-S4's test needs such a branch, or it passes on today's code.
- **Attempts.** A correction's failures are already counted apart from the task's (`endAttempt`, `lib/tasks.mjs`), so "review remarks spend the task's attempts" was not a reason.
- **State files.** Three ways of writing: one fixed temporary name (`writeTask`), one per process (`writeWhole`, and `writeStatus` in `director-gate.mjs`), and in place (`writeFill`, `settleFill`).
- **`status.json`.** It is written by the gate, which rewrites it whole, and by the two holds. It says neither what runs nor why nothing does.
- **Push.** The push names the checked commit, not `HEAD` (`deliver`, `pushTip`). The compare-and-swap on the local branch exists (`moveLocalBranch`).
- **The single checkout.** Refreshes run there because the dependencies are installed there (`refreshBranch`; FLW-Q4, D18, D21). Until the next item starts, only a refresh takes it off the branch just delivered. If refreshes moved to another worktree and nothing else changed, the local branch could no longer be moved, and the next correction's push would be refused.
- **New branches.** They start from `origin/<base>`, not from the local branch (`switchBranch`, `prepareWorktree`).
- **Failed checks.** A failed full check already leaves its command, log and tail on the attempt, and exit 75 blocks with a question (`lib/full-check.mjs`).
- **Reviews.** Whether a session ran its reviewers is read from the last attempt's log only (`deliver`, `reviewMissingVerdict`); a resumed session has two.
- **Two lists of steps.** They are only partly apart: `startSession` starts tasks and corrections, `settleRunning` ends both and makes impacts due.
- **The service.** Where it is installed, the `nbs-director` helper starts and stops nothing; the host sends its own `systemctl` lines (`startDirectorAction`, `cleanStopServiceScript`, `ops/lib/nbs-vm-plan.mjs`) and knows one unit (`directorUnit`), as does the guard of `provision-vm` (`directorRunning`).
- **The host's readers.** The push time is the end of the last attempt (`parseTaskState`, `ops/lib/review-plan.ts`), wrong once a correction is no attempt. `nbs correct` reads the task file in the VM, not in the state copy (`writeCorrectionScript`, `ops/lib/correct-plan.mjs`).
- **Changes from outside.** `outsideChanges` leaves out a fixed list of paths; each new folder the loop writes must join it, or the loop commits its own writes as the user's.
- **Other specs.** REV rules change too, which was not expected, as do DIR-D7, DIR-R9 and one sentence of ADR-0022 (through `unmergedLimit`).
- **Dates.** ROL-D17 carries a session date, 2026-12-26, later than the day this was written. It is kept as recorded.

## Open points
- Requirements whose first text is wrong or incomplete, corrected beside it: ROL-R1 to R8, R10 to R13, R16 and R20 to R25. The three that change what is built most are R8 (the push names the commit; the checkout must leave the branch), R16 (the gate and the holds are asked before interrupting) and R25 (the helper has to learn to start and stop).
- Resuming a session without a terminal was not tried. `claude --help` (2.1.358) lists `--resume` and `--session-id`, and session logs carry a `session_id`. ROL-S24 tries it before any code.
- `#<n>` as the target of `nbs correct` starts a comment in a shell unless it is quoted: ROL-S21 should say so in its usage text, or accept the bare number.
- Glossary: docs/glossary.md needs builder, corrector, delivery, delivered record, stack walk, hold and pause (a separate change). Not covered by it: "turn" there means work on one roadmap item, while ROL uses it for the role that may run; "hold" is also the loop's word for a full disk or a check it can't run.
- docs/todo.md: ROL-S6 closes "An impact that can't start is said" and ROL-S3 "Files left in the checkout by a session hold every refresh".
- The slices are not repeated here as roadmap lines: the spec's Slices table is the list.
- Between ROL-S17 and S18 the two units are installed and started by nobody.

## How to check
Read the spec from Goal to Requirements, then the rules table under Contracts against the FLW, CHK, DIR and REV specs. For a finding above, open the named function. `git diff --stat origin/main...HEAD` shows changes under `docs/` only.

## Verification
The full checks pass (`npm ci --ignore-scripts`, typecheck, commit titles): `node --test` 1706 tests, 1705 pass, 1 skipped; the integration suites 745 of 745, then the hourly copy's 16 of 16. Test-host tests did not run: no code changed.

Arbiter, on the test plan in place of red tests: first not approved, 23 of the 26 rows to complete and five findings to settle; then approved provided four more clauses were added as it worded them. They were added in those words, and it did not run again after that.

Review: three rounds, reviewer-correctness and reviewer-design (reviewer-risk not run: documents only). Round 1 found five blocking problems, all fixed: the checkout staying on a delivered branch, an approved answer (ROL-Q2) reworded by mistake, an interruption asked before the gate, no way to answer a blocked correction, and services the host would not see between ROL-S17 and S18. Round 2 found three, all fixed: that switch still described the old way in three places, a blocked correction of a merged task, and kept work falling behind a refreshed branch. Round 3 found nothing blocking; its minor findings were applied without a further round, except one: the differences under Findings partly repeat the spec's notes, and stay so that each has its file and function in one list.
