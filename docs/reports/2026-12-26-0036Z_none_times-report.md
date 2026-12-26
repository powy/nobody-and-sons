# feat(report): print the time each item took with nbs report times

- **Task ID:** 2026-12-26-0036Z_none_times-report
- **Spec / slice:** docs/specs/CMD-user-commands.md, CMD-R18 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 1 on feat/times-report, base main
- **Feature flag:** none

## Context
What the director's items cost in time could only be known by summing their task files by hand, so a change meant to save time could not be judged. `nbs report times <project> [--since <date>] [--json]` reads the task files of the project's last hourly copy and prints, per item, when it started, the time of all its attempts, their number, and the time of its checks when the record gives it; then the count, median, mean and count per day of the delivered items. It only reads, and needs no VM and no terminal. The text and the JSON are printed from one value. No task record holds the duration of the checks today, so that column says `not recorded`. One test outside the subject changes: the free-space test of HRLY-D9, which failed the full check, writes its big file under a name of its own.

References: CMD-R18, REV-R8, HRLY-D9.

## Decisions made during the work
- To confirm: an item's time is the sum of its ended attempts, corrections included, without the waits between them. Alternative: the time elapsed from the first start to the delivery. The sum measures the director's work, not the quota holds and pauses. Recorded in CMD-R18.
- To confirm: an item is delivered at the end of the last attempt of a `done` task, so a correction moves it to the correction's day, and while the correction runs the item counts as not delivered. The median and mean leave out items not delivered. Recorded in CMD-R18.
- To confirm: `--since` takes a UTC day only and keeps the items whose last attempt ended that day or later, or still runs. Alternative: filter on the start. Recorded in CMD-R18.
- To confirm: the checks' time is read from an optional `checkMs` (whole milliseconds) on an attempt. The name is a proposal: nothing writes it, and it is not in the "Task state files" contract of the DIR spec. Whatever comes to record a check's duration should use this name or change it here; otherwise the column keeps saying `not recorded` without any error. Recorded in the agent-log.
- To confirm: requirement CMD-R18 is added to the commands' spec, because the flags of the `ops/` scripts are a contract.
- To confirm: the approved free-space test of HRLY-D9 (`ops/lib/hourly-copy.integration.mjs`) is changed here, outside the subject: its `big.bin` becomes `big-again.bin`, with the same size, margin and assertions. It is the same change as commits 279653e of `fix/review-timer-busy-exit` and d50432f of `feat/review-report-stale-copy`. Alternative: wait for either to be merged. Recorded in the agent-log.
- The command declares its usage, options, checks and run in `ops/lib/commands/report.ts`, in the shape that `refactor/nbs-command-dispatch` gives every command. That branch is not in `main`, so a few lines of `nbs-plan.mjs` and `nbs.mjs` wire the module by hand. For the same reason the module refuses `--dry-run` itself instead of using `noDryRun`, which that branch removes.
- `readTasks` of the review report takes the parser as an argument instead of being copied, so both reports share its limits: no link followed, 64 KiB a file, 500 files.
- A task file with a missing or wrong time is named under "Not in this report", never summed in part.

## Findings
- A file name with a line break, from the VM, could print a line that looked like the report's own: `printable` leaves line breaks alone. Text from the copy goes through `oneLine`.
- On a copy of this project's own task files, 18 delivered items gave a median of 0 h 28 and a mean of 0 h 30; three of them had needed two attempts.

## Open points
- When `refactor/nbs-command-dispatch` and this branch are both in `main`, the module goes in the list of `ops/lib/commands/index.ts`, and the lines that wire it by hand in `nbs-plan.mjs` and `nbs.mjs` go, except the one that returns `since` and `json`.
- "Delivered" is not in `docs/glossary.md`.
- Upkeep and impact sessions are not attempts, so their time is not counted.
- The HRLY-D9 test can still fail for causes seen in earlier reports, such as other files written to the disk during the run.

## How to check
- `node ops/nbs.mjs report times <project>` on the host, then with `--since <YYYY-MM-DD>` and with `--json`.
- `node --test ops/lib/report-times.test.ts ops/lib/nbs-report.test.mjs ops/lib/report-times.integration.ts`

## Verification
- Checks on the final code: typecheck clean; unit 1720 pass, 0 fail, 1 skipped; integration 750 pass, 0 fail; `hourly-copy.integration.mjs`, run alone, 16 pass, 0 fail; commit titles pass. The first full run had failed on the HRLY-D9 test only. No test-host test ran: nothing here changes a system.
- Red-test gate: the tests failed for want of the code. The arbiter asked for three changes (a median distinct from the mean, days in date order, an escape code in a file name); they were made with its five recommendations. It later approved the cases added after the review and the change to the HRLY-D9 test.
- Review: two rounds, with `reviewer-correctness`, `reviewer-design` and, in the first, `reviewer-risk`. One blocking finding, the forged line above, accepted by the arbiter and fixed. The minor findings were fixed, except the three kept as they are and explained above: the `checkMs` contract, the glossary, and the module's shape.
- Size: 542 changed lines of code for an aim of about 260: 274 are tests, and the refusals of a wrong task file and the parts of the module the dispatch branch expects make most of the rest.
