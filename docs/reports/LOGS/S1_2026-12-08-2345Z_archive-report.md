# feat(logs): add archive-report, what history/ holds and how much is redundant

- **Task ID:** 2026-12-08-2345Z_archive-report
- **Spec / slice:** [docs/specs/LOGS-log-retrieval.md](../../specs/LOGS-log-retrieval.md), slice LOGS-S1 (LOGS-R11)
- **Ticket:** none
- **PR:** base: `docs/log-retrieval-spec` (PR 0 of LOGS), then main
- **Feature flag:** none (read-only)

## Context
Written while the user was away: the red tests were approved by the arbiter (2 rounds), and every choice below is "to confirm". The report informs LOGS-Q2 (what happens to what `history/` already holds), which is parked for the user.

## Decisions made during the work
- **"Redundant" is bounded to two comparisons per copy:** the nearest later copy at least as long, then the current copy. A copy that is a prefix only of a farther copy counts as rewritten, so the number can only undercount, the safe side for LOGS-Q2. Without the bound, a file rewritten in place every pass costs k²/2 comparisons (about 38 M per file after a year of hourly copies).
- **Classes:** redundant; rewritten (a later copy exists and none starts with it, including when all later copies are shorter); no later copy (absent from every later folder and from the current tree).
- **`--dest` replaces the host's archive**, and the config is not read. The report then runs on a `pull-vm-logs --dest` copy, and the tests stay off host files.
- **Exit codes:** 0 report; 1 unreadable (no partial report) or a configuration error; 2 usage; 3 missing project. They are written in the spec's Contracts.
- **Only stamp-named folders of `history/` are walked.** Other entries get their own "not named like a stamp" line.

## Findings
- **First run on the dev VM's test archive** (`sample`): 339 copies in 34 folders, 137 KiB, 95 % redundant. Nearly all of it is the director's `.git` folder: unchanged files go to `history/` again on later passes (a hook sample has 4 identical copies, one git object 34). LOGS-R1's metadata-only update of an identical file is the planned fix. The archive holds no transcript yet.
- **Review (risk), 3 rounds:** memory and comparisons grew with the square of a file's copies, because the lists were built up front and every later copy was compared. Now the candidates are lazy, the planning is linear, and each copy gets two comparisons at most: 5,000 folders of one file (2.3 GiB) took 4.9 s with an 81 MB peak. Minors fixed:
  - error names made printable;
  - files opened non-blocking and checked as regular files;
  - an explicit-stack walk;
  - buffers allocated once;
  - a clear message when an hourly pass changes the archive mid-report.
- **Review (correctness):** nothing blocking. Fixed: the exit codes in the spec, stamp-only history folders, the template's status values, a pointer from `docs/todo.md`.
- **Approved tests:** no assertion changed. One import line now also imports the functions added after review.

## Checks
- Unit: `node --test`.
- Integration: `node --test ops/lib/archive-report.integration.mjs` (a scratch archive; the unreadable cases need a non-root run).
- By hand, read-only: `node ops/archive-report.mjs <project>`.
