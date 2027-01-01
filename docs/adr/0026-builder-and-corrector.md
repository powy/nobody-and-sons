# ADR-0026: Two roles per project, a builder and a corrector, and the handover at delivery

- **Status:** proposed
- **Date:** 2026-12-25
- **Related:** spec [ROL](../specs/ROL-builder-and-corrector.md) (ROL-D1 to D4, D14, D15); builds on [ADR-0016](0016-continuous-review.md) (continuous review), [ADR-0017](0017-merge-commits.md) (merge commits); limits one sentence of [ADR-0022](0022-turns-over-the-roadmap.md) (DIR-D7, see Consequences below); specs DIR, FLW, CHK, REV

## Context
One loop per project runs every kind of work in a fixed order: the running task, then corrections, then refreshes, upkeep and impacts, then the next roadmap item. A correction is a new attempt of the task that made the branch (FLW-D19). So every review remark holds the roadmap, and waits for the running session to end, which can take hours. With one task at a time, everything happens in one checkout, which the loop leaves, resets and goes back to between jobs.

On a stack, a correction starts from its direct base as pushed, but the branches between two corrected ones are refreshed only after all corrections: the upper one can then fail its check on code the lower one has already fixed.

Two jobs with a clear border were asked for (user, 2026-12-24): one that follows the roadmap and never returns to a branch once its report is committed last, and one that owns everything after. Corrections must start as soon as possible, never behind a long build task (user, 2026-12-25).

## Decision
A project's director is two roles. A branch belongs to the **builder** until its delivery, and to the **corrector** from then until its merge.

- **The handover is the delivery itself.** The report is the branch's last commit; the task's state file becomes final; a delivered record is created, which only the corrector writes. Each state file has one writer.
- **Each role is a process of the same loop script,** with its own service, lock, status and place to work: the corrector has a worktree of its own.
- **By default only one of them works at a time, corrections first.** A known correction, whoever or whatever caused it, interrupts a running build session, which is resumed afterwards.
- **Working at once is a setting,** which takes effect only for a project that proved it can run two full checks at the same time. Otherwise only one works at a time.
- **They share** the quota gate, one lock for full checks and one for the commits of the director's folder. No share of the quota is kept for either.

## Alternatives considered
- **One loop with priorities** (today's shape, with the walk up a stack added): simpler, but nothing can ever overlap. Its best part, the interruption, is built first and stays the rule when only one role works at a time.
- **One state file per task, under a lock:** fewer files, but two writers' fields in one file, and a lock whose holder can crash.
- **A corrector on the host:** breaks the rule that the host stays out of the code (FLW-R13).
- **An asynchronous loop running both kinds of work:** a large rewrite for no behavior that was asked for.
- **Side by side by default:** two test stacks at once need free ports and memory that not every project has.

## Consequences
- A correction is no longer an attempt of the task, on the task's model, and does not wait for a build session to end, except for an item it would interrupt a third time in a row. It still stops the builder unless the two work at once.
- Two services per project to start, stop, watch and update; the commands and the status show both.
- The director's folder has more files, each with one writer; the host reads the record over the task file, and must be able to before any VM writes one.
- The corrector's worktree starts without the project's dependencies, so a project's light check must work in a fresh worktree, as its full check already does (ROL-Q16).
- Side by side doubles what a VM runs at once, and spends the quota up to twice as fast.
- An interrupted build session costs its resume: the context read again, or a new attempt from the kept work.
- The builder never fixes its own delivered branch, so a finding of the review always costs a corrector session, even for one line.
- ADR-0022 says the number of unreviewed branches never stops the roadmap. That stays true by default; a project that sets `unmergedLimit` (ROL-R20) chooses otherwise.
